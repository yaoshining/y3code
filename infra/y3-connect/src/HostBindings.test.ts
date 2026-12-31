import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, it, expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as HostBindings from "./HostBindings.ts";

const layer = HostBindings.layer.pipe(
  Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
);

describe("Y3 Connect host enrollment", () => {
  it.effect(
    "allocates one route per identity and consumes a dynamic code and host token atomically",
    () =>
      Effect.gen(function* () {
        const bindings = yield* HostBindings.HostBindings;
        const origin = "https://code.example.test";
        const environmentId = EnvironmentId.make("first");
        const command = { action: "create", name: "First", environmentId } as const;
        const [a, b, other] = yield* Effect.all(
          [
            bindings.manage(origin, command),
            bindings.manage(origin, command),
            bindings.manage(origin, { ...command, environmentId: EnvironmentId.make("other") }),
          ],
          { concurrency: "unbounded" },
        );
        expect([a, b].filter(Boolean)).toHaveLength(1);
        const { route, bindingCode } = (a ?? b)!;
        expect(other?.route.routeId).not.toBe(route.routeId);
        const request = {
          environmentId,
          bindingCode: bindingCode!,
          publicBaseUrl: route.publicBaseUrl,
          hostToken: "a".repeat(64),
        };
        const bind = (input: typeof request, hostname = "code.example.test") =>
          bindings.bind(input, null, { origin, requestHost: hostname });
        expect(yield* bind({ ...request, environmentId: other!.route.environmentId })).toBeNull();
        expect(yield* bind({ ...request, publicBaseUrl: other!.route.publicBaseUrl })).toBeNull();
        expect(yield* bind(request, "other.example.test")).toBeNull();
        expect(yield* bindings.bind(request, null)).toBeNull();

        const legacy = {
          environmentId: EnvironmentId.make("legacy"),
          hostToken: request.hostToken,
        };
        yield* bindings.bind({ ...legacy, bindingCode: yield* bindings.issueCode() });
        expect(yield* bind(request)).toBeNull();
        expect((yield* bindings.list).find((row) => row.routeId === route.routeId)?.status).toBe(
          "pending",
        );
        const contenders = ["b", "c"].map((value) => ({ ...request, hostToken: value.repeat(64) }));
        const accepted = yield* Effect.forEach(contenders, (candidate) => bind(candidate), {
          concurrency: "unbounded",
        });
        expect(accepted.filter(Boolean)).toHaveLength(1);
        const winner = contenders[accepted[0] ? 0 : 1]!;
        expect(yield* bind(winner)).toEqual({
          environmentId,
          routeId: route.routeId,
          publicBaseUrl: route.publicBaseUrl,
        });
        const revoke = { action: "revoke", routeId: route.routeId } as const;
        expect((yield* bindings.manage(origin, revoke))?.route.status).toBe("revoked");
        expect((yield* bindings.manage(origin, revoke))?.route.status).toBe("revoked");
        expect(yield* bind(winner)).toBeNull();
        expect(yield* bindings.findHost(winner.hostToken)).toBeNull();
        expect(yield* bindings.manage(origin, command)).toBeNull();
      }).pipe(Effect.provide(layer)),
  );

  it.effect("expires a pending dynamic code and renews without reassigning its route", () =>
    Effect.gen(function* () {
      const bindings = yield* HostBindings.HostBindings;
      const origin = "https://code.example.test";
      const environmentId = EnvironmentId.make("first");
      const result = (yield* bindings.manage(origin, {
        action: "create",
        name: "First",
        environmentId,
      }))!;
      const { routeId, publicBaseUrl } = result.route;
      const bind = (bindingCode: string) =>
        bindings.bind({ environmentId, bindingCode, hostToken: "a".repeat(64) }, null, {
          origin,
          requestHost: "code.example.test",
        });
      yield* TestClock.adjust("10 minutes");
      expect((yield* bindings.list)[0]?.status).toBe("expired");
      expect(yield* bind(result.bindingCode!)).toBeNull();
      const renewed = (yield* bindings.manage(origin, { action: "renew", routeId }))!;
      expect(renewed.route.publicBaseUrl).toBe(publicBaseUrl);
      yield* bindings.manage(origin, { action: "expire", routeId });
      expect(yield* bind(renewed.bindingCode!)).toBeNull();
      const final = (yield* bindings.manage(origin, { action: "renew", routeId }))!;
      expect((yield* bind(final.bindingCode!))?.publicBaseUrl).toBe(publicBaseUrl);
      expect(yield* bindings.manage(origin, { action: "renew", routeId })).toBeNull();
    }).pipe(Effect.provide(layer)),
  );
  it.effect("accepts one enrollment per code and lets a host retry a lost response", () =>
    Effect.gen(function* () {
      const bindings = yield* HostBindings.HostBindings;
      const code = yield* bindings.issueCode();
      const first = {
        environmentId: EnvironmentId.make("first"),
        bindingCode: code,
        hostToken: "a".repeat(64),
      };
      const second = {
        environmentId: EnvironmentId.make("second"),
        bindingCode: code,
        hostToken: "b".repeat(64),
      };
      const accepted = yield* Effect.all([bindings.bind(first), bindings.bind(second)], {
        concurrency: "unbounded",
      });
      expect(accepted.filter(Boolean)).toHaveLength(1);
      const winner = accepted[0] ? first : second;
      const loser = accepted[0] ? second : first;
      expect(yield* bindings.bind(winner)).toEqual({ environmentId: winner.environmentId });
      expect(yield* bindings.findHost(loser.hostToken)).toBeNull();
      expect(yield* bindings.findHost(winner.hostToken)).toEqual({
        environmentId: winner.environmentId,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.effect("migrates the legacy tables without changing a preexisting root host token", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE y3_binding_codes (digest TEXT PRIMARY KEY NOT NULL, expires_at INTEGER NOT NULL) STRICT`;
      yield* sql`CREATE TABLE y3_hosts (environment_id TEXT PRIMARY KEY NOT NULL, token_digest TEXT NOT NULL UNIQUE) STRICT`;
      const token = "a".repeat(64);
      const digest = yield* Effect.promise(async () =>
        Buffer.from(
          await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)),
        ).toString("hex"),
      );
      yield* sql`INSERT INTO y3_hosts VALUES ('legacy', ${digest})`;
      yield* Effect.gen(function* () {
        const bindings = yield* HostBindings.HostBindings;
        expect(yield* bindings.findHost(token)).toEqual({ environmentId: "legacy" });
        expect(
          yield* bindings.bind(
            {
              environmentId: EnvironmentId.make("legacy"),
              hostToken: token,
              bindingCode: "b".repeat(32),
            },
            {
              environmentId: EnvironmentId.make("legacy"),
              publicBaseUrl: "https://code.example.test",
            },
          ),
        ).toEqual({ environmentId: "legacy" });
      }).pipe(Effect.provide(HostBindings.layer));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("does not accept an expired code or let another code replace an enrolled host", () =>
    Effect.gen(function* () {
      const bindings = yield* HostBindings.HostBindings;
      const expired = yield* bindings.issueCode();
      yield* TestClock.adjust("10 minutes");
      const first = { environmentId: EnvironmentId.make("first"), hostToken: "a".repeat(64) };
      expect(yield* bindings.bind({ ...first, bindingCode: expired })).toBeNull();
      const code = yield* bindings.issueCode();
      yield* bindings.bind({ ...first, bindingCode: code });
      const next = yield* bindings.issueCode();
      expect(
        yield* bindings.bind({ ...first, hostToken: "b".repeat(64), bindingCode: next }),
      ).toBeNull();
      expect(
        yield* bindings.bind({
          environmentId: EnvironmentId.make("second"),
          hostToken: "b".repeat(64),
          bindingCode: next,
        }),
      ).toEqual({ environmentId: "second" });
      yield* bindings.revokeHost(first.environmentId);
      expect(yield* bindings.findHost(first.hostToken)).toBeNull();
    }).pipe(Effect.provide(layer)),
  );
});
