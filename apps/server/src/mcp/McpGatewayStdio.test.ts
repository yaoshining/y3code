import type { McpStdioTransport } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { HttpServerResponse } from "effect/http";
import { describe, expect, it } from "@effect/vitest";
import type { McpGatewayRoute } from "./McpGateway.ts";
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
    result = { content: [{ type: "text", text: String(++n) }] };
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
  it.live("lists tools, preserves process state, isolates routes and refuses stale calls", () =>
    Effect.gen(function* () {
      const bridge = makeLocalStdioGateway();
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
        bridge(route, transport, encoded(method, params), route.active).pipe(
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
