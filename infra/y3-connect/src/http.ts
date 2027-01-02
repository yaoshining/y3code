import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  Y3_CONNECT_PATHS,
  Y3ConnectAdminCommand,
  Y3ConnectBindRequest,
  Y3ConnectHostToken,
  type Y3ConnectDescriptor,
  type Y3ConnectHost,
} from "@t3tools/contracts/y3Connect";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";

import { serveAdminSocket } from "./adminSocket.ts";
import { createGateway } from "./Gateway.ts";
import * as HostBindings from "./HostBindings.ts";
import { toGatewayRoute, type GatewayRoute } from "./routing.ts";

const headers = { "cache-control": "no-store" };
const maxControlBody = ByteSize.bytes(4096);
const readBinding = HttpServerRequest.schemaBodyJson(Y3ConnectBindRequest);
const readAdmin = HttpServerRequest.schemaBodyJson(Y3ConnectAdminCommand);
const isHostToken = Schema.is(Y3ConnectHostToken);

const bind = Effect.fn("Y3Connect.http.bind")(function* (
  bindings: HostBindings.HostBindings["Service"],
  routesByEnvironment: ReadonlyMap<string, GatewayRoute>,
  enrollmentOrigin: string | undefined,
  activate: (host: Y3ConnectHost) => void,
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const input = yield* readBinding.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, maxControlBody),
    Effect.option,
  );
  if (input._tag === "None") {
    return HttpServerResponse.empty({ status: 400, headers });
  }
  const route =
    routesByEnvironment.get(input.value.environmentId) ??
    (routesByEnvironment.size > 0 ? null : undefined);
  const host = yield* bindings
    .bind(input.value, route, {
      origin: enrollmentOrigin,
      requestHost: request.headers.host?.toLowerCase() ?? "",
    })
    .pipe(
      Effect.tap((bound) =>
        Effect.sync(() => {
          if (bound) activate(bound);
        }),
      ),
      Effect.uninterruptible,
    );
  return host === null
    ? HttpServerResponse.empty({ status: 401, headers })
    : HttpServerResponse.jsonUnsafe(host, { headers });
});

const self = Effect.fn("Y3Connect.http.self")(function* (
  bindings: HostBindings.HostBindings["Service"],
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const token = request.headers.authorization?.match(/^Bearer (\S+)$/iu)?.[1];
  if (!isHostToken(token)) {
    return HttpServerResponse.empty({ status: 401, headers });
  }
  const host = yield* bindings.findHost(token);
  return host === null
    ? HttpServerResponse.empty({ status: 401, headers })
    : HttpServerResponse.jsonUnsafe(host, { headers });
});

export const makeGateway = Effect.fn("Y3Connect.makeGateway")(function* (input: {
  routes: ReadonlyMap<string, GatewayRoute>;
  webDistDir?: string;
  forceGatewayWeb?: boolean;
  enrollment?: { origin: string; socketPath: string };
}) {
  const bindings = yield* HostBindings.HostBindings;
  const persisted = yield* bindings.reconcile(input.routes.values());
  const active = new Map(input.routes);
  for (const host of persisted.bound) {
    const route = toGatewayRoute(host);
    if (!route) return yield* new HostBindings.RouteConflict();
    active.set(route.publicBaseUrl, route);
  }
  const sharedOrigins = new Set(persisted.sharedOrigins);
  if (input.enrollment) sharedOrigins.add(input.enrollment.origin);
  const scope = yield* Scope.Scope;
  const app = yield* HttpRouter.toHttpEffect(
    routes(input.routes.values(), {
      origin: input.enrollment?.origin,
      activate: (host) => gateway.activate(host),
    }),
  );
  const control = yield* NodeHttpServer.makeHandler(app, { scope });
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const gateway: ReturnType<typeof createGateway> = yield* Effect.acquireRelease(
    Effect.sync(() =>
      createGateway({
        ...input,
        routes: active,
        sharedOrigins,
        control,
        authorize: (token) => run(bindings.findHost(token)),
      }),
    ),
    (gateway) => Effect.promise(gateway.close),
  );
  if (input.enrollment) {
    const adminApp = yield* HttpRouter.toHttpEffect(
      adminRoutes(bindings, input.enrollment.origin, gateway),
    );
    const handler = yield* NodeHttpServer.makeHandler(adminApp, { scope });
    yield* serveAdminSocket(input.enrollment.socketPath, handler);
  }
  return gateway;
});

const descriptor = { service: "y3-connect", version: 1 } satisfies typeof Y3ConnectDescriptor.Type;
export function routes(
  publicRoutes: Iterable<GatewayRoute>,
  enrollment?: { origin: string | undefined; activate: (host: Y3ConnectHost) => void },
) {
  const routesByEnvironment = new Map(
    [...publicRoutes].map((route) => [route.environmentId, route]),
  );
  return Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter;
      const bindings = yield* HostBindings.HostBindings;
      yield* router.add(
        "GET",
        Y3_CONNECT_PATHS.descriptor,
        HttpServerResponse.jsonUnsafe(descriptor, { headers }),
      );
      yield* router.add(
        "POST",
        Y3_CONNECT_PATHS.bind,
        bind(bindings, routesByEnvironment, enrollment?.origin, enrollment?.activate ?? (() => {})),
      );

      yield* router.add("GET", Y3_CONNECT_PATHS.host, self(bindings));
    }),
  );
}

function adminRoutes(
  bindings: HostBindings.HostBindings["Service"],
  origin: string,
  gateway: { isOnline: (id: EnvironmentId) => boolean; revoke: (id: EnvironmentId) => void },
) {
  return HttpRouter.add(
    "POST",
    Y3_CONNECT_PATHS.admin,
    Effect.gen(function* () {
      const input = yield* readAdmin.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, maxControlBody),
        Effect.option,
      );
      if (input._tag === "None") return HttpServerResponse.empty({ status: 400, headers });
      const command = input.value;
      const withOnline = <A extends { environmentId: EnvironmentId }>(route: A) => ({
        ...route,
        online: gateway.isOnline(route.environmentId),
      });
      if (command.action === "list") {
        const routes = yield* bindings.list;
        return HttpServerResponse.jsonUnsafe({ routes: routes.map(withOnline) }, { headers });
      }
      const result = yield* bindings.manage(origin, command).pipe(
        Effect.tap((changed) =>
          Effect.sync(() => {
            if (command.action === "revoke" && changed) gateway.revoke(changed.route.environmentId);
          }),
        ),
        Effect.uninterruptible,
      );
      return result
        ? HttpServerResponse.jsonUnsafe({ ...result, route: withOnline(result.route) }, { headers })
        : HttpServerResponse.empty({ status: 409, headers });
    }),
  );
}
