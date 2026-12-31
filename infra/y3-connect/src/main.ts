import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, PortSchema } from "@t3tools/contracts/baseSchemas";
import {
  formatY3ConnectEnrollmentLink,
  parseY3ConnectEnrollmentLink,
  parseY3ConnectPublicBaseUrl,
  verifyY3ConnectHost,
  Y3_CONNECT_PATHS,
  Y3ConnectBindingCode,
  Y3ConnectEnrollmentAssignment,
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
  reason: Schema.Literals([
    "address",
    "credentials",
    "link",
    "local_environment",
    "identity",
    "binding",
  ]),
}) {
  override get message() {
    switch (this.reason) {
      case "address":
        return "Use the assigned scoped HTTPS URL and its gateway origin.";
      case "credentials":
        return "Use the original Y3_CONNECT_HOST_TOKEN. Enrollment also requires a link or a binding code.";
      case "link":
        return "Use one valid Y3_CONNECT_ENROLLMENT_LINK or a binding code, not both.";
      case "local_environment":
        return "Could not read the local Y3 Code environment ID.";
      case "identity":
        return "The enrollment assignment does not name this local environment.";
      case "binding":
        return "Enrollment was not confirmed. Check the gateway, URL and local identity. If the bind response was lost, run recover with the same host token.";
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

const confirmHeadless = Effect.fn("Y3Connect.confirmHeadless")(function* (
  input: {
    server: string;
    localPort: number;
    publicBaseUrl: Option.Option<string>;
  },
  action: "enroll" | "recover",
) {
  const linkSecret =
    action === "enroll"
      ? yield* Config.Redacted("Y3_CONNECT_ENROLLMENT_LINK").pipe(Config.option)
      : Option.none();
  const bindingCode =
    action === "enroll"
      ? yield* Config.Redacted("Y3_CONNECT_BINDING_CODE").pipe(Config.option)
      : Option.none();
  const link = Option.isSome(linkSecret)
    ? parseY3ConnectEnrollmentLink(Redacted.value(linkSecret.value))
    : null;
  if (Option.isSome(linkSecret) && (!link || Option.isSome(bindingCode))) {
    return yield* new EnrollFailed({ reason: "link" });
  }
  const server = parseY3ConnectPublicBaseUrl(input.server);
  const route = parseY3ConnectPublicBaseUrl(
    Option.getOrElse(input.publicBaseUrl, () => link?.publicBaseUrl ?? ""),
  );
  if (
    server?.kind !== "root" ||
    route?.kind !== "scoped" ||
    server.origin !== route.origin ||
    (link && link.publicBaseUrl !== route.baseUrl)
  ) {
    return yield* new EnrollFailed({ reason: "address" });
  }
  const hostToken = yield* Config.Redacted("Y3_CONNECT_HOST_TOKEN").pipe(Config.option);
  const code = link?.bindingCode ?? Option.getOrUndefined(Option.map(bindingCode, Redacted.value));
  const token = Option.getOrUndefined(Option.map(hostToken, Redacted.value));
  if (!isHostToken(token)) return yield* new EnrollFailed({ reason: "credentials" });

  const local = yield* readEnrollmentJson(
    HttpClientRequest.get(`http://127.0.0.1:${input.localPort}/.well-known/t3/environment`),
  );
  if (!isLocalEnvironment(local)) return yield* new EnrollFailed({ reason: "local_environment" });
  if (link && link.environmentId !== local.environmentId)
    return yield* new EnrollFailed({ reason: "identity" });
  let host: unknown;
  if (action === "enroll") {
    if (!isBindingCode(code)) return yield* new EnrollFailed({ reason: "credentials" });
    host = yield* HttpClientRequest.post(new URL(Y3_CONNECT_PATHS.bind, server.origin)).pipe(
      HttpClientRequest.bodyJson({
        environmentId: local.environmentId,
        bindingCode: code,
        hostToken: token,
        publicBaseUrl: route.baseUrl,
      }),
      Effect.flatMap(readEnrollmentJson),
      Effect.orElseSucceed(() => undefined),
    );
  } else {
    host = yield* readEnrollmentJson(
      HttpClientRequest.get(new URL(Y3_CONNECT_PATHS.host, server.origin)).pipe(
        HttpClientRequest.bearerToken(token),
      ),
    );
  }
  if (
    !isHost(host) ||
    !verifyY3ConnectHost(host, {
      environmentId: local.environmentId,
      serverOrigin: server.origin,
      publicBaseUrl: route.baseUrl,
    })
  )
    return yield* new EnrollFailed({ reason: "binding" });
  yield* Console.log(
    `Confirmed ${route.baseUrl}. Start the connector, then issue a separate client pairing on the host.`,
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
        link: Flag.Boolean("link").pipe(
          Flag.withDescription("Print only the secret paste-only enrollment link."),
        ),
      },
      ({ link, ...input }) => runAdmin({ action: "create", ...input }, link),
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
    Command.make(
      "renew",
      {
        routeId: Argument.String("route-id").pipe(Argument.withSchema(Y3ConnectRouteId)),
        link: Flag.Boolean("link").pipe(
          Flag.withDescription("Print only the secret paste-only enrollment link."),
        ),
      },
      ({ routeId, link }) => runAdmin({ action: "renew", routeId }, link),
    ).pipe(
      Command.withDescription("Replace a pending or expired code without changing the assignment."),
    ),
    ...(
      [
        ["expire", "Invalidate a pending enrollment code now."],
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

const decodeAssignment = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      route: Y3ConnectEnrollmentAssignment,
      bindingCode: Y3ConnectBindingCode,
    }),
  ),
);

const runAdmin = Effect.fn("Y3Connect.runAdmin")(function* (
  input: Parameters<typeof sendAdminCommand>[1],
  link = false,
) {
  const response = yield* sendAdminCommand(yield* adminSocketPath, input);
  if (!link) return yield* Console.log(response);
  const assignment = yield* decodeAssignment(response).pipe(Effect.option);
  if (Option.isNone(assignment)) return yield* new EnrollFailed({ reason: "binding" });
  yield* Console.log(
    formatY3ConnectEnrollmentLink({
      ...assignment.value.route,
      bindingCode: assignment.value.bindingCode,
    }),
  );
});

const inspectLink = Effect.fn("Y3Connect.inspectLink")(function* () {
  const secret = yield* Config.Redacted("Y3_CONNECT_ENROLLMENT_LINK").pipe(Config.option);
  const link = Option.isSome(secret)
    ? parseY3ConnectEnrollmentLink(Redacted.value(secret.value))
    : null;
  if (!link) return yield* new EnrollFailed({ reason: "link" });
  yield* Console.log(
    `Gateway: ${link.serverOrigin}\nAssigned URL: ${link.publicBaseUrl}\nEnvironment ID: ${link.environmentId}`,
  );
});

const headlessFlags = {
  server: Flag.String("server").pipe(
    Flag.withDescription("The independently verified gateway HTTPS origin."),
  ),
  publicBaseUrl: Flag.String("public-base-url").pipe(Flag.optional),
  localPort: Flag.Int("local-port").pipe(Flag.withSchema(PortSchema)),
};

const command = Command.make("y3-connect").pipe(
  Command.withSubcommands([
    Command.make("serve", {}, serve),
    admin,
    Command.make("inspect-link", {}, inspectLink).pipe(
      Command.withDescription(
        "Review the origin, route and environment in Y3_CONNECT_ENROLLMENT_LINK without contacting the gateway or printing the code.",
      ),
    ),
    Command.make("enroll", headlessFlags, (input) => confirmHeadless(input, "enroll")).pipe(
      Command.withDescription(
        "Bind using Y3_CONNECT_ENROLLMENT_LINK or --public-base-url with Y3_CONNECT_BINDING_CODE.",
      ),
    ),
    Command.make("recover", headlessFlags, (input) => confirmHeadless(input, "recover")).pipe(
      Command.withDescription(
        "Confirm a binding after a lost response with --public-base-url and the original host token; no code required.",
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
