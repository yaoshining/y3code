import * as NodeEvents from "node:events";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Exercise the separate Unix and TCP listeners with native HTTP.
import * as NodeHttp from "node:http";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Y3_CONNECT_PATHS } from "@t3tools/contracts/y3Connect";
import * as Effect from "effect/Effect";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as FileSystem from "effect/FileSystem";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { sendAdminCommand } from "./adminSocket.ts";
import { parseRoutes } from "./config.ts";
import * as HostBindings from "./HostBindings.ts";
import { makeGateway, routes } from "./http.ts";

it("requires an enrollment code to bind and accepts host tokens only in the authorization header", async () => {
  const app = HttpRouter.toWebHandler(
    routes([]).pipe(
      Layer.provide(HostBindings.layer),
      Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" })),
    ),
    { disableLogger: true },
  );
  await using _cleanup = { [Symbol.asyncDispose]: app.dispose };
  const hostToken = "a".repeat(64);
  const request = (path: string, input?: RequestInit) =>
    app.handler(new Request(new URL(path, "https://connect.example.test"), input));

  const invalid = await request(Y3_CONNECT_PATHS.bind, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      environmentId: "host",
      bindingCode: "b".repeat(32),
      hostToken,
    }),
  });
  expect(invalid.status).toBe(401);
  expect(await invalid.text()).toBe("");
  expect((await request(`${Y3_CONNECT_PATHS.host}?token=${hostToken}`)).status).toBe(401);

  const oversized = await request(Y3_CONNECT_PATHS.bind, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      environmentId: "a".repeat(8192),
      bindingCode: "b".repeat(32),
      hostToken,
    }),
  });
  expect(oversized.status).toBe(400);
});

it.live(
  "enrolls only the configured environment for a scoped code and returns the same route on retry",
  () =>
    Effect.gen(function* () {
      const publicRoutes = yield* parseRoutes(
        JSON.stringify({
          "https://connect.example.test/e/a": "host-a",
          "https://connect.example.test/e/b": "host-b",
        }),
      );
      const route = publicRoutes.get("https://connect.example.test/e/a")!;
      const bindings = yield* HostBindings.HostBindings;
      const code = yield* bindings.issueCode(route);
      const legacy = yield* bindings.issueCode();
      yield* Effect.promise(async () => {
        const provided = Layer.succeed(HostBindings.HostBindings, bindings);
        const app = HttpRouter.toWebHandler(
          routes(publicRoutes.values()).pipe(Layer.provide(provided)),
          {
            disableLogger: true,
          },
        );
        await using _cleanup = { [Symbol.asyncDispose]: app.dispose };
        const unconfigured = HttpRouter.toWebHandler(routes([]).pipe(Layer.provide(provided)), {
          disableLogger: true,
        });
        await using _unconfigured = { [Symbol.asyncDispose]: unconfigured.dispose };
        const hostToken = "a".repeat(64);
        const expected = {
          environmentId: "host-a",
          routeId: "a",
          publicBaseUrl: route.publicBaseUrl,
        };
        const bind = (environmentId: string, bindingCode: string, handler = app.handler) =>
          handler(
            new Request(`https://connect.example.test${Y3_CONNECT_PATHS.bind}`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ environmentId, bindingCode, hostToken }),
            }),
          );
        expect((await bind("host-a", code, unconfigured.handler)).status).toBe(401);
        expect((await bind("host-b", code)).status).toBe(401);
        expect((await bind("host-a", legacy)).status).toBe(401);
        const enrolled = await bind("host-a", code);
        expect(enrolled.status).toBe(200);
        expect(await enrolled.json()).toEqual(expected);
        expect(await (await bind("host-a", code)).json()).toEqual(expected);
        const self = await app.handler(
          new Request(`https://connect.example.test${Y3_CONNECT_PATHS.host}`, {
            headers: { authorization: `Bearer ${hostToken}` },
          }),
        );
        expect(await self.json()).toEqual(expected);
        const directory = await app.handler(
          new Request("https://connect.example.test/v1/y3-connect/hosts"),
        );
        expect(directory.status).toBe(404);
      });
    }).pipe(
      Effect.scoped,
      Effect.provide(
        HostBindings.layer.pipe(Layer.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
      ),
    ),
);

const post = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });

function request(options: NodeHttp.RequestOptions, body?: string) {
  return new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
    const req = NodeHttp.request(
      {
        ...options,
        ...(body === undefined
          ? {}
          : {
              headers: {
                ...options.headers,
                "content-type": "application/json",
                "content-length": Buffer.byteLength(body),
              },
            }),
      },
      (res) => {
        res.setEncoding("utf8");
        let value = "";
        res.on("data", (chunk: string) => {
          value += chunk;
        });
        res.once("end", () => resolve({ status: res.statusCode, body: value }));
        res.once("error", reject);
      },
    );
    req.once("error", reject);
    req.end(body);
  });
}

it.live(
  "persists dynamic routes and shared web isolation, and rolls back a conflicting static map",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      // Use a short path for Unix socket limits, even with the long-path test harness.
      const tmp = yield* fs.makeTempDirectoryScoped({ directory: "/tmp", prefix: "y3-registry-" });
      const socketPath = `${tmp}/admin.sock`;
      const filename = `${tmp}/gateway.sqlite`;
      const webDistDir = `${tmp}/web`;
      yield* fs.makeDirectory(webDistDir);
      const index = '<script src="/__y3-web/entry.js"></script>';
      yield* fs.writeFileString(`${webDistDir}/index.html`, index);
      const origin = "https://connect.example.test";
      const legacyOrigin = "https://legacy.example.test";
      const routes = yield* parseRoutes(
        JSON.stringify({ [legacyOrigin]: "root", [`${legacyOrigin}/e/old`]: "old" }),
      );
      const root = routes.get(legacyOrigin)!;
      const rootToken = "c".repeat(64);
      const layer = HostBindings.layer.pipe(
        Layer.provide(NodeSqliteClient.layer({ filename, readerWorker: false })),
      );
      const decodeAssignment = Schema.decodeUnknownEffect(
        Schema.fromJsonString(
          Schema.Struct({
            route: Schema.Struct({ publicBaseUrl: Schema.String, routeId: Schema.String }),
            bindingCode: Schema.String,
          }),
        ),
      );
      const assign = (identity: string) =>
        sendAdminCommand(socketPath, {
          action: "create",
          name: identity,
          environmentId: EnvironmentId.make(identity),
        }).pipe(Effect.flatMap(decodeAssignment));
      const listen = Effect.fnUntraced(function* (server: NodeHttp.Server) {
        return yield* Effect.promise(async () => {
          const listening = NodeEvents.EventEmitter.once(server, "listening");
          server.listen(0, "127.0.0.1");
          await listening;
          const address = server.address();
          if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
          return (hostname: string, path: string, init?: { method: string; body: string }) =>
            request(
              {
                host: "127.0.0.1",
                port: address.port,
                path,
                method: init?.method,
                headers: { host: hostname },
              },
              init?.body,
            );
        });
      });
      const unsafeSocketDir = `${tmp}/permissive`;
      yield* fs.makeDirectory(unsafeSocketDir);
      yield* fs.chmod(unsafeSocketDir, 0o755);
      const unsafe = yield* makeGateway({
        routes: new Map(),
        enrollment: { origin, socketPath: `${unsafeSocketDir}/admin.sock` },
      }).pipe(Effect.provide(layer), Effect.scoped, Effect.flip);
      expect(unsafe._tag).toBe("AdminSocketError");

      // Recreate the pre-registry root binding independently of gateway startup.
      yield* Effect.gen(function* () {
        const bindings = yield* HostBindings.HostBindings;
        const bindingCode = yield* bindings.issueCode();
        yield* bindings.bind({
          environmentId: root.environmentId,
          bindingCode,
          hostToken: rootToken,
        });
      }).pipe(Effect.provide(layer));
      const [bound, pending] = yield* Effect.gen(function* () {
        const gateway = yield* makeGateway({
          routes,
          webDistDir,
          enrollment: { origin, socketPath },
        });
        expect((yield* fs.stat(socketPath)).mode & 0o777).toBe(0o600);
        const call = yield* listen(gateway.server);
        const assignment = yield* assign("new-host");
        const pending = yield* assign("pending");
        const { routeId } = assignment.route;
        yield* sendAdminCommand(socketPath, { action: "rename", routeId, name: "Renamed" });
        const listing = yield* sendAdminCommand(socketPath, { action: "list" });
        expect(listing).toContain("Renamed");
        expect(listing).not.toContain(assignment.bindingCode);
        yield* Effect.promise(async () => {
          const bad = await request(
            { socketPath, path: Y3_CONNECT_PATHS.admin, method: "POST" },
            '{"action":"create","name":" "}',
          );
          expect(bad.status).toBe(400);
          const input = post({
            environmentId: "new-host",
            hostToken: "a".repeat(64),
            bindingCode: assignment.bindingCode,
          });
          expect((await call("legacy.example.test", Y3_CONNECT_PATHS.bind, input)).status).toBe(
            401,
          );
          expect((await call("connect.example.test", Y3_CONNECT_PATHS.bind, input)).status).toBe(
            200,
          );
          expect(
            (
              await call(
                "connect.example.test",
                new URL(assignment.route.publicBaseUrl).pathname + "/api/ping",
              )
            ).status,
          ).toBe(503);
        });
        return [assignment, pending] as const;
      }).pipe(Effect.provide(layer), Effect.scoped);

      const rollbackUrl = "https://staging.example.test/e/test";
      const conflict = yield* parseRoutes(
        JSON.stringify({
          [rollbackUrl]: "rolled-back",
          [bound.route.publicBaseUrl]: "replacement",
        }),
      );
      const rejected = yield* makeGateway({ routes: conflict }).pipe(
        Effect.provide(layer),
        Effect.scoped,
        Effect.flip,
      );
      expect(rejected._tag).toBe("RouteConflict");
      const rollback = yield* parseRoutes(
        JSON.stringify({ [legacyOrigin]: "root", [rollbackUrl]: "different" }),
      );
      yield* Effect.gen(function* () {
        const gateway = yield* makeGateway({ routes: rollback, webDistDir });
        const bindings = yield* HostBindings.HostBindings;
        expect(yield* bindings.findHost(rootToken)).toEqual({ environmentId: "root" });
        expect((yield* bindings.findHost("a".repeat(64)))?.publicBaseUrl).toBe(
          bound.route.publicBaseUrl,
        );
        const call = yield* listen(gateway.server);
        yield* Effect.promise(async () => {
          const probe = (url: string) => new URL(url).pathname + "/api/ping";
          expect(
            (await call("connect.example.test", probe(bound.route.publicBaseUrl))).status,
          ).toBe(503);
          expect(
            (await call("connect.example.test", probe(pending.route.publicBaseUrl))).status,
          ).toBe(404);
          expect(
            (
              await call(
                "connect.example.test",
                Y3_CONNECT_PATHS.bind,
                post({
                  environmentId: "pending",
                  hostToken: "b".repeat(64),
                  bindingCode: pending.bindingCode,
                }),
              )
            ).status,
          ).toBe(401);
          const response = await call("connect.example.test", "/");
          expect(response.status).toBe(200);
          expect(response.body).toBe(index);
          expect((await call("legacy.example.test", "/")).body).toBe(index);
          expect((await call("legacy.example.test", "/e/old/api/ping")).status).toBe(404);
        });
      }).pipe(Effect.provide(layer), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer)),
);
