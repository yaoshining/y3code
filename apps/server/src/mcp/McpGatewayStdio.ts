import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mcpServerVariableRecord, type McpStdioTransport } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpServerResponse } from "effect/http";

import type { McpGatewayRoute } from "./McpGateway.ts";

const Request = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      jsonrpc: Schema.Literal("2.0"),
      id: Schema.optional(Schema.Union([Schema.String, Schema.Number])),
      method: Schema.String,
      params: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
);

class LocalMcpFailed extends Schema.TaggedError<
  LocalMcpFailed,
  { readonly brand: unique symbol }
>()("LocalMcpFailed", {
  stage: Schema.Literals(["connect", "list", "call"]),
  cause: Schema.Defect(),
}) {}

const START_TIMEOUT_MS = 4_000;
const TOOL_TIMEOUT_MS = 60_000;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const reply = (id: string | number, result: unknown) => {
  const data = JSON.stringify({ jsonrpc: "2.0", id, result });
  return Buffer.byteLength(data) <= MAX_RESPONSE_BYTES
    ? HttpServerResponse.text(data, { contentType: "application/json" })
    : failure(id, -32603, "Local MCP response is too large.");
};
const failure = (id: string | number | null, code: number, message: string) =>
  HttpServerResponse.jsonUnsafe({ jsonrpc: "2.0", id, error: { code, message } });

interface Connection {
  readonly client: Client;
  readonly transport: StdioClientTransport;
  readonly ready: Promise<void>;
  readonly route: McpGatewayRoute;
}

/** One MCP process per authorized route; a tool can keep state between calls. */
export function makeLocalStdioGateway() {
  const connections = new WeakMap<object, Connection>();
  return Effect.fn("McpGateway.forwardStdio")(function* (
    route: McpGatewayRoute,
    transport: McpStdioTransport,
    body: Uint8Array,
    authorized: Effect.Effect<boolean>,
  ) {
    const parsed = Request(new TextDecoder().decode(body));
    if (parsed._tag === "None") return failure(null, -32600, "Invalid MCP request.");
    const { id, method, params } = parsed.value;
    if (id === undefined) return HttpServerResponse.empty({ status: 202 });
    if (!(yield* authorized)) return HttpServerResponse.empty({ status: 404 });

    if (method === "initialize") {
      return reply(id, {
        protocolVersion:
          typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "Y3 Code local MCP bridge", version: "1.0.0" },
      });
    }
    if (method === "ping") return reply(id, {});
    if (method !== "tools/list" && method !== "tools/call") {
      return failure(id, -32601, "Method not available through the local tools bridge.");
    }
    const name = params?.name;
    const args = params?.arguments;
    const cursor = params?.cursor;
    if (
      (method === "tools/call" &&
        (typeof name !== "string" ||
          (args !== undefined &&
            (args === null || Array.isArray(args) || typeof args !== "object")))) ||
      (method === "tools/list" && cursor !== undefined && typeof cursor !== "string")
    )
      return failure(id, -32602, "Invalid MCP tool parameters.");

    const key = route.upstream;
    const remove = (entry: Connection) => {
      if (connections.get(key) === entry) connections.delete(key);
      void entry.transport.close().catch(() => undefined);
    };
    let entry = connections.get(key);
    if (entry !== undefined && !(yield* entry.route.active)) {
      remove(entry);
      entry = undefined;
    }
    // Re-read after the authorization wait: never spawn from a revoked request.
    if (!(yield* authorized)) return HttpServerResponse.empty({ status: 404 });
    // A concurrent list may have installed the connection while this request was checking policy.
    entry = entry ?? connections.get(key);
    if (entry === undefined) {
      const closed = Deferred.makeUnsafe<void>();
      const local = new StdioClientTransport({
        command: transport.command,
        args: [...transport.args],
        env: mcpServerVariableRecord(transport.env),
        stderr: "ignore",
      });
      const client = new Client({ name: "Y3 Code", version: "1.0.0" });
      entry = {
        client,
        transport: local,
        ready: client.connect(local, { timeout: START_TIMEOUT_MS }),
        route,
      };
      const created = entry;
      connections.set(key, created);
      client.onclose = () => {
        if (connections.get(key) === created) connections.delete(key);
        Deferred.doneUnsafe(closed, Effect.void);
      };
      void created.ready.catch(() => {
        remove(created);
        Deferred.doneUnsafe(closed, Effect.void);
      });
      yield* Effect.raceFirst(
        route.ended.pipe(Effect.andThen(Effect.sync(() => remove(created)))),
        Deferred.await(closed),
      ).pipe(Effect.forkDetach);
    }
    const active = entry;
    const perform = Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () => active.ready,
        catch: (cause) => new LocalMcpFailed({ stage: "connect", cause }),
      });
      if (!(yield* active.route.active) || !(yield* authorized)) {
        return HttpServerResponse.empty({ status: 404 });
      }
      const result = yield* Effect.tryPromise({
        try: async (signal): Promise<unknown> =>
          method === "tools/list"
            ? active.client.listTools(typeof cursor === "string" ? { cursor } : {}, {
                signal,
                timeout: START_TIMEOUT_MS,
              })
            : active.client.callTool(
                {
                  name: name as string,
                  ...(args === undefined ? {} : { arguments: args as Record<string, unknown> }),
                },
                undefined,
                { signal, timeout: TOOL_TIMEOUT_MS },
              ),
        catch: (cause) =>
          new LocalMcpFailed({ stage: method === "tools/list" ? "list" : "call", cause }),
      });
      if (!(yield* authorized)) return HttpServerResponse.empty({ status: 404 });
      return reply(id, result);
    });
    return yield* Effect.raceFirst(
      perform.pipe(Effect.orElseSucceed(() => failure(id, -32603, "Local MCP request failed."))),
      route.ended.pipe(Effect.as(HttpServerResponse.empty({ status: 404 }))),
    );
  });
}
