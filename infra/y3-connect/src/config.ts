import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { parseY3ConnectPublicBaseUrl } from "@t3tools/contracts/y3Connect";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { GatewayRoute } from "./Gateway.ts";

const decodeRoutes = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, EnvironmentId)),
);

class InvalidRoutes extends Schema.TaggedError<InvalidRoutes, { readonly brand: unique symbol }>()(
  "InvalidRoutes",
  { reason: Schema.String },
) {
  override get message() {
    return `Y3_CONNECT_ROUTES: ${this.reason}`;
  }
}

export const parseRoutes = Effect.fn("Y3Connect.parseRoutes")(function* (raw: string) {
  const configured = yield* decodeRoutes(raw).pipe(
    Effect.mapError(
      () =>
        // oxlint-disable-next-line t3code/require-error-cause -- Schema errors can contain the unredacted route configuration.
        new InvalidRoutes({
          reason: "Expected a JSON map from HTTPS base URLs to environment IDs.",
        }),
    ),
  );
  const entries = Object.entries(configured);
  // JSON.parse keeps only the final value of repeated keys in this string-to-string object.
  if (Array.from(raw.matchAll(/"(?:[^"\\]|\\.)*"/gsu)).length !== entries.length * 2) {
    return yield* new InvalidRoutes({ reason: "Duplicate public base URL." });
  }
  const routes = new Map<string, GatewayRoute>();
  const pathsPerHostname = new Set<string>();
  const environments = new Set<EnvironmentId>();
  for (const [address, environmentId] of entries) {
    const base = parseY3ConnectPublicBaseUrl(address);
    if (!base) return yield* new InvalidRoutes({ reason: `Invalid HTTPS base URL: ${address}` });
    const origin = new URL(base.origin);
    const pathKey = `${origin.hostname}${base.basePath}`;
    if (pathsPerHostname.has(pathKey)) {
      return yield* new InvalidRoutes({ reason: `Duplicate route on hostname: ${base.baseUrl}` });
    }
    pathsPerHostname.add(pathKey);
    if (environments.has(environmentId)) {
      return yield* new InvalidRoutes({ reason: `Duplicate environment ID: ${environmentId}` });
    }
    routes.set(base.baseUrl, {
      environmentId,
      origin,
      publicBaseUrl: base.baseUrl,
      ...(base.kind === "scoped" ? { routeId: base.routeId } : {}),
    });
    environments.add(environmentId);
  }
  return routes;
});

export const configuredRoutes = Config.String("Y3_CONNECT_ROUTES").pipe(
  Config.withDefault("{}"),
  Effect.flatMap((value) => parseRoutes(value === "" ? "{}" : value)),
);

export const forceGatewayWeb = Config.Boolean("Y3_CONNECT_FORCE_GATEWAY_WEB").pipe(
  Config.withDefault(false),
);

export const webDistDir = Config.String("Y3_CONNECT_WEB_DIST_DIR").pipe(Config.option);

class InvalidEnrollmentOrigin extends Schema.TaggedError<InvalidEnrollmentOrigin>()(
  "InvalidEnrollmentOrigin",
  {},
) {
  override get message() {
    return "Y3_CONNECT_ENROLLMENT_ORIGIN must be an HTTPS origin.";
  }
}

export const enrollmentOrigin = Config.String("Y3_CONNECT_ENROLLMENT_ORIGIN").pipe(
  Config.withDefault(""),
  Effect.flatMap((value) => {
    if (value === "") return Effect.undefined;
    const origin = parseY3ConnectPublicBaseUrl(value);
    return origin?.kind === "root"
      ? Effect.succeed(origin.origin)
      : Effect.fail(new InvalidEnrollmentOrigin());
  }),
);

export const adminSocketPath = Config.String("Y3_CONNECT_ADMIN_SOCKET").pipe(
  Config.withDefault("/run/y3-connect/admin.sock"),
);

export const selectBindingRoute = Effect.fn("Y3Connect.selectBindingRoute")(function* (
  routes: ReadonlyMap<string, GatewayRoute>,
  address: string | undefined,
) {
  if (address !== undefined) {
    const base = parseY3ConnectPublicBaseUrl(address);
    const route = base && routes.get(base.baseUrl);
    if (route) return route;
    return yield* new InvalidRoutes({ reason: "--route must match a configured public base URL." });
  }
  if (routes.size === 0) return undefined;
  const only = routes.values().next().value;
  if (routes.size === 1 && only && only.routeId === undefined) return only;
  return yield* new InvalidRoutes({
    reason: "Use binding-code --route <public-base-url> to select a configured route.",
  });
});
