import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, PortSchema } from "@t3tools/contracts/baseSchemas";
import {
  parseY3ConnectPublicBaseUrl,
  Y3_CONNECT_PATHS,
  Y3ConnectBindingCode,
  Y3ConnectHost,
  Y3ConnectHostName,
  Y3ConnectHostToken,
  Y3ConnectRouteId,
} from "@t3tools/contracts/y3Connect";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Argument from "effect/cli/Argument";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import * as ByteSize from "effect/ByteSize";

import {
  adminSocketPath,
  configuredRoutes,
  enrollmentOrigin,
  forceGatewayWeb,
  selectBindingRoute,
  webDistDir,
} from "./config.ts";
import { sendAdminCommand } from "./adminSocket.ts";
import {
  openConnector,
  parseConnectorOrigin,
  Y3_CONNECT_PROXY_SECRET_ENV,
} from "@t3tools/shared/y3ConnectConnector";
import * as HostBindings from "./HostBindings.ts";
import { makeGateway } from "./http.ts";

const layerBindings = HostBindings.layer.pipe(
  Layer.provide(
    Layer.unwrap(
      Effect.gen(function* () {
        const filename = yield* Config.String("Y3_CONNECT_DB").pipe(
          Config.withDefault("y3-connect.sqlite"),
        );
        return NodeSqliteClient.layer({ filename, readerWorker: false });
      }),
    ),
  ),
);

class ListenFailed extends Schema.TaggedError<ListenFailed, { readonly brand: unique symbol }>()(
  "ListenFailed",
  { port: Schema.Number, cause: Schema.Defect() },
) {}

class ConnectFailed extends Schema.TaggedError<ConnectFailed, { readonly brand: unique symbol }>()(
  "ConnectFailed",
  {
    reason: Schema.Literals([
      "invalid_origin",
      "invalid_token",
      "invalid_public_base_url",
      "missing_proxy_secret",
      "disconnected",
    ]),
  },
) {}

class EnrollFailed extends Schema.TaggedError<EnrollFailed>()("EnrollFailed", {
  reason: Schema.Literals(["address", "credentials", "local_environment", "binding"]),
}) {
  override get message() {
    switch (this.reason) {
      case "address":
        return "Use the assigned scoped HTTPS URL and its gateway origin.";
      case "credentials":
        return "Set Y3_CONNECT_BINDING_CODE and Y3_CONNECT_HOST_TOKEN securely.";
      case "local_environment":
        return "Could not read the local Y3 Code environment ID.";
      case "binding":
        return "Enrollment was not confirmed. Check the gateway, assigned URL, environment ID and code; retry with the same host token.";
    }
  }
}

const isHostToken = Schema.is(Y3ConnectHostToken);
const isBindingCode = Schema.is(Y3ConnectBindingCode);
const isHost = Schema.is(Y3ConnectHost);
const isLocalEnvironment = Schema.is(Schema.Struct({ environmentId: EnvironmentId }));

const serve = Effect.fn("Y3Connect.serve")(
  function* () {
    const host = yield* Config.String("Y3_CONNECT_LISTEN_HOST").pipe(
      Config.withDefault("127.0.0.1"),
    );
    const port = yield* Config.Port("Y3_CONNECT_PORT").pipe(Config.withDefault(17890));
    const publicRoutes = yield* configuredRoutes;
    const dist = yield* webDistDir;
    const origin = yield* enrollmentOrigin;
    const gateway = yield* makeGateway({
      ...(origin ? { enrollment: { origin, socketPath: yield* adminSocketPath } } : {}),
      routes: publicRoutes,
      forceGatewayWeb: yield* forceGatewayWeb,
      ...(Option.isSome(dist) ? { webDistDir: dist.value } : {}),
    });
    yield* Effect.callback<void, ListenFailed>((resume) => {
      const onError = (cause: Error) => resume(Effect.fail(new ListenFailed({ port, cause })));
      gateway.server.once("error", onError);
      gateway.server.listen(port, host, () => resume(Effect.void));
      return Effect.sync(() => gateway.server.off("error", onError));
    });
    yield* Console.log(`Listening on ${host}:${port}`);
    return yield* Effect.never;
  },
  Effect.scoped,
  Effect.provide(layerBindings),
);

const connect = Effect.fn("Y3Connect.connect")(function* (input: {
  server: string;
  localPort: number;
  publicBaseUrl: Option.Option<string>;
}) {
  const serverOrigin = parseConnectorOrigin(input.server);
  if (!serverOrigin) return yield* new ConnectFailed({ reason: "invalid_origin" });
  const hostToken = Redacted.value(yield* Config.Redacted("Y3_CONNECT_HOST_TOKEN"));
  if (!isHostToken(hostToken)) return yield* new ConnectFailed({ reason: "invalid_token" });
  const secret = yield* Config.Redacted(Y3_CONNECT_PROXY_SECRET_ENV).pipe(Config.option);
  const address = Option.isSome(input.publicBaseUrl)
    ? input.publicBaseUrl
    : yield* Config.String("Y3_CONNECT_PUBLIC_BASE_URL").pipe(Config.option);
  const expected = parseY3ConnectPublicBaseUrl(
    Option.getOrElse(address, () => serverOrigin.origin),
  );
  if (
    Option.isSome(address) &&
    (!expected || (serverOrigin.protocol === "https:" && expected.origin !== serverOrigin.origin))
  ) {
    return yield* new ConnectFailed({ reason: "invalid_public_base_url" });
  }
  if (expected?.kind === "scoped" && Option.isNone(secret)) {
    return yield* new ConnectFailed({ reason: "missing_proxy_secret" });
  }
  return yield* Effect.callback<never, ConnectFailed>((resume) => {
    const socket = openConnector({
      serverOrigin,
      hostToken,
      localPort: input.localPort,
      ...(expected ? { expectedPublicBaseUrl: expected.baseUrl } : {}),
      ...(Option.isSome(secret) ? { proxySecret: Redacted.value(secret.value) } : {}),
    });
    const disconnected = () => resume(Effect.fail(new ConnectFailed({ reason: "disconnected" })));
    socket.on("error", disconnected);
    socket.once("close", disconnected);
    return Effect.sync(() => socket.terminate());
  });
});

const enroll = Effect.fn("Y3Connect.enroll")(function* (input: {
  server: string;
  localPort: number;
  publicBaseUrl: string;
}) {
  const server = parseY3ConnectPublicBaseUrl(input.server);
  const route = parseY3ConnectPublicBaseUrl(input.publicBaseUrl);
  if (server?.kind !== "root" || route?.kind !== "scoped" || server.origin !== route.origin) {
    return yield* new EnrollFailed({ reason: "address" });
  }
  const bindingCode = yield* Config.Redacted("Y3_CONNECT_BINDING_CODE").pipe(Config.option);
  const hostToken = yield* Config.Redacted("Y3_CONNECT_HOST_TOKEN").pipe(Config.option);
  const code = Option.map(bindingCode, Redacted.value).pipe(Option.getOrUndefined);
  const token = Option.map(hostToken, Redacted.value).pipe(Option.getOrUndefined);
  if (!isBindingCode(code) || !isHostToken(token))
    return yield* new EnrollFailed({ reason: "credentials" });

  const local = yield* readEnrollmentJson(
    HttpClientRequest.get(`http://127.0.0.1:${input.localPort}/.well-known/t3/environment`),
  );
  if (!isLocalEnvironment(local)) return yield* new EnrollFailed({ reason: "local_environment" });
  const host = yield* HttpClientRequest.post(new URL(Y3_CONNECT_PATHS.bind, server.origin)).pipe(
    HttpClientRequest.bodyJson({
      environmentId: local.environmentId,
      bindingCode: code,
      hostToken: token,
      publicBaseUrl: route.baseUrl,
    }),
    Effect.flatMap(readEnrollmentJson),
    Effect.orElseSucceed(() => undefined),
  );
  if (
    !isHost(host) ||
    host.environmentId !== local.environmentId ||
    host.publicBaseUrl !== route.baseUrl ||
    host.routeId !== route.routeId
  ) {
    return yield* new EnrollFailed({ reason: "binding" });
  }
  yield* Console.log(
    `Enrolled ${host.publicBaseUrl}. Start the connector, then issue a separate client pairing on the host.`,
  );
});

const readEnrollmentJson = Effect.fn("Y3Connect.readEnrollmentJson")(
  (request: HttpClientRequest.HttpClientRequest) =>
    HttpClient.execute(request).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.json),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.kibibytes(32)),
      Effect.provide(FetchHttpClient.layer),
      Effect.timeout("8 seconds"),
      Effect.orElseSucceed(() => undefined),
    ),
);

const admin = Command.make("host").pipe(
  Command.withDescription(
    "Manage dynamic routes via the private gateway admin socket (gateway OS user only).",
  ),
  Command.withSubcommands([
    Command.make("list", {}, () => runAdmin({ action: "list" })).pipe(
      Command.withDescription("List assignments and tunnel status; never list credentials."),
    ),
    Command.make(
      "add",
      {
        environmentId: Flag.String("environment-id").pipe(Flag.withSchema(EnvironmentId)),
        name: Flag.String("name").pipe(Flag.withSchema(Y3ConnectHostName)),
      },
      (input) => runAdmin({ action: "create", ...input }),
    ).pipe(
      Command.withDescription(
        "Reserve a scoped route and print a secret one-time code (valid for ten minutes).",
      ),
    ),
    Command.make(
      "rename",
      {
        routeId: Argument.String("route-id").pipe(Argument.withSchema(Y3ConnectRouteId)),
        name: Flag.String("name").pipe(Flag.withSchema(Y3ConnectHostName)),
      },
      (input) => runAdmin({ action: "rename", ...input }),
    ).pipe(Command.withDescription("Change the label without changing the URL.")),
    ...(
      [
        ["expire", "Invalidate a pending enrollment code now."],
        ["renew", "Replace a pending or expired code without changing the assignment."],
        [
          "revoke",
          "Permanently retire a dynamic route and disconnect its host (device sessions are separate).",
        ],
      ] as const
    ).map(([action, description]) =>
      Command.make(
        action,
        {
          routeId: Argument.String("route-id").pipe(Argument.withSchema(Y3ConnectRouteId)),
        },
        (input) => runAdmin({ action, ...input }),
      ).pipe(Command.withDescription(description)),
    ),
  ]),
);

const runAdmin = Effect.fn("Y3Connect.runAdmin")(function* (
  input: Parameters<typeof sendAdminCommand>[1],
) {
  yield* Console.log(yield* sendAdminCommand(yield* adminSocketPath, input));
});

const command = Command.make("y3-connect").pipe(
  Command.withSubcommands([
    Command.make("serve", {}, serve),
    admin,
    Command.make(
      "enroll",
      {
        server: Flag.String("server"),
        publicBaseUrl: Flag.String("public-base-url"),
        localPort: Flag.Int("local-port").pipe(Flag.withSchema(PortSchema)),
      },
      enroll,
    ).pipe(
      Command.withDescription(
        "Bind the local host to its assigned scoped route. Reads secrets from the environment.",
      ),
    ),
    Command.make(
      "connect",
      {
        server: Flag.String("server"),
        publicBaseUrl: Flag.String("public-base-url").pipe(Flag.optional),
        localPort: Flag.Int("local-port").pipe(Flag.withSchema(PortSchema)),
      },
      connect,
    ).pipe(Command.withDescription("Open a tunnel from an enrolled headless host.")),
    Command.make(
      "binding-code",
      { route: Flag.String("route").pipe(Flag.optional) },
      Effect.fn("Y3Connect.printBindingCode")(function* ({ route }) {
        const configured = yield* configuredRoutes;
        const bindings = yield* HostBindings.HostBindings;
        if (configured.size === 0 && (yield* enrollmentOrigin))
          return yield* new HostBindings.RouteConflict();
        const binding = yield* selectBindingRoute(configured, Option.getOrUndefined(route));
        yield* bindings.reconcile(configured.values());
        yield* Console.log(yield* bindings.issueCode(binding));
      }, Effect.provide(layerBindings)),
    ).pipe(
      Command.withDescription(
        "Issue a legacy/manual binding code; use host add for dynamic routes.",
      ),
    ),
    Command.make(
      "revoke-host",
      { environmentId: Argument.String("environment-id").pipe(Argument.withSchema(EnvironmentId)) },
      Effect.fn("Y3Connect.revokeHostCommand")(function* ({ environmentId }) {
        const bindings = yield* HostBindings.HostBindings;
        yield* bindings.revokeHost(environmentId);
      }, Effect.provide(layerBindings)),
    ).pipe(
      Command.withDescription(
        "Revoke a static host credential; use host revoke for dynamic routes.",
      ),
    ),
  ]),
);

if (import.meta.main) {
  Command.run(command, { version: "0.1.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
