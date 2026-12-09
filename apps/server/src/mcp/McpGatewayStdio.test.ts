// @effect-diagnostics nodeBuiltinImport:off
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
  it("lists tools, preserves process state, isolates routes and refuses stale calls", async () => {
    const bridge = makeLocalStdioGateway();
    const makeRoute = async () => {
      const ended = await Effect.runPromise(Deferred.make<void>());
      const route: McpGatewayRoute = {
        upstream: { name: "local-fixture", transport },
        ended: Deferred.await(ended),
        active: Deferred.isDone(ended).pipe(Effect.map((done) => !done)),
        ownsSession: () => false,
        claimSession: () => undefined,
        setSignInRequired: () => undefined,
        dropSession: () => undefined,
      };
      return { route, close: () => Effect.runPromise(Deferred.succeed(ended, undefined)) };
    };
    const one = await makeRoute();
    const two = await makeRoute();
    const request = async (route: McpGatewayRoute, method: string, params = {}) => {
      const response = await Effect.runPromise(
        bridge(route, transport, encoded(method, params), route.active),
      );
      return HttpServerResponse.toWeb(response);
    };
    try {
      expect(await (await request(one.route, "tools/list")).json()).toMatchObject({
        result: { tools: [{ name: "count" }] },
      });
      for (const [route, expected] of [
        [one.route, "1"],
        [one.route, "2"],
        [two.route, "1"],
      ] as const) {
        expect(await (await request(route, "tools/call", { name: "count" })).json()).toMatchObject({
          result: { content: [{ text: expected }] },
        });
      }
      await one.close();
      expect((await request(one.route, "tools/call", { name: "count" })).status).toBe(404);
      expect(
        await (await request(two.route, "tools/call", { name: "count" })).json(),
      ).toMatchObject({
        result: { content: [{ text: "2" }] },
      });
    } finally {
      await Promise.all([one.close(), two.close()]);
    }
  });
});
