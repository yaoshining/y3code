import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProjectId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type MilestoneEvent, MilestoneId } from "@t3tools/contracts/milestones";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as Mac from "effect/crypto/Mac";
import * as Base64 from "effect/encoding/Base64";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import { parseBearerToken } from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import type * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as McpWebhookTransport from "../mcp/McpWebhookTransport.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import {
  descriptorOf,
  layerLinkingEnvironment,
  linkTo,
  servePeer,
} from "../peer/PeerLinks.testkit.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as MilestoneHub from "./MilestoneHub.ts";

const environmentId = EnvironmentId.make("environment-milestone-events-test");
const clientToken = "clientTokenWithoutDots";
const threadToken = "threadTokenWithoutDots";
const hostToken = "hostTokenWithoutDots";
const threadScope: McpInvocationContext.McpThreadInvocationScope = {
  environmentId,
  requestNamespace: "provider-session",
  thread: {
    threadId: ThreadId.make("thread-agent"),
    providerSessionId: "provider-session",
    providerInstanceId: ProviderInstanceId.make("codex"),
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};
// A script on the host: signed in as no outside client.
const hostScope: McpInvocationContext.McpInvocationScope = {
  environmentId,
  requestNamespace: "host",
  thread: undefined,
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

// The Standard Webhooks example secret: base64 of 24 bytes.
const secret = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

/** The Standard Webhooks check a receiver runs: any `v1,` signature over id, timestamp and body. */
const signedBy = Effect.fnUntraced(function* (
  secretValue: string,
  headers: Readonly<Record<string, string | undefined>>,
  body: string,
) {
  const mac = yield* Mac.Mac;
  const bytes = Base64.decode(secretValue.slice("whsec_".length));
  if (bytes._tag === "Failure") return false;
  const key = yield* Mac.key(Mac.hmacSha256, bytes.success);
  const tag = yield* mac.sign(
    key,
    new TextEncoder().encode(`${headers["webhook-id"]}.${headers["webhook-timestamp"]}.${body}`),
  );
  return (headers["webhook-signature"] ?? "").split(" ").includes(`v1,${Base64.encode(tag)}`);
}, Effect.orDie);

interface Delivery {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly raw: string;
  readonly body: Record<string, any>;
  readonly reply: Deferred.Deferred<Answer>;
}

/** `open` sends the body and never ends it. */
interface Answer {
  readonly status: number;
  readonly body?: string;
  readonly open?: boolean;
}

const settled = (
  id: string,
  options: { readonly project?: string; readonly at?: string } = {},
): MilestoneEvent => ({
  id: MilestoneId.make(id),
  type: "thread.run_settled",
  occurredAt: options.at ?? "1970-01-01T00:00:00.000Z",
  projectId: ProjectId.make(options.project ?? "project:a"),
  threadId: ThreadId.make(`thread:${id}`),
  parentThreadId: null,
  actor: { type: "agent" },
  isSubagentChild: false,
  runId: RunId.make(`run:${id}`),
  outcome: "completed",
});

type JsonRpcResponse = {
  readonly result?: Record<string, any>;
  readonly error?: { readonly code: number; readonly data?: unknown };
};

const serve = Effect.gen(function* () {
  const { getEnvironmentId } = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const localEnvironmentId = yield* getEnvironmentId;
  const sessions = yield* SessionStore.SessionStore;
  const clientSession = yield* sessions.issue({
    subject: "milestone-events-bot",
    client: { label: "Bot", deviceType: "bot" },
  });
  const clientScope: McpInvocationContext.McpInvocationScope = {
    environmentId: localEnvironmentId,
    requestNamespace: clientSession.sessionId,
    thread: undefined,
    client: { sessionId: clientSession.sessionId, label: "Bot", access: "read-only" },
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };
  const deliveries = yield* Queue.unbounded<Delivery>();
  const replies = new Set<Delivery["reply"]>();
  // The webhook receiver: each POST waits for the test to answer it.
  const receiver = HttpRouter.add(
    "POST",
    "/hook",
    Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
      const raw = yield* request.text;
      const reply = yield* Deferred.make<Answer>();
      replies.add(reply);
      yield* Queue.offer(deliveries, {
        headers: request.headers,
        raw,
        body: JSON.parse(raw),
        reply,
      });
      const answer = yield* Deferred.await(reply);
      return answer.open === true
        ? HttpServerResponse.stream(
            Stream.make(new TextEncoder().encode(answer.body)).pipe(Stream.concat(Stream.never)),
            { status: answer.status, contentType: "application/json" },
          )
        : HttpServerResponse.text(answer.body ?? "", { status: answer.status });
    }, Effect.orDie),
  );
  yield* HttpRouter.serve(
    Layer.merge(McpHttpServer.layerMcpTransport(McpHttpServer.layerMilestoneEvents), receiver).pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromEnv({
            env: { [McpWebhookTransport.ALLOWED_HOSTS_ENV]: "127.0.0.1" },
          }),
        ),
      ),
      Layer.provide(ServerSettings.layerTest({ workflowsEnabled: true })),
      Layer.provide(
        Layer.succeed(
          McpHttpServer.McpClientAuthenticator,
          McpHttpServer.McpClientAuthenticator.of({
            authenticate: (request) => {
              const token = parseBearerToken(request);
              return Effect.succeed(
                token === clientToken
                  ? clientScope
                  : token === hostToken
                    ? { ...hostScope, environmentId: localEnvironmentId }
                    : undefined,
              );
            },
          }),
        ),
      ),
      Layer.provide(
        Layer.succeed(
          McpSessionRegistry.McpSessionRegistry,
          McpSessionRegistry.McpSessionRegistry.of({
            issue: ({ threadId, providerInstanceId }) =>
              Effect.succeed({
                config: {
                  environmentId: localEnvironmentId,
                  threadId,
                  providerSessionId: "provider-session",
                  providerInstanceId,
                  endpoint: "http://127.0.0.1/mcp",
                  authorizationHeader: `Bearer ${threadToken}`,
                  browserToolsAvailable: false,
                },
              }),
            resolve: (presented) =>
              Effect.succeed(
                presented === threadToken
                  ? { ...threadScope, environmentId: localEnvironmentId }
                  : undefined,
              ),
            touch: () => Effect.void,
            revokeProviderSession: () => Effect.void,
            revokeThread: () => Effect.void,
            revokeAll: Effect.void,
          }),
        ),
      ),
    ),
    { disableListenLog: true, disableLogger: true },
  ).pipe(Layer.build);
  const http = yield* HttpClient.HttpClient;
  const post = (
    method: string,
    params: Record<string, unknown>,
    options: {
      readonly token?: string;
      readonly name?: string | null;
      readonly id?: number;
      readonly http?: HttpClient.HttpClient;
    } = {},
  ) => {
    const name = options.name === undefined ? params.name : options.name;
    return (options.http ?? http).post("/mcp", {
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${options.token ?? clientToken}`,
        "mcp-method": method,
        "mcp-protocol-version": "2026-07-28",
        ...(typeof name === "string" ? { "mcp-name": name } : {}),
      },
      body: HttpBody.text(
        JSON.stringify({
          jsonrpc: "2.0",
          id: options.id ?? 1,
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientCapabilities": {
                extensions: { "io.modelcontextprotocol/events": {} },
              },
              "io.modelcontextprotocol/clientInfo": { name: "bot", version: "1.0.0" },
            },
          },
        }),
        "application/json",
      ),
    });
  };
  const call = (...args: Parameters<typeof post>) =>
    post(...args).pipe(
      Effect.flatMap((response) => response.json),
      Effect.map((body) => body as JsonRpcResponse),
    );
  const poll = (args: Record<string, unknown>) =>
    call("events/poll", { name: "thread.run_settled", ...args }).pipe(
      Effect.map(({ result }) => ({
        cursor: result!.cursor as string,
        truncated: result!.truncated as boolean,
        hasMore: result!.hasMore as boolean,
        ids: (result!.events as ReadonlyArray<{ data: { id: string } }>).map(
          (event) => event.data.id,
        ),
      })),
    );
  const stream = (args: Record<string, unknown>, id = 7) =>
    post("events/stream", { name: "thread.run_settled", ...args }, { id }).pipe(
      Effect.flatMap((response) =>
        response.stream.pipe(
          Stream.decodeText,
          Stream.splitLines,
          Stream.filter((line) => line.startsWith("data: ")),
          Stream.map(
            (line) =>
              JSON.parse(line.slice("data: ".length)) as {
                readonly method: string;
                readonly params: Record<string, any>;
              },
          ),
          Stream.toQueue({ capacity: "unbounded" }),
        ),
      ),
    );
  // Shutting the server down waits for open requests, so a test that stops early answers them.
  yield* Effect.addFinalizer(() =>
    Effect.forEach(replies, (reply) => Deferred.succeed(reply, { status: 503 }), { discard: true }),
  );
  const hookUrl = `${HttpServer.formatAddress((yield* HttpServer.HttpServer).address)}/hook`;
  const answer = (delivery: Delivery, status: number, body?: string, open = false) =>
    Deferred.succeed(delivery.reply, body === undefined ? { status } : { status, body, open });
  const subscribeParams = (params: Record<string, unknown> = {}) => ({
    name: "thread.run_settled",
    delivery: { mode: "webhook", url: hookUrl, secret },
    cursor: null,
    ...params,
  });
  // Subscribes; a first subscription to the URL is verified, so this echoes the challenge.
  const subscribe = Effect.fnUntraced(function* (params: Record<string, unknown> = {}) {
    const pending = yield* Effect.forkChild(call("events/subscribe", subscribeParams(params)));
    const verification = yield* Queue.take(deliveries);
    expect(verification.body.type).toBe("verification");
    expect(yield* signedBy(secret, verification.headers, verification.raw)).toBe(true);
    yield* answer(verification, 200, JSON.stringify({ challenge: verification.body.challenge }));
    return { verification, response: yield* Fiber.join(pending) };
  });
  return {
    post,
    call,
    poll,
    stream,
    revoke: sessions.revoke(clientSession.sessionId).pipe(Effect.asVoid),
    deliveries,
    answer,
    subscribeParams,
    subscribe,
  };
});

const layerTestFor = (id: EnvironmentId) => {
  const layerEnvironment = Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
    getEnvironmentId: Effect.succeed(id),
  });
  const layerSessionStore = SessionStore.layer.pipe(
    Layer.provide(SqlitePersistence.layerMemory),
    Layer.provide(ServerSecretStore.layer),
    Layer.provide(layerEnvironment),
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-milestone-events-test-" })),
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return Layer.mergeAll(
    MilestoneHub.layer,
    layerEnvironment,
    layerSessionStore,
    NodeHttpServer.layerTest,
    NodeCrypto.layerMac,
    NodeCrypto.layerDigest,
  );
};

const layerTest = layerTestFor(environmentId);

it.effect("polls from now, then pages forward and says when a cursor fell behind", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const { poll } = yield* serve;
    yield* hub.publish(settled("before"));

    // A null cursor starts from now: nothing earlier is replayed.
    const bootstrap = yield* poll({ cursor: null });
    expect(bootstrap).toMatchObject({ ids: [], truncated: false, hasMore: false });

    yield* hub.publish(settled("a"));
    yield* hub.publish(settled("b", { project: "project:b" }));
    yield* hub.publish(settled("c"));
    const first = yield* poll({
      cursor: bootstrap.cursor,
      arguments: { projectIds: ["project:a"] },
      maxEvents: 1,
    });
    expect(first).toMatchObject({ ids: ["a"], hasMore: true, truncated: false });
    const rest = yield* poll({ cursor: first.cursor, arguments: { projectIds: ["project:a"] } });
    expect(rest).toMatchObject({ ids: ["c"], hasMore: false });
    expect(yield* poll({ cursor: rest.cursor })).toMatchObject({ ids: [] });

    // A cursor from before a restart replays what is kept, and says some may be missing.
    expect(yield* poll({ cursor: "previous-boot.3" })).toMatchObject({
      ids: ["before", "a", "b", "c"],
      truncated: true,
    });
    yield* TestClock.adjust("10 minutes");
    yield* hub.publish(settled("fresh", { at: "1970-01-01T00:10:00.000Z" }));
    expect(yield* poll({ cursor: bootstrap.cursor, maxAgeMs: 60_000 })).toMatchObject({
      ids: ["fresh"],
      truncated: true,
    });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("rejects a mismatched Mcp-Name, an unknown event and a bad webhook callback", () =>
  Effect.gen(function* () {
    const { post, call, deliveries, answer, subscribeParams } = yield* serve;
    const params = { name: "thread.run_settled", cursor: null };
    const missing = yield* post("events/poll", params, { name: null });
    expect(missing.status).toBe(400);
    expect(((yield* missing.json) as JsonRpcResponse).error?.code).toBe(-32020);
    const mismatched = yield* post("events/poll", params, { name: "thread.needs_input" });
    expect(mismatched.status).toBe(400);
    // TODO(#41158): drop with the bridge for clients predating SEP-3415. Subscribing needs no Mcp-Name,
    // but one that is sent must match.
    const wrongName = yield* post("events/subscribe", subscribeParams(), {
      name: "thread.needs_input",
    });
    expect(((yield* wrongName.json) as JsonRpcResponse).error?.code).toBe(-32020);
    // Arguments are checked before the endpoint hears anything.
    const badArguments = yield* call(
      "events/subscribe",
      subscribeParams({ arguments: { projectIds: "project:a" } }),
    ).pipe(Effect.forkChild);
    expect(
      yield* Effect.raceFirst(
        Effect.map(Fiber.join(badArguments), (response) => ({ answered: response.error })),
        Effect.map(Queue.take(deliveries), (delivery) => ({ posted: delivery.body })),
      ),
    ).toMatchObject({ answered: { code: -32602 } });
    const unnamed = yield* post("events/subscribe", subscribeParams(), { name: null }).pipe(
      Effect.flatMap((response) => response.json),
      Effect.forkChild,
    );
    const verification = yield* Queue.take(deliveries);
    yield* answer(verification, 200, JSON.stringify({ challenge: verification.body.challenge }));
    expect(((yield* Fiber.join(unnamed)) as JsonRpcResponse).result?.id).toMatch(/^sub_/);

    expect((yield* call("events/poll", { name: "nope", cursor: null })).error).toMatchObject({
      code: -32023,
      data: { kind: "event" },
    });

    const subscribe = (delivery: Record<string, unknown>, token = clientToken) =>
      call("events/subscribe", { name: "thread.run_settled", delivery }, { token }).pipe(
        Effect.map((response) => response.error),
      );
    const valid = { mode: "webhook", url: "https://example.com/hook", secret };
    // Webhooks need an outside client's sign-in; threads cannot see events at all.
    expect(yield* subscribe(valid, hostToken)).toMatchObject({ code: -32024 });
    expect(yield* subscribe(valid, threadToken)).toMatchObject({ code: -32023 });
    expect(yield* subscribe({ ...valid, secret: "whsec_c2hvcnQ=" })).toMatchObject({
      code: -32602,
    });
    expect(yield* subscribe({ ...valid, secret: { toString: 1 } })).toMatchObject({
      code: -32602,
    });
    // Plain http and private addresses are refused unless allowlisted.
    expect(yield* subscribe({ ...valid, url: "http://example.com/hook" })).toMatchObject({
      code: -32602,
    });
    expect(yield* subscribe({ ...valid, url: "https://10.0.0.1/hook" })).toMatchObject({
      code: -32602,
    });
    expect(
      (yield* call("events/unsubscribe", { name: "thread.run_settled", delivery: valid })).error,
    ).toMatchObject({ code: -32023, data: { kind: "subscription" } });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("streams live milestones after active, replays from a cursor and sends heartbeats", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const { stream } = yield* serve;
    yield* hub.publish(settled("a"));

    const live = yield* stream({ cursor: null, heartbeatMs: 5_000 }, 7);
    const active = yield* Queue.take(live);
    expect(active).toMatchObject({
      method: "notifications/events/active",
      params: { truncated: false, heartbeatMs: 5_000 },
    });
    expect(active.params._meta["io.modelcontextprotocol/subscriptionId"]).toBe(7);

    yield* hub.publish(settled("b", { project: "project:b" }));
    const event = yield* Queue.take(live);
    expect(event).toMatchObject({
      method: "notifications/events/event",
      params: {
        eventId: expect.stringMatching(/^evt_[\w-]{22}$/),
        name: "thread.run_settled",
        timestamp: "1970-01-01T00:00:00.000Z",
        data: {
          id: "b",
          environmentId,
          threadId: "thread:b",
          runId: "run:b",
          outcome: "completed",
          projectId: "project:b",
        },
        _meta: { "io.modelcontextprotocol/subscriptionId": 7 },
      },
    });

    // The heartbeat is due 5 seconds after the last message, however late the loop reads the clock.
    yield* TestClock.adjust("5 seconds");
    expect(yield* Queue.take(live)).toMatchObject({
      method: "notifications/events/heartbeat",
      params: { cursor: event.params.cursor },
    });

    const replay = yield* stream({ cursor: "previous-boot.1" }, 8);
    expect(yield* Queue.takeN(replay, 3)).toMatchObject([
      { method: "notifications/events/active", params: { truncated: true } },
      { method: "notifications/events/event", params: { data: { id: "a" } } },
      { method: "notifications/events/event", params: { data: { id: "b" } } },
    ]);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("ends an open stream when the client's session is revoked", () =>
  Effect.gen(function* () {
    const { stream, revoke } = yield* serve;
    const live = yield* stream({ cursor: null });
    expect(yield* Queue.take(live)).toMatchObject({ method: "notifications/events/active" });

    yield* revoke;
    // It says why, then closes.
    expect(yield* Queue.take(live)).toMatchObject({
      method: "notifications/events/terminated",
      params: { error: { code: -32024 } },
    });
    while ((yield* Effect.exit(Queue.take(live)))._tag === "Success") {
      // The request's own response follows the notice.
    }
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("verifies a webhook endpoint and refuses one that does not echo the challenge", () =>
  Effect.gen(function* () {
    const { call, deliveries, answer, subscribe, subscribeParams } = yield* serve;
    const at = (url: string) =>
      call(
        "events/subscribe",
        subscribeParams({ delivery: { mode: "webhook", url, secret } }),
      ).pipe(Effect.forkChild);
    const wrongUrl = `${subscribeParams().delivery.url}?wrong`;
    const failing = yield* at(wrongUrl);
    const wrong = yield* Queue.take(deliveries);
    yield* answer(wrong, 200, JSON.stringify({ challenge: "not-it" }));
    expect((yield* Fiber.join(failing)).error).toMatchObject({
      code: -32027,
      data: { reason: "challenge_failed" },
    });
    // A failure is remembered, so subscribing again answers without another POST.
    const again = yield* at(wrongUrl);
    const repeated = yield* Effect.raceFirst(
      Effect.map(Fiber.join(again), (response) => ({ cached: response.error })),
      Effect.map(Queue.take(deliveries), (delivery) => ({ posted: delivery.body })),
    );
    expect(repeated).toMatchObject({
      cached: { code: -32027, data: { reason: "challenge_failed" } },
    });

    // At most 8 KiB of the answer is read: exactly that passes, and one byte more fails at
    // once, even from an endpoint that never ends its answer.
    const echoOfLength = (challenge: string, length: number) => {
      const bare = JSON.stringify({ challenge, padding: "" });
      return JSON.stringify({ challenge, padding: "x".repeat(length - bare.length) });
    };
    const exact = yield* at(`${subscribeParams().delivery.url}?exact`);
    const fits = yield* Queue.take(deliveries);
    yield* answer(fits, 200, echoOfLength(fits.body.challenge, 8_192));
    expect((yield* Fiber.join(exact)).error).toBeUndefined();
    const long = yield* at(`${subscribeParams().delivery.url}?long`);
    const padded = yield* Queue.take(deliveries);
    yield* answer(padded, 200, echoOfLength(padded.body.challenge, 8_193), true);
    expect((yield* Fiber.join(long)).error).toMatchObject({
      code: -32027,
      data: { reason: "challenge_failed" },
    });

    const { verification, response } = yield* subscribe();
    expect(verification.headers["webhook-id"]).toMatch(/^msg_verification_[\w-]+$/);
    expect(verification.headers["x-mcp-subscription-id"]).toBe(response.result!.id);
    expect(response.result).toMatchObject({
      id: expect.stringMatching(/^sub_[0-9a-f]{32}$/),
      truncated: false,
    });
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("delivers one signed event at a time and advances the cursor once each resolves", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const { call, deliveries, answer, subscribe, subscribeParams } = yield* serve;
    const { response } = yield* subscribe({ ttlMs: 600_000 });
    const subscribed = response.result!;
    const refresh = (params: Record<string, unknown> = {}) =>
      call("events/subscribe", subscribeParams({ ttlMs: 600_000, ...params })).pipe(
        Effect.map((refreshed) => refreshed.result!),
      );

    yield* hub.publish(settled("a"));
    yield* hub.publish(settled("b"));
    const first = yield* Queue.take(deliveries);
    expect(first.body).toMatchObject({
      name: "thread.run_settled",
      timestamp: "1970-01-01T00:00:00.000Z",
      data: { id: "a", environmentId, threadId: "thread:a", runId: "run:a", outcome: "completed" },
    });
    // TODO(#41158): drop with the bridge for clients predating SEP-3415. An event's webhook-id is its eventId.
    expect(first.body.eventId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(first.headers["webhook-id"]).toBe(first.body.eventId);
    expect(first.headers["x-mcp-subscription-id"]).toBe(subscribed.id);
    expect(yield* signedBy(secret, first.headers, first.raw)).toBe(true);
    yield* answer(first, 500);
    // Unresolved, so the refresh still reports where the subscription started.
    expect(yield* refresh()).toMatchObject({
      id: subscribed.id,
      cursor: subscribed.cursor,
      deliveryStatus: { active: true, lastError: "http_5xx" },
    });

    // "b" waits for "a": the next POST is its retry, which keeps its webhook-id with a fresh
    // timestamp and signature.
    yield* TestClock.adjust("30 seconds");
    const retry = yield* Queue.take(deliveries);
    expect(retry.body.data.id).toBe("a");
    expect(retry.headers["webhook-id"]).toBe(first.headers["webhook-id"]);
    expect(retry.headers["webhook-timestamp"]).not.toBe(first.headers["webhook-timestamp"]);
    expect(yield* signedBy(secret, retry.headers, retry.raw)).toBe(true);
    yield* answer(retry, 200);

    // Only after "a" resolved does "b" go out; a 410 gives it up without a retry.
    const second = yield* Queue.take(deliveries);
    expect(second.body.data.id).toBe("b");
    expect(yield* refresh()).toMatchObject({
      cursor: first.body.cursor,
      deliveryStatus: { lastError: null, lastDeliveryAt: expect.any(String) },
    });
    yield* answer(second, 410);
    // A new secret signs alongside the old one for a grace period.
    const rotated = "whsec_" + Buffer.alloc(32, 7).toString("base64");
    yield* refresh({
      delivery: { mode: "webhook", url: subscribeParams().delivery.url, secret: rotated },
    });
    yield* hub.publish(settled("c"));
    const third = yield* Queue.take(deliveries);
    expect(third.body.data.id).toBe("c");
    expect(yield* signedBy(secret, third.headers, third.raw)).toBe(true);
    expect(yield* signedBy(rotated, third.headers, third.raw)).toBe(true);
    expect(
      (yield* refresh({
        delivery: { mode: "webhook", url: subscribeParams().delivery.url, secret: rotated },
      })).cursor,
    ).toBe(second.body.cursor);
    yield* answer(third, 200);

    // Recreating the subscription (as opposed to refreshing a live lease) replays from its cursor.
    const rotatedDelivery = { ...subscribeParams().delivery, secret: rotated };
    const removed = yield* call("events/unsubscribe", {
      name: "thread.run_settled",
      delivery: rotatedDelivery,
    });
    expect(removed.error).toBeUndefined();
    const reconnected = yield* refresh({ delivery: rotatedDelivery, cursor: second.body.cursor });
    expect(reconnected.id).toBe(subscribed.id);
    const replayed = yield* Queue.take(deliveries);
    expect(replayed.body).toEqual(third.body);
    expect(replayed.headers["webhook-id"]).toBe(third.headers["webhook-id"]);
    yield* answer(replayed, 200);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect("delivers an approval notice before settlement, without the request contents", () =>
  Effect.gen(function* () {
    const hub = yield* MilestoneHub.MilestoneHub;
    const { call, deliveries, answer, subscribe, subscribeParams } = yield* serve;
    const threadId = ThreadId.make("thread:approval");
    const requestId = RuntimeRequestId.make("request:approval");
    const occurredAt = "1970-01-01T00:00:00.000Z";
    const args = { arguments: { threadIds: [threadId] } };
    const requested = yield* subscribe({ ...args, name: "thread.needs_input" });
    const settled = yield* call(
      "events/subscribe",
      subscribeParams({ ...args, name: "thread.input_resolved" }),
    );
    expect(requested.response.result?.id).not.toBe(settled.result?.id);
    expect(settled.result?.id).toMatch(/^sub_/);
    const envelope = {
      requestId,
      threadId,
      occurredAt,
      projectId: ProjectId.make("project:approval"),
      parentThreadId: null,
      actor: { type: "agent" },
      isSubagentChild: false,
      kind: "approval",
    } as const;
    const pending = {
      ...envelope,
      id: MilestoneId.make(`thread.needs_input:${requestId}`),
      type: "thread.needs_input",
    } as const;
    yield* hub.publish(pending);
    const notice = yield* Queue.take(deliveries);
    expect(notice.headers["x-mcp-subscription-id"]).toBe(requested.response.result!.id);
    expect(notice.body.data).toEqual({ ...pending, environmentId });
    expect(notice.body.timestamp).toBe(occurredAt);
    yield* answer(notice, 200);

    const resolved = {
      ...envelope,
      actor: { type: "user" },
      id: MilestoneId.make(`thread.input_resolved:${requestId}`),
      type: "thread.input_resolved",
      resolution: "resolved",
      approvalOutcome: "rejected",
    } as const;
    const withPrivateField = { ...resolved, feedback: "synthetic private feedback" };
    yield* hub.publish(withPrivateField);
    const result = yield* Queue.take(deliveries);
    expect(result.headers["x-mcp-subscription-id"]).toBe(settled.result!.id);
    expect(result.body.data).toEqual({ ...resolved, environmentId });
    expect(result.body.timestamp).toBe(occurredAt);
    yield* answer(result, 200);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);

it.effect(
  "rejects a wrong event endpoint before verification and delivers only on the selected host",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const peerId = EnvironmentId.make("environment-milestone-events-peer");
        const hereContext = yield* Layer.build(layerTest);
        const peerContext = yield* Layer.build(layerTestFor(peerId));
        const here = yield* serve.pipe(Effect.provideContext(hereContext));
        const peer = yield* serve.pipe(Effect.provideContext(peerContext));
        const hereHub = Context.get(hereContext, MilestoneHub.MilestoneHub);
        const peerHub = Context.get(peerContext, MilestoneHub.MilestoneHub);
        const threadId = ThreadId.make("thread:exact");
        const projectId = ProjectId.make("project:exact");
        const filter = { threadIds: [threadId], projectIds: [projectId] };
        const targeted = { arguments: { ...filter, environmentId: peerId } };

        const wrongHost = yield* here
          .call("events/subscribe", here.subscribeParams(targeted))
          .pipe(Effect.forkChild);
        expect(
          yield* Effect.raceFirst(
            Effect.map(Fiber.join(wrongHost), (response) => ({ answered: response.error })),
            Effect.map(Queue.take(here.deliveries), (delivery) => ({ posted: delivery.body.type })),
          ),
        ).toMatchObject({ answered: { code: -32602 } });
        expect(
          (yield* here.call("events/poll", { name: "thread.run_settled", ...targeted })).error,
        ).toMatchObject({ code: -32602 });
        const listed = yield* peer.call("events/list", {});
        for (const name of ["thread.run_settled", "workflow.run_started"]) {
          expect(listed.result?.events).toContainEqual(
            expect.objectContaining({
              name,
              inputSchema: expect.objectContaining({
                properties: expect.objectContaining({ environmentId: expect.any(Object) }),
              }),
            }),
          );
        }
        const unsigned = yield* peer.post("events/subscribe", peer.subscribeParams(targeted), {
          token: "not-signed-in",
        });
        expect(unsigned.status).toBe(401);

        const defaultFilter = { arguments: filter };
        const legacy = (yield* here.subscribe(defaultFilter)).response.result!;
        const pending = yield* peer.subscribe({ ...targeted, name: "thread.needs_input" });
        const cancelled = yield* peer.call(
          "events/subscribe",
          peer.subscribeParams({ ...targeted, name: "thread.input_resolved" }),
        );
        const interrupted = yield* peer.call("events/subscribe", peer.subscribeParams(targeted));
        const requestId = RuntimeRequestId.make("request:exact");
        const approval = {
          id: MilestoneId.make("pending:exact"),
          type: "thread.needs_input",
          occurredAt: "1970-01-01T00:00:00.000Z",
          projectId,
          threadId,
          parentThreadId: null,
          actor: { type: "agent" },
          isSubagentChild: false,
          requestId,
          kind: "approval",
        } as const;
        const cancelledApproval = {
          ...approval,
          id: MilestoneId.make("cancelled:exact"),
          type: "thread.input_resolved",
          resolution: "cancelled",
        } as const;
        const run = {
          ...settled("interrupted:exact"),
          type: "thread.run_settled",
          runId: RunId.make("run:exact"),
          projectId,
          threadId,
          outcome: "interrupted",
        } as const;
        yield* peerHub.publish({
          ...approval,
          id: MilestoneId.make("pending:other"),
          threadId: ThreadId.make("thread:other"),
        });
        for (const [event, subscription] of [
          [approval, pending.response.result],
          [cancelledApproval, cancelled.result],
          [run, interrupted.result],
        ] as const) {
          expect(subscription?.id).toMatch(/^sub_/);
          yield* peerHub.publish(event);
          const delivery = yield* Queue.take(peer.deliveries);
          expect(delivery.headers["x-mcp-subscription-id"]).toBe(subscription!.id);
          expect(delivery.body.data).toEqual({ ...event, environmentId: peerId });
          yield* peer.answer(delivery, 200);
        }
        expect(yield* here.poll({ ...defaultFilter, cursor: legacy.cursor })).toMatchObject({
          ids: [],
        });
        yield* peer.revoke;
        for (let index = 0; index < 3; index++) {
          const terminated = yield* Queue.take(peer.deliveries);
          expect(terminated.body).toMatchObject({ type: "terminated", error: { code: -32024 } });
          yield* peer.answer(terminated, 200);
        }
        yield* hereHub.publish(run);
        const localDelivery = yield* Queue.take(here.deliveries);
        expect(localDelivery.headers["x-mcp-subscription-id"]).toBe(legacy.id);
        expect(localDelivery.body.data).toEqual({ ...run, environmentId });
        yield* here.answer(localDelivery, 200);
      }),
    ).pipe(Effect.provide(NodeCrypto.layerMac)),
);

it.effect(
  "relays the three thread milestones to a local webhook through a read-only peer link",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const threadId = ThreadId.make("thread:remote-events");
        const projectId = ProjectId.make("project:remote-events");
        const requestId = RuntimeRequestId.make("request:remote-events");
        const descriptor = descriptorOf("environment-linked-milestones", "Peer");
        const peerId = descriptor.environmentId;
        const capabilities = { ...descriptor.capabilities, linkMilestonePoll: true };
        const capablePeer = { ...descriptor, capabilities };
        const linksContext = yield* Layer.build(
          layerLinkingEnvironment(descriptorOf(environmentId, "Here")),
        );
        const peerContext = yield* Layer.build(
          Layer.mergeAll(
            NodeHttpServer.layerTest,
            MilestoneHub.layer,
            ProjectionStore.layer.pipe(
              Layer.provide(Layer.merge(SqlitePersistence.layerMemory, NodeCrypto.layerDigest)),
              Layer.provide(NodeServices.layer),
            ),
          ),
        );
        const hub = Context.get(peerContext, MilestoneHub.MilestoneHub);
        const projections = Context.get(peerContext, ProjectionStore.ProjectionStoreV2);
        const thread = makeThread(threadId, yield* DateTime.now, { projectId });
        yield* projections.apply(threadCreatedEvent("linked-milestones-thread", thread));
        const peer = yield* servePeer(
          capablePeer,
          McpHttpServer.layerMilestoneEvents.pipe(
            Layer.provide(
              Layer.mergeAll(
                Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
                  getEnvironmentId: Effect.succeed(peerId),
                }),
                Layer.succeed(ProjectionStore.ProjectionStoreV2, projections),
                NodeCrypto.layerMac,
                NodeCrypto.layerDigest,
              ),
            ),
            Layer.provide(Layer.succeedContext(linksContext)),
          ),
        ).pipe(Effect.provideContext(peerContext));
        const links = Context.get(linksContext, PeerLinks.PeerLinks);
        yield* linkTo(links, peer, "read-only");
        const hereContext = yield* Layer.build(layerTest);
        const here = yield* serve.pipe(
          Effect.provideContext(Context.merge(linksContext, hereContext)),
        );
        const args = { environmentId: peerId, threadIds: [threadId], projectIds: [projectId] };
        const run = {
          ...settled("remote-run"),
          type: "thread.run_settled",
          runId: RunId.make("run:remote-events"),
          threadId,
          projectId,
          outcome: "interrupted",
        } as const;
        const needsInput = {
          id: MilestoneId.make("remote-approval"),
          type: "thread.needs_input",
          occurredAt: run.occurredAt,
          projectId,
          threadId,
          parentThreadId: null,
          actor: { type: "agent" },
          requestId,
          kind: "approval",
          isSubagentChild: false,
        } as const;
        const inputResolved = {
          ...needsInput,
          id: MilestoneId.make("remote-cancelled"),
          type: "thread.input_resolved",
          resolution: "cancelled",
        } as const;
        const poll = (args: Record<string, unknown>, cursor: string | null = null) =>
          here.call("events/poll", { name: run.type, arguments: args, cursor });
        const start = yield* poll(args);
        expect(start.error).toBeUndefined();
        expect(start.result).toMatchObject({ events: [], cursor: expect.any(String) });
        const localFilter = { threadIds: [threadId] };
        const localCursor = (yield* poll(localFilter)).result!.cursor as string;
        yield* Ref.set(peer.descriptor, descriptor);
        expect((yield* poll(args)).error?.code).toBe(-32602);
        yield* Ref.set(peer.descriptor, capablePeer);
        expect((yield* poll({ environmentId: peerId, projectIds: [projectId] })).error?.code).toBe(
          -32602,
        );
        expect((yield* poll({ ...args, environmentId: "unknown-environment" })).error?.code).toBe(
          -32024,
        );
        expect((yield* poll({ ...args, threadIds: ["unknown-thread"] })).error?.code).toBe(-32024);
        expect((yield* poll({ ...args, projectIds: ["other-project"] })).error?.code).toBe(-32024);
        expect(
          (yield* poll(args, `peer:${JSON.stringify([environmentId, "0.0"])}`)).error?.code,
        ).toBe(-32602);
        const cursor = start.result!.cursor as string;
        expect((yield* poll({ threadIds: [threadId] }, cursor)).error?.code).toBe(-32602);
        const linkCaller = {
          token: (yield* links.resolve(peerId)).token,
          http: Context.get(peerContext, HttpClient.HttpClient),
        };
        for (const arguments_ of [{ ...args, environmentId }, { threadIds: [threadId] }]) {
          const denied = yield* here.call(
            "events/poll",
            { name: run.type, arguments: arguments_ },
            linkCaller,
          );
          expect(denied.error?.code).toBe(-32024);
        }

        yield* hub.publish({
          ...needsInput,
          id: MilestoneId.make("unrelated-approval"),
          threadId: ThreadId.make("thread:unrelated"),
        });
        // Start each exact filter from the same peer cursor. The interrupted run arrives live.
        for (const [index, event] of [needsInput, inputResolved, run].entries()) {
          const live = event.type === run.type;
          const publish = hub.publish({
            ...event,
            actor: { ...event.actor, label: "private label" },
          });
          if (!live) yield* publish;
          const params = { name: event.type, arguments: args, cursor };
          const subscribed =
            index === 0
              ? (yield* here.subscribe(params)).response
              : yield* here.call("events/subscribe", here.subscribeParams(params));
          expect(subscribed.result?.id).toMatch(/^sub_/);
          if (live) {
            yield* publish;
            yield* TestClock.adjust("3 seconds");
          }
          const delivery = yield* Queue.take(here.deliveries);
          expect(delivery.headers["x-mcp-subscription-id"]).toBe(subscribed.result!.id);
          expect(delivery.body.data).toEqual({ ...event, environmentId: peerId });
          yield* here.answer(delivery, 200);
        }
        expect((yield* poll(localFilter, localCursor)).result?.events).toEqual([]);

        const [session] = yield* peer.linkedSessions;
        expect(session).toBeDefined();
        yield* peer.auth.revokeSession(session!.sessionId);
        expect((yield* poll(args, cursor)).error?.code).toBe(-32024);
        yield* TestClock.adjust("3 seconds");
        const ended = yield* Queue.take(here.deliveries);
        expect(ended.body).toMatchObject({ type: "terminated", error: { code: -32024 } });
        yield* here.answer(ended, 200);
      }),
    ).pipe(Effect.provide(NodeCrypto.layerMac)),
);

it.effect("ends a webhook subscription with terminated when the client's session is revoked", () =>
  Effect.gen(function* () {
    const { deliveries, answer, subscribe, revoke } = yield* serve;
    yield* subscribe();
    yield* revoke;
    const terminated = yield* Queue.take(deliveries);
    expect(terminated.headers["webhook-id"]).toMatch(/^msg_terminated_/);
    expect(terminated.body).toMatchObject({ type: "terminated", error: { code: -32024 } });
    yield* answer(terminated, 200);
  }).pipe(Effect.scoped, Effect.provide(layerTest)),
);
