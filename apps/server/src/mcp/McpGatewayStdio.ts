import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mcpServerVariableRecord } from "@t3tools/contracts/agentTools";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as HostProcess from "@t3tools/shared/HostProcess";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { McpGatewayRoute } from "./McpGateway.ts";
import { BotMcpStdioTransport } from "./BotMcpStdioTransport.ts";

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

export class McpStdioTeardownError extends Schema.TaggedError<McpStdioTeardownError>()(
  "McpStdioTeardownError",
  {},
) {
  override get message() {
    return "Could not confirm MCP stdio teardown.";
  }
}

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
  readonly transport: Transport;
  readonly ready: Promise<void>;
  closing?: Promise<void>;
}

/** One MCP process per authorized route; a tool can keep state between calls. */
export function makeLocalStdioGateway() {
  const connections = new WeakMap<object, Connection>();
  const fenced = new WeakSet<object>();
  const close = Effect.fn("McpGateway.closeStdio")(function* (key: object) {
    fenced.add(key);
    const entry = connections.get(key);
    if (entry === undefined) return;
    yield* Effect.tryPromise({
      try: () =>
        (entry.closing ??= Promise.resolve()
          .then(() => entry.transport.close())
          .then(
            () => {
              if (connections.get(key) === entry) connections.delete(key);
            },
            (cause: unknown) => {
              delete entry.closing;
              throw cause;
            },
          )),
      catch: () => new McpStdioTeardownError(),
    });
  });
  const forward = Effect.fn("McpGateway.forwardStdio")(function* (
    route: McpGatewayRoute,
    body: Uint8Array,
    authorized: Effect.Effect<boolean>,
  ) {
    const { transport } = route.upstream;
    if (transport.type !== "stdio") return HttpServerResponse.empty({ status: 404 });
    const parsed = Request(new TextDecoder().decode(body));
    if (parsed._tag === "None") return failure(null, -32600, "Invalid MCP request.");
    const { id, method, params } = parsed.value;
    if (id === undefined) return HttpServerResponse.empty({ status: 202 });
    const revoked = HttpServerResponse.empty({ status: route.bot === undefined ? 404 : 403 });
    if (!(yield* authorized)) return revoked;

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

    const key = route.stdioIdentity ?? route.upstream;
    const admit = <A>(action: () => A) =>
      route.bot === undefined
        ? authorized.pipe(Effect.map((allowed) => (allowed ? action() : undefined)))
        : route.bot.admit(route.upstream, () =>
            route.isActiveNow?.() === true ? action() : undefined,
          );
    const perform = Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      const environment = yield* HostProcess.Environment;
      const context = yield* Effect.context<never>();
      const active = yield* admit(() => {
        if (fenced.has(key)) return undefined;
        const existing = connections.get(key);
        if (existing !== undefined) return { entry: existing };
        const local =
          route.bot === undefined
            ? new StdioClientTransport({
                command: transport.command,
                args: [...transport.args],
                env: mcpServerVariableRecord(transport.env),
                stderr: "ignore",
              })
            : new BotMcpStdioTransport(
                transport,
                route.bot.cwd,
                platform,
                environment,
                () => route.isActiveNow?.() === true,
              );
        const client = new Client({ name: "Y3 Code", version: "1.0.0" });
        const closed = Deferred.makeUnsafe<void>();
        const entry: Connection = {
          client,
          transport: local,
          ready: client.connect(local, { timeout: START_TIMEOUT_MS }),
        };
        connections.set(key, entry);
        client.onclose = () => {
          if (!fenced.has(key) && connections.get(key) === entry) connections.delete(key);
          Deferred.doneUnsafe(closed, Effect.void);
        };
        void entry.ready.catch(() =>
          Effect.runPromiseWith(context)(
            close(key).pipe(Effect.catch((cause) => Effect.logWarning(cause.message))),
          ),
        );
        return { entry, closed };
      });
      if (active === undefined) return revoked;
      if (active.closed !== undefined && route.bot === undefined) {
        yield* Effect.raceFirst(
          route.ended.pipe(Effect.andThen(close(key))),
          Deferred.await(active.closed),
        ).pipe(
          Effect.catch((cause) => Effect.logWarning(cause.message)),
          Effect.forkDetach,
        );
      }
      yield* Effect.tryPromise({
        try: () => active.entry.ready,
        catch: (cause) => new LocalMcpFailed({ stage: "connect", cause }),
      });
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const signal = yield* Effect.abortSignal;
          const pending = yield* admit(() => {
            if (fenced.has(key) || connections.get(key) !== active.entry) return undefined;
            const result: Promise<unknown> =
              method === "tools/list"
                ? active.entry.client.listTools(typeof cursor === "string" ? { cursor } : {}, {
                    signal,
                    timeout: START_TIMEOUT_MS,
                  })
                : active.entry.client.callTool(
                    {
                      name: name as string,
                      ...(args === undefined ? {} : { arguments: args as Record<string, unknown> }),
                    },
                    undefined,
                    { signal, timeout: TOOL_TIMEOUT_MS },
                  );
            // Abort can win before the waiting fiber installs its rejection handler.
            void result.catch(() => undefined);
            return { result };
          });
          if (pending === undefined) return revoked;
          const result = yield* Effect.tryPromise({
            try: () => pending.result,
            catch: (cause) =>
              new LocalMcpFailed({ stage: method === "tools/list" ? "list" : "call", cause }),
          });
          if (!(yield* authorized)) return revoked;
          return reply(id, result);
        }),
      );
    });
    const tracked = route.bot === undefined ? perform : route.bot.withCall(route.upstream, perform);
    return yield* Effect.raceFirst(
      tracked.pipe(
        Effect.map((response) => response ?? revoked),
        Effect.orElseSucceed(() => failure(id, -32603, "Local MCP request failed.")),
      ),
      route.ended.pipe(Effect.as(revoked)),
    );
  });
  return { forward, close };
}
