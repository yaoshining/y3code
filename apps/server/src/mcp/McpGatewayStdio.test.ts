import { BotId } from "@t3tools/contracts/botIds";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { McpStdioTransport } from "@t3tools/contracts/agentTools";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpClientOAuth from "./McpClientOAuth.ts";
import * as McpGateway from "./McpGateway.ts";
import { type McpGatewayRoute } from "./McpGateway.ts";
import { agentTools } from "./resolveAgentTools.ts";
import { makeLocalStdioGateway } from "./McpGatewayStdio.ts";

const fixture = String.raw`
const rl = require("node:readline").createInterface({ input: process.stdin });
let n = 0;
rl.on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  let result;
  if (m.method === "initialize") {
    result = { protocolVersion: m.params.protocolVersion, serverInfo: { name: "stdio fixture", version: "1" }, capabilities: { tools: {} } };
  } else if (m.method === "tools/list") {
    result = { tools: [{ name: "count", inputSchema: { type: "object" } }] };
  } else if (m.method === "tools/call") {
    result = { content: [{ type: "text", text: String(m.params?.name === "pid" ? process.pid : ++n) }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
});`;
const transport: McpStdioTransport = {
  type: "stdio",
  command: process.execPath,
  args: ["-e", fixture],
  env: [],
};
const encoded = (method: string, params: Record<string, unknown> = {}) =>
  new TextEncoder().encode(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }));

describe("local stdio MCP gateway", () => {
  it.live("awaits Bot process-group teardown and cancels an admitted stdio call", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      if (platform === "win32") return;
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const canonical = yield* fs.realPath(cwd);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          vi.stubEnv("NODE_V8_COVERAGE", cwd);
        }),
        () =>
          Effect.sync(() => {
            vi.unstubAllEnvs();
          }),
      );
      const ended = yield* Deferred.make<void>();
      const identity = {};
      const { forward, close } = makeLocalStdioGateway();
      const terminate = Deferred.succeed(ended, undefined).pipe(Effect.andThen(close(identity)));
      yield* Effect.addFinalizer(() => terminate.pipe(Effect.orDie));
      const config: McpStdioTransport = {
        ...transport,
        args: [
          "-e",
          String.raw`
          const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
          child.once("exit", () => process.exit(0));
          process.on("SIGTERM", () => child.kill());
          const rl = require("node:readline").createInterface({ input: process.stdin });
          rl.on("line", (line) => {
            const m = JSON.parse(line);
            if (m.id === undefined || m.params?.name === "stall") return;
            const result = m.method === "initialize"
              ? { protocolVersion: m.params.protocolVersion, serverInfo: { name: "fixture", version: "1" }, capabilities: { tools: {} } }
              : { content: [{ type: "text", text: JSON.stringify({ pid: process.pid, child: child.pid, cwd: process.cwd(), secret: process.env.FIXTURE, path: process.env.PATH, coverage: process.env.NODE_V8_COVERAGE ?? null }) }] };
            process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\n");
          });`,
        ],
        env: [{ name: "FIXTURE", value: "only-this-server", sensitive: true }],
      };
      const isActiveNow = () => !Deferred.isDoneUnsafe(ended);
      const route: McpGatewayRoute = {
        upstream: { name: "group-fixture", transport: config },
        bot: {
          botId: BotId.make("group"),
          projectId: ProjectId.make("group"),
          authorityEpoch: 0,
          key: "group",
          cwd: canonical,
          admit: (_, action) => Effect.sync(() => (isActiveNow() ? action() : undefined)),
          withCall: (_, work) => work,
        },
        stdioIdentity: identity,
        ended: Deferred.await(ended),
        active: Effect.sync(isActiveNow),
        isActiveNow,
        ownsSession: () => false,
        claimSession: () => undefined,
        dropSession: () => undefined,
        setSignInRequired: () => undefined,
      };
      const call = (name: string, forwarded?: Deferred.Deferred<void>) => {
        let admissions = 0;
        return forward(
          {
            ...route,
            bot: {
              ...route.bot!,
              admit: (target, action) =>
                route
                  .bot!.admit(target, action)
                  .pipe(
                    Effect.tap(() =>
                      ++admissions === 2 && forwarded !== undefined
                        ? Deferred.succeed(forwarded, undefined)
                        : Effect.void,
                    ),
                  ),
            },
          },
          encoded("tools/call", { name }),
          route.active,
        ).pipe(Effect.map(HttpServerResponse.toWeb));
      };
      const response = yield* call("info");
      const body = (yield* Effect.promise(() => response.json())) as {
        result: { content: [{ text: string }] };
      };
      const info = JSON.parse(body.result.content[0].text) as {
        pid: number;
        child: number;
        cwd: string;
        secret: string;
      };
      expect(info).toEqual({
        pid: expect.any(Number),
        child: expect.any(Number),
        cwd: canonical,
        secret: "only-this-server",
        coverage: null,
      });
      const admitted = yield* Deferred.make<void>();
      const pending = yield* call("stall", admitted).pipe(Effect.forkChild);
      yield* Deferred.await(admitted);
      yield* terminate;
      expect((yield* Fiber.join(pending)).status).toBe(403);
      expect(() => process.kill(-info.pid, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      expect(() => process.kill(info.child, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      expect((yield* call("info")).status).toBe(403);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );

  it.live("retries an unsignalable Bot group without restoring its route", () =>
    Effect.gen(function* () {
      if (yield* HostProcess.isWindows) return;
      const gateway = yield* McpGateway.McpGateway;
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const botId = BotId.make("retry-bot");
      const projectId = ProjectId.make("retry-project");
      const threadId = ThreadId.make("retry-thread");
      const providerInstanceId = ProviderInstanceId.make("codey");
      const credentialId = "retry-credential";
      const scope = {
        environmentId: EnvironmentId.make("retry-environment"),
        requestNamespace: credentialId,
        client: undefined,
        thread: { threadId, providerInstanceId, providerSessionId: credentialId },
        capabilities: new Set<never>(),
        issuedAt: 0,
      };
      yield* gateway.route({
        enabled: true,
        gatewayOnly: true,
        providerInstanceId,
        threadId,
        credentialId,
        endpoint: "http://127.0.0.1/mcp",
        authorizationHeader: "Bearer retry",
        tools: agentTools([{ name: "retry-stdio", transport }], []),
        bot: {
          botId,
          projectId,
          cwd,
          authorityEpoch: 0,
          key: "retry",
          admit: (_, action) => Effect.sync(action),
          withCall: (_, work) => work,
        },
      });
      const route = (yield* gateway.upstream(scope, "retry-stdio"))!;
      const call = gateway.forwardStdio(
        route,
        encoded("tools/call", { name: "pid" }),
        route.active,
      );
      const response = HttpServerResponse.toWeb(yield* call);
      const body = (yield* Effect.promise(() => response.json())) as {
        result: { content: [{ text: string }] };
      };
      const group = -Number(body.result.content[0].text);
      const kill = process.kill.bind(process);
      {
        using denied = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
          if (pid === group) throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
          return kill(pid, signal);
        });
        const failed = yield* gateway.revokeBotRoutes(botId, projectId).pipe(Effect.flip);
        expect(failed._tag).toBe("McpStdioTeardownError");
        expect(denied).toHaveBeenCalledWith(group, "SIGTERM");
        expect(denied).toHaveBeenCalledWith(group, "SIGKILL");
        expect(kill(group, 0)).toBe(true);
        expect(yield* gateway.upstream(scope, "retry-stdio")).toBeUndefined();
        expect(HttpServerResponse.toWeb(yield* call).status).toBe(403);
      }
      yield* gateway.revokeBotRoutes(botId, projectId);
      expect(() => kill(group, 0)).toThrow(expect.objectContaining({ code: "ESRCH" }));
      expect(yield* gateway.upstream(scope, "retry-stdio")).toBeUndefined();
      expect(HttpServerResponse.toWeb(yield* call).status).toBe(403);
    }).pipe(
      Effect.provide(
        McpGateway.layer.pipe(
          Layer.provide(McpClientOAuth.layer),
          Layer.provide(ServerSecretStore.layer),
          Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "y3-stdio-retry-" })),
          Layer.provideMerge(
            Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer),
          ),
        ),
      ),
      Effect.scoped,
    ),
  );

  it.live("lists tools, preserves process state, isolates routes and refuses stale calls", () =>
    Effect.gen(function* () {
      const { forward: bridge } = makeLocalStdioGateway();
      const makeRoute = Effect.gen(function* () {
        const ended = yield* Deferred.make<void>();
        const close = Deferred.succeed(ended, undefined);
        yield* Effect.addFinalizer(() => close);
        const route: McpGatewayRoute = {
          upstream: { name: "local-fixture", transport },
          ended: Deferred.await(ended),
          active: Deferred.isDone(ended).pipe(Effect.map((done) => !done)),
          ownsSession: () => false,
          claimSession: () => undefined,
          setSignInRequired: () => undefined,
          dropSession: () => undefined,
        };
        return { route, close };
      });
      const one = yield* makeRoute;
      const two = yield* makeRoute;
      const request = (route: McpGatewayRoute, method: string, params = {}) =>
        bridge(route, encoded(method, params), route.active).pipe(
          Effect.map((response) => HttpServerResponse.toWeb(response)),
        );
      const json = (response: Response) => Effect.promise(() => response.json());
      expect(yield* json(yield* request(one.route, "tools/list"))).toMatchObject({
        result: { tools: [{ name: "count" }] },
      });
      for (const [route, expected] of [
        [one.route, "1"],
        [one.route, "2"],
        [two.route, "1"],
      ] as const) {
        const response = yield* request(route, "tools/call", { name: "count" });
        expect(yield* json(response)).toMatchObject({ result: { content: [{ text: expected }] } });
      }
      yield* one.close;
      expect((yield* request(one.route, "tools/call", { name: "count" })).status).toBe(404);
      expect(yield* json(yield* request(two.route, "tools/call", { name: "count" }))).toMatchObject(
        {
          result: { content: [{ text: "2" }] },
        },
      );
    }).pipe(Effect.scoped),
  );
});
