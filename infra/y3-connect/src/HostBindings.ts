import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  formatY3ConnectPublicBaseUrl,
  generateY3ConnectRouteId,
  parseY3ConnectPublicBaseUrl,
  Y3ConnectHost,
  type Y3ConnectAdminCommand,
  type Y3ConnectBindRequest,
  type Y3ConnectRouteId,
} from "@t3tools/contracts/y3Connect";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

const CODE_LIFETIME_MS = 10 * 60 * 1_000;
const decodeHost = Schema.decodeUnknownEffect(Y3ConnectHost);

class EnrollmentDenied extends Schema.TaggedError<
  EnrollmentDenied,
  { readonly brand: unique symbol }
>()("EnrollmentDenied", {}) {}

export class RouteConflict extends Schema.TaggedError<RouteConflict>()("RouteConflict", {}) {
  override get message() {
    return "A route or environment identity is already reserved with a different assignment.";
  }
}

type DynamicRoute = {
  readonly routeId: Y3ConnectRouteId;
  readonly publicBaseUrl: string;
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly status: "pending" | "bound" | "expired" | "revoked";
  readonly expiresAt: number | null;
};

type AdminMutation = Exclude<Y3ConnectAdminCommand, { action: "list" }>;

export class HostBindings extends Context.Service<
  HostBindings,
  {
    readonly issueCode: (route?: Y3ConnectHost) => Effect.Effect<string, SqlError.SqlError>;
    readonly bind: (
      input: Y3ConnectBindRequest,
      route?: Y3ConnectHost | null,
      enrollment?: { origin: string | undefined; requestHost: string },
    ) => Effect.Effect<Y3ConnectHost | null, SqlError.SqlError>;
    readonly reconcile: (
      configured: Iterable<Y3ConnectHost>,
    ) => Effect.Effect<
      { bound: ReadonlyArray<DynamicRoute>; sharedOrigins: ReadonlySet<string> },
      RouteConflict | SqlError.SqlError
    >;
    readonly list: Effect.Effect<ReadonlyArray<DynamicRoute>, SqlError.SqlError>;
    readonly manage: (
      origin: string,
      command: AdminMutation,
    ) => Effect.Effect<{ route: DynamicRoute; bindingCode?: string } | null, SqlError.SqlError>;
    readonly findHost: (
      hostToken: string,
    ) => Effect.Effect<Y3ConnectHost | null, SqlError.SqlError>;
    readonly revokeHost: (
      environmentId: EnvironmentId,
    ) => Effect.Effect<void, RouteConflict | SqlError.SqlError>;
  }
>()("@t3tools/y3-connect/HostBindings") {}

const digest = (value: string) =>
  Effect.promise(async () =>
    Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))).toString(
      "hex",
    ),
  );

const randomCode = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");

interface RouteRow {
  readonly environmentId: string | null;
  readonly routeId: string | null;
  readonly publicBaseUrl: string | null;
}

const toHost = (row: RouteRow) =>
  decodeHost({
    environmentId: row.environmentId,
    ...(row.routeId === null ? {} : { routeId: row.routeId }),
    ...(row.publicBaseUrl === null ? {} : { publicBaseUrl: row.publicBaseUrl }),
  }).pipe(Effect.orDie);

const matchesHostRoute = (row: RouteRow, route?: Y3ConnectHost | null) =>
  row.routeId === null && row.publicBaseUrl === null
    ? route?.routeId === undefined
    : route != null &&
      (row.routeId ?? undefined) === route.routeId &&
      row.publicBaseUrl === route.publicBaseUrl;

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`CREATE TABLE IF NOT EXISTS y3_binding_codes (
      digest TEXT PRIMARY KEY NOT NULL,
      expires_at INTEGER NOT NULL,
      environment_id TEXT,
      route_id TEXT,
      public_base_url TEXT
    ) STRICT`;
      yield* sql`CREATE TABLE IF NOT EXISTS y3_hosts (
      environment_id TEXT PRIMARY KEY NOT NULL,
      token_digest TEXT NOT NULL UNIQUE,
      route_id TEXT,
      public_base_url TEXT
    ) STRICT`;
      yield* sql`CREATE TABLE IF NOT EXISTS y3_routes (
      public_base_url TEXT PRIMARY KEY NOT NULL,
      origin TEXT NOT NULL,
      hostname_path TEXT NOT NULL UNIQUE,
      route_id TEXT,
      environment_id TEXT NOT NULL UNIQUE,
      name TEXT,
      status TEXT NOT NULL CHECK (status IN ('static', 'pending', 'bound', 'expired', 'revoked')),
      enrollment_digest TEXT UNIQUE,
      expires_at INTEGER,
      CHECK (status = 'static' OR (route_id IS NOT NULL AND name IS NOT NULL)),
      CHECK ((status = 'pending') = (enrollment_digest IS NOT NULL)),
      CHECK ((status = 'pending') = (expires_at IS NOT NULL))
    ) STRICT`;
      yield* sql`CREATE UNIQUE INDEX IF NOT EXISTS y3_dynamic_route_id ON y3_routes(route_id) WHERE status <> 'static'`;
      const codes = yield* sql<{ name: string }>`PRAGMA table_info(y3_binding_codes)`;
      const hosts = yield* sql<{ name: string }>`PRAGMA table_info(y3_hosts)`;
      if (!codes.some(({ name }) => name === "environment_id"))
        yield* sql`ALTER TABLE y3_binding_codes ADD COLUMN environment_id TEXT`;
      if (!codes.some(({ name }) => name === "route_id"))
        yield* sql`ALTER TABLE y3_binding_codes ADD COLUMN route_id TEXT`;
      if (!codes.some(({ name }) => name === "public_base_url"))
        yield* sql`ALTER TABLE y3_binding_codes ADD COLUMN public_base_url TEXT`;
      if (!hosts.some(({ name }) => name === "route_id"))
        yield* sql`ALTER TABLE y3_hosts ADD COLUMN route_id TEXT`;
      if (!hosts.some(({ name }) => name === "public_base_url"))
        yield* sql`ALTER TABLE y3_hosts ADD COLUMN public_base_url TEXT`;
    }),
  );

  const reserveStatic = Effect.fn("Y3Connect.reserveStatic")(function* (
    host: Y3ConnectHost,
    source: "configured" | "binding",
  ) {
    const base = host.publicBaseUrl && parseY3ConnectPublicBaseUrl(host.publicBaseUrl);
    if (!base || (base.kind === "scoped" ? base.routeId : undefined) !== host.routeId) {
      return yield* new RouteConflict();
    }
    yield* sql`INSERT INTO y3_routes (public_base_url, origin, hostname_path, route_id, environment_id, status)
      VALUES (${base.baseUrl}, ${base.origin}, ${new URL(base.origin).hostname + base.basePath},
        ${host.routeId ?? null}, ${host.environmentId}, 'static') ON CONFLICT DO NOTHING`;
    const [exact] = yield* sql<{ status: string }>`SELECT status FROM y3_routes
      WHERE public_base_url = ${base.baseUrl} AND environment_id = ${host.environmentId}`;
    if (
      !exact ||
      (exact.status !== "static" && (source === "configured" || exact.status !== "bound"))
    ) {
      return yield* new RouteConflict();
    }
  });

  const reconcile = Effect.fn("Y3Connect.reconcile")(function* (
    configured: Iterable<Y3ConnectHost>,
  ) {
    const hosts = yield* sql<RouteRow>`SELECT environment_id AS environmentId,
        route_id AS routeId, public_base_url AS publicBaseUrl FROM y3_hosts`;
    const boundByEnvironment = new Map(hosts.map((host) => [host.environmentId, host]));
    for (const host of hosts) {
      if (host.publicBaseUrl !== null) yield* reserveStatic(yield* toHost(host), "binding");
    }
    for (const route of configured) {
      const existing = boundByEnvironment.get(route.environmentId);
      if (existing && !matchesHostRoute(existing, route)) return yield* new RouteConflict();
      yield* reserveStatic(route, "configured");
    }
    const origins = yield* sql<{ origin: string }>`SELECT DISTINCT origin FROM y3_routes
        WHERE route_id IS NOT NULL`;
    const bound =
      yield* sql<DynamicRoute>`SELECT environment_id AS environmentId, route_id AS routeId,
        public_base_url AS publicBaseUrl, name, status, expires_at AS expiresAt FROM y3_routes WHERE status = 'bound'`;
    return { bound, sharedOrigins: new Set(origins.map(({ origin }) => origin)) };
  }, sql.withTransaction);

  const list = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    return yield* sql<DynamicRoute>`SELECT environment_id AS environmentId, route_id AS routeId,
      public_base_url AS publicBaseUrl, name, expires_at AS expiresAt,
      CASE WHEN status = 'pending' AND expires_at <= ${now} THEN 'expired' ELSE status END AS status
      FROM y3_routes WHERE status <> 'static' ORDER BY name, public_base_url`;
  });

  const manage = Effect.fn("Y3Connect.manage")(function* (origin: string, command: AdminMutation) {
    const code = command.action === "create" || command.action === "renew" ? randomCode() : null;
    const codeDigest = code && (yield* digest(code));
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        if (command.action === "create") {
          const routeId = generateY3ConnectRouteId();
          const publicBaseUrl = formatY3ConnectPublicBaseUrl(origin, routeId);
          const url = new URL(publicBaseUrl);
          const expiresAt = now + CODE_LIFETIME_MS;
          const [route] = yield* sql<DynamicRoute>`INSERT INTO y3_routes
          (public_base_url, origin, hostname_path, route_id, environment_id, name, status, enrollment_digest, expires_at)
          SELECT ${publicBaseUrl}, ${origin}, ${url.hostname + url.pathname}, ${routeId},
            ${command.environmentId}, ${command.name}, 'pending', ${codeDigest}, ${expiresAt}
          WHERE NOT EXISTS (SELECT 1 FROM y3_hosts WHERE environment_id = ${command.environmentId})
          ON CONFLICT DO NOTHING
          RETURNING environment_id AS environmentId, route_id AS routeId, public_base_url AS publicBaseUrl,
            name, status, expires_at AS expiresAt`;
          return route && code ? { route, bindingCode: code } : null;
        }
        const [record] = yield* sql<
          DynamicRoute & { origin: string }
        >`SELECT environment_id AS environmentId, route_id AS routeId,
        public_base_url AS publicBaseUrl, origin, name, status, expires_at AS expiresAt FROM y3_routes
        WHERE route_id = ${command.routeId} AND status <> 'static'`;
        if (!record) return null;
        const { origin: assignedOrigin, ...route } = record;
        if (route.status === "revoked") return command.action === "revoke" ? { route } : null;
        if (command.action === "rename") {
          yield* sql`UPDATE y3_routes SET name = ${command.name} WHERE public_base_url = ${route.publicBaseUrl}`;
          return {
            route: {
              ...route,
              name: command.name,
              status:
                route.status === "pending" && route.expiresAt! <= now ? "expired" : route.status,
            },
          };
        }
        if (command.action === "revoke") {
          yield* sql`UPDATE y3_routes SET status = 'revoked', enrollment_digest = NULL, expires_at = NULL
          WHERE public_base_url = ${route.publicBaseUrl}`;
          yield* sql`DELETE FROM y3_hosts WHERE environment_id = ${route.environmentId}`;
          return { route: { ...route, status: "revoked" as const, expiresAt: null } };
        }
        if (route.status !== "pending" && route.status !== "expired") return null;
        if (command.action === "expire") {
          yield* sql`UPDATE y3_routes SET status = 'expired', enrollment_digest = NULL, expires_at = NULL
          WHERE public_base_url = ${route.publicBaseUrl}`;
          return { route: { ...route, status: "expired" as const, expiresAt: null } };
        }
        if (!code || assignedOrigin !== origin) return null;
        const expiresAt = now + CODE_LIFETIME_MS;
        yield* sql`UPDATE y3_routes SET status = 'pending', enrollment_digest = ${codeDigest}, expires_at = ${expiresAt}
        WHERE public_base_url = ${route.publicBaseUrl}`;
        return { route: { ...route, status: "pending" as const, expiresAt }, bindingCode: code };
      }),
    );
  });

  const issueCode = Effect.fn("Y3Connect.issueCode")(function* (route?: Y3ConnectHost) {
    const code = randomCode();
    const codeDigest = yield* digest(code);
    const now = yield* Clock.currentTimeMillis;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* sql`DELETE FROM y3_binding_codes WHERE expires_at <= ${now}`;
        yield* sql`INSERT INTO y3_binding_codes (digest, expires_at, environment_id, route_id, public_base_url)
        VALUES (${codeDigest}, ${now + CODE_LIFETIME_MS}, ${route?.environmentId ?? null}, ${route?.routeId ?? null}, ${route?.publicBaseUrl ?? null})`;
      }),
    );
    return code;
  });

  const bind = Effect.fn("Y3Connect.bind")(function* (
    input: Y3ConnectBindRequest,
    route?: Y3ConnectHost | null,
    enrollment?: { origin: string | undefined; requestHost: string },
  ) {
    if (route && route.environmentId !== input.environmentId) return null;
    const codeDigest = yield* digest(input.bindingCode);
    const tokenDigest = yield* digest(input.hostToken);
    return yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const [matching] = yield* sql<RouteRow>`SELECT environment_id AS environmentId,
            route_id AS routeId, public_base_url AS publicBaseUrl FROM y3_hosts
            WHERE environment_id = ${input.environmentId} AND token_digest = ${tokenDigest}`;
          const [reserved] = yield* sql<RouteRow & { status: string; origin: string }>`
            SELECT environment_id AS environmentId, route_id AS routeId, public_base_url AS publicBaseUrl,
              status, origin FROM y3_routes WHERE environment_id = ${input.environmentId}`;
          const now = yield* Clock.currentTimeMillis;
          if (reserved && reserved.status !== "static") {
            if (
              (input.publicBaseUrl !== undefined &&
                input.publicBaseUrl !== reserved.publicBaseUrl) ||
              enrollment?.requestHost !== new URL(reserved.origin).host
            ) {
              return yield* new EnrollmentDenied();
            }
            if (
              reserved.status === "bound" &&
              matching &&
              matching.publicBaseUrl === reserved.publicBaseUrl &&
              matching.routeId === reserved.routeId
            ) {
              return yield* toHost(matching);
            }
            if (reserved.origin !== enrollment?.origin) return yield* new EnrollmentDenied();
            const changed =
              yield* sql`UPDATE y3_routes SET status = 'bound', enrollment_digest = NULL, expires_at = NULL
              WHERE public_base_url = ${reserved.publicBaseUrl} AND status = 'pending'
                AND expires_at > ${now} AND enrollment_digest = ${codeDigest}
              RETURNING route_id`;
            if (changed.length !== 1) return yield* new EnrollmentDenied();
            const [inserted] = yield* sql<RouteRow>`INSERT INTO y3_hosts
              (environment_id, token_digest, route_id, public_base_url)
              VALUES (${input.environmentId}, ${tokenDigest}, ${reserved.routeId}, ${reserved.publicBaseUrl})
              ON CONFLICT DO NOTHING
              RETURNING environment_id AS environmentId, route_id AS routeId, public_base_url AS publicBaseUrl`;
            if (!inserted) return yield* new EnrollmentDenied();
            return yield* toHost(inserted);
          }
          if (
            route === null ||
            (!route && (reserved || enrollment?.origin)) ||
            (input.publicBaseUrl !== undefined && input.publicBaseUrl !== route?.publicBaseUrl)
          )
            return yield* new EnrollmentDenied();
          if (matching && matchesHostRoute(matching, route)) return yield* toHost(matching);

          const [consumed] = yield* sql<RouteRow>`DELETE FROM y3_binding_codes
            WHERE digest = ${codeDigest} AND expires_at > ${now}
              AND (environment_id IS NULL OR environment_id = ${input.environmentId})
            RETURNING environment_id AS environmentId, route_id AS routeId, public_base_url AS publicBaseUrl`;
          if (!consumed || !matchesHostRoute(consumed, route)) return yield* new EnrollmentDenied();

          const [inserted] =
            yield* sql<RouteRow>`INSERT INTO y3_hosts (environment_id, token_digest, route_id, public_base_url)
            VALUES (${input.environmentId}, ${tokenDigest}, ${consumed.routeId}, ${consumed.publicBaseUrl ?? route?.publicBaseUrl ?? null})
            ON CONFLICT DO NOTHING
            RETURNING environment_id AS environmentId, route_id AS routeId, public_base_url AS publicBaseUrl`;
          if (!inserted) return yield* new EnrollmentDenied();
          return yield* toHost(inserted);
        }),
      )
      .pipe(Effect.catchTags({ EnrollmentDenied: () => Effect.succeed(null) }));
  });

  const findHost = Effect.fn("Y3Connect.findHost")(function* (token: string) {
    const tokenDigest = yield* digest(token);
    const [row] = yield* sql<RouteRow>`SELECT environment_id AS environmentId,
      route_id AS routeId, public_base_url AS publicBaseUrl FROM y3_hosts WHERE token_digest = ${tokenDigest}`;
    return row === undefined ? null : yield* toHost(row);
  });

  const revokeHost = Effect.fn("Y3Connect.revokeHost")(function* (environmentId: EnvironmentId) {
    const rows =
      yield* sql`SELECT 1 FROM y3_routes WHERE environment_id = ${environmentId} AND status <> 'static'`;
    if (rows.length > 0) return yield* new RouteConflict();
    yield* sql`DELETE FROM y3_hosts WHERE environment_id = ${environmentId}`;
  }, sql.withTransaction);

  return HostBindings.of({ issueCode, bind, findHost, revokeHost, reconcile, list, manage });
});

export const layer = Layer.effect(HostBindings, make);
