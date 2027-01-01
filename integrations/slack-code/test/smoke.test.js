import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { openState } from "../src/index.js";
import { SMOKE_PROMPT, SMOKE_REPLY } from "../src/smoke-slack.js";
import { runSmoke } from "../src/smoke.js";

const seconds = 1_760_000_000;
const timestamp = `${seconds}.123456`;
const config = {
  purpose: "synthetic-private-slack-code-smoke",
  workspaceId: "Tsmoke",
  appId: "Asmoke",
  botUserId: "Ubot",
  operatorId: "Uowner",
  verifiedWorkspaceOwner: "Uowner",
  originChannelId: "Gorigin",
  target: {
    connectorId: "connector",
    homeEnvironmentId: "home",
    environmentId: "home",
    projectId: "test-project",
    modelSelection: { instanceId: "loopback-test", model: "fixture" },
  },
};
const appToken = "xapp-fixture-not-real";
const botToken = "xoxb-fixture-not-real";
const title = "<@Ubot> start smoke";
const fields = { providerInstanceId: "loopback-test", model: "fixture" };
const makeEnvelope = (event, outer) => ({
  type: "event_callback",
  team_id: "Tsmoke",
  api_app_id: "Asmoke",
  event_id: "EnvelopeEvent",
  event_time: seconds,
  event,
  ...outer,
});
const mention = {
  type: "app_mention",
  user: "Uowner",
  channel: "Gorigin",
  ts: timestamp,
  text: title,
};
const stop = {
  type: "agent_session_stopped",
  user: "Uowner",
  channel: "Gcode",
  event_ts: timestamp,
  streaming_message_ts: [],
};

function fixture(t, controls = {}) {
  const directory = NodeFS.mkdtempSync(NodePath.join(process.cwd(), ".smoke-test-"));
  t.after(() => NodeFS.rmSync(directory, { recursive: true, force: true }));
  const wire = [],
    rpc = [],
    ack = [];
  let received,
    ws,
    sent = false,
    closed = false,
    ready = 0;
  class MockSocket extends EventTarget {
    constructor(url) {
      super();
      NodeAssert.equal(url, "wss://wss-primary.slack.com/link/?ticket=fixture");
      ws = this;
      queueMicrotask(() => {
        this.emit({ type: "hello" });
        if (controls.frames) controls.frames(this);
        else this.event(makeEnvelope(mention));
      });
    }
    emit(frame) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
    }
    event(payload, type = "events_api") {
      const envelope_id = `envelope-${++received}`;
      this.emit({ type, envelope_id, payload });
      NodeAssert.equal(ack.at(-1), envelope_id);
    }
    send(data) {
      ack.push(JSON.parse(data).envelope_id);
    }
    close() {
      closed = true;
      this.dispatchEvent(new Event("close"));
    }
  }
  received = 0;
  const connector = {
    async identity(target, { signal }) {
      NodeAssert.ok(!signal.aborted);
      NodeAssert.deepEqual(target.modelSelection, config.target.modelSelection);
      return {
        connectorId: "connector",
        homeEnvironmentId: "home",
        environmentId: "home",
        runtimeModeCeiling: "approval-required",
        sessionBinding: "test-session",
        smokePolicy: {
          projectId: "test-project",
          ...config.target.modelSelection,
          isolated: true,
          nonBillable: true,
          toolFree: true,
          ...controls.smokePolicy,
        },
      };
    },
    async request({ binding, method, params, headers, signal }) {
      NodeAssert.equal(binding.sessionBinding, "test-session");
      NodeAssert.equal(headers["mcp-method"], method);
      NodeAssert.ok(!signal.aborted);
      rpc.push({ method, params });
      const ok = (structuredContent) => ({ result: { structuredContent } });
      const args = params.arguments;
      if (method === "events/poll") {
        NodeAssert.deepEqual(args, {
          environmentId: "home",
          projectIds: ["test-project"],
          threadIds: ["thread"],
        });
        return { result: { cursor: "cursor", truncated: false, hasMore: false, events: [] } };
      }
      if (params.name === "t3_thread_launch") {
        NodeAssert.equal(args.projectId, "test-project");
        NodeAssert.equal(args.runtimeMode, "approval-required");
        NodeAssert.deepEqual(args.modelSelection, config.target.modelSelection);
        NodeAssert.equal(args.message, undefined);
        return ok({ projectId: "test-project", threadId: "thread", runId: null, status: null });
      }
      NodeAssert.equal(args.threadId, "thread");
      if (params.name === "t3_thread_send") {
        NodeAssert.equal(args.message, SMOKE_PROMPT);
        sent = true;
        return ok({ threadId: "thread", runId: "run", delivery: "started" });
      }
      NodeAssert.equal(params.name, "t3_thread_read");
      if (!sent && controls.stopBeforeSend) {
        ws.event(makeEnvelope(stop, { event_id: "StopBeforeSend" }));
      }
      if (sent && controls.stopAfterSend) {
        ws.event(makeEnvelope(stop, { event_id: "StopAfterSend" }));
      }
      if (sent && controls.widenAudience) controls.codeMembers = ["Ubot", "Uunexpected"];
      const status = controls.runStatus ?? "completed";
      return ok({
        thread: {
          threadId: "thread",
          projectId: "test-project",
          parentThreadId: null,
          archived: false,
          runtimeMode: "approval-required",
          runCount: sent ? 1 : 0,
          pendingRequestCount: 0,
          latestRunId: sent ? "run" : null,
          activeRunId: sent && status === "waiting" ? "run" : null,
          ...fields,
        },
        recentRuns: sent
          ? [
              {
                runId: "run",
                status,
                requestedAt: new Date(seconds * 1000).toISOString(),
                ...fields,
              },
            ]
          : [],
        items: sent
          ? [
              {
                status: "completed",
                type: "assistant_message",
                createdBy: "agent",
                visibility: "local",
                sourceThreadId: "thread",
                runId: "run",
                textTruncated: false,
                text: controls.assistantText ?? SMOKE_REPLY,
              },
            ]
          : [],
      });
    },
  };

  async function fetch(raw, init) {
    const url = new URL(raw);
    NodeAssert.equal(url.origin, "https://slack.com");
    NodeAssert.equal(init.redirect, "error");
    NodeAssert.ok(!init.signal.aborted);
    const method = url.pathname.split("/").at(-1);
    const contentType = init.headers["content-type"];
    const body =
      init.method === "GET"
        ? Object.fromEntries(url.searchParams)
        : contentType === "application/json"
          ? JSON.parse(init.body)
          : Object.fromEntries(new URLSearchParams(init.body));
    wire.push({ method, body });
    NodeAssert.equal(
      init.headers.authorization,
      `Bearer ${method === "apps.connections.open" ? appToken : botToken}`,
    );
    const ok = (value) => Response.json({ ok: true, ...value });
    if (method === "auth.test") return ok({ team_id: "Tsmoke", user_id: "Ubot", bot_id: "Bbot" });
    if (method === "apps.connections.open")
      return ok({ url: controls.socketUrl ?? "wss://wss-primary.slack.com/link/?ticket=fixture" });
    NodeAssert.ok(ack.length > 0, "ack must precede Slack authorization and writes");
    if (method === "conversations.info") {
      NodeAssert.equal(init.method, "GET");
      NodeAssert.ok(["Gorigin", "Gcode"].includes(body.channel));
      return ok({
        channel: {
          id: body.channel,
          is_archived: false,
          is_private: true,
          is_ext_shared: false,
          ...(body.channel === "Gcode"
            ? {
                properties: { record_channel: { record_type: "agent_channel" } },
                ...controls.codeInfo,
              }
            : controls.originInfo),
        },
      });
    }
    if (method === "conversations.members") {
      NodeAssert.equal(init.method, "GET");
      if (!body.cursor)
        return ok({ members: ["Uowner"], response_metadata: { next_cursor: "page2" } });
      NodeAssert.equal(body.cursor, "page2");
      return ok({
        members: (body.channel === "Gorigin" ? controls.originMembers : controls.codeMembers) ?? [
          "Ubot",
        ],
      });
    }
    if (method === "conversations.history") {
      NodeAssert.deepEqual(body, {
        channel: "Gorigin",
        latest: timestamp,
        inclusive: "true",
        limit: "1",
      });
      return ok({
        messages: [
          { type: "message", ts: timestamp, user: "Uowner", text: title, ...controls.history },
        ],
      });
    }
    if (method === "agents.conversations.create") {
      NodeAssert.equal(body.origin_channel_id, "Gorigin");
      NodeAssert.equal(body.origin_message_ts, timestamp);
      NodeAssert.equal(body.is_private, undefined);
      return ok({ channel: { id: "Gcode" } });
    }
    if (method === "chat.postMessage") {
      NodeAssert.equal(body.channel, "Gcode");
      NodeAssert.equal(body.unfurl_links, false);
      NodeAssert.match(body.text, /\[y3-smoke-[a-f0-9]{64}-\d+\]$/);
      NodeAssert.ok(!body.text.includes(SMOKE_REPLY));
      if (controls.loseNotice) throw new Error("transient raw upstream details");
      return ok({ channel: "Gcode", ts: `${seconds}.456789`, message: { text: body.text } });
    }
    NodeAssert.equal(method, "agents.sessions.setStatus");
    NodeAssert.deepEqual(body, { channel_id: "Gcode", status: "closed" });
    return ok({});
  }
  return {
    directory,
    wire,
    rpc,
    ack,
    closed: () => closed,
    ready: () => ready,
    run: () =>
      runSmoke({
        config,
        connector,
        appToken,
        botToken,
        stateDirectory: directory,
        fetch,
        WebSocket: MockSocket,
        now: () => seconds * 1000,
        onReady: () => {
          ready++;
        },
        timeoutMs: 4000,
        pollMs: 0,
      }),
  };
}

const mutations = (wire) =>
  wire
    .map(({ method }) => method)
    .filter((method) => method.startsWith("agents.") || method === "chat.postMessage");

NodeTest.test(
  "real-shaped Socket Mode ACKs, scopes and admits only one synthetic request and closes after exact marker",
  async (t) => {
    const f = fixture(t, {
      frames(ws) {
        ws.event(makeEnvelope(mention), "slash_commands");
        for (const outer of [
          { team_id: "Twrong" },
          { api_app_id: "Awrong" },
          { event_time: seconds - 1 },
        ]) {
          ws.event(makeEnvelope(mention, outer));
        }
        for (const patch of [
          { channel: "Gwrong" },
          { user: "Uwrong" },
          { text: `${title} arbitrary text` },
          { thread_ts: timestamp },
          { type: "message" },
        ])
          ws.event(makeEnvelope({ ...mention, ...patch }));
        ws.event(makeEnvelope(mention));
        ws.event(makeEnvelope(mention));
        ws.event(makeEnvelope(mention, { event_id: "AnotherClick" }));
      },
    });
    NodeAssert.equal((await f.run()).phase, "completed");
    NodeAssert.equal(f.ack.length, 12);
    NodeAssert.equal(f.ready(), 1);
    NodeAssert.ok(f.closed());
    NodeAssert.deepEqual(mutations(f.wire), [
      "agents.conversations.create",
      "chat.postMessage",
      "agents.sessions.setStatus",
    ]);
    NodeAssert.equal(f.wire.filter(({ method }) => method === "conversations.history").length, 1);
    NodeAssert.equal(f.rpc.filter(({ params }) => params.name === "t3_thread_send").length, 1);
    NodeAssert.ok(
      f.wire.filter(({ method, body }) => method === "conversations.members" && body.cursor)
        .length > 4,
    );
  },
);

for (const [name, controls] of [
  ["shared private origin", { originInfo: { is_ext_shared: true } }],
  ["unexpected member on a later page", { originMembers: ["Ubot", "Uguest"] }],
  ["wrong authenticated history author", { history: { user: "Uother" } }],
  ["billable or unattested provider", { smokePolicy: { nonBillable: false } }],
]) {
  NodeTest.test(`rejects ${name} before any Slack or Y3 mutations`, async (t) => {
    const f = fixture(t, controls);
    NodeAssert.notEqual((await f.run()).phase, "completed");
    NodeAssert.deepEqual(mutations(f.wire), []);
    NodeAssert.deepEqual(f.rpc, []);
  });
}

NodeTest.test("a private non-Code destination never launches the Y3 thread", async (t) => {
  const f = fixture(t, { codeInfo: { properties: {} } });
  NodeAssert.equal((await f.run()).reason, "unsafe-destination");
  NodeAssert.deepEqual(mutations(f.wire), ["agents.conversations.create"]);
  NodeAssert.deepEqual(f.rpc, []);
});

NodeTest.test(
  "rechecks destination membership before writes, after the exact Y3 run read",
  async (t) => {
    const f = fixture(t, { widenAudience: true });
    const result = await f.run();
    NodeAssert.equal(result.reason, "unsafe-destination");
    NodeAssert.equal(result.runId, "run");
    NodeAssert.deepEqual(mutations(f.wire), ["agents.conversations.create"]);
  },
);

for (const before of [true, false]) {
  NodeTest.test(
    `official Slack stop ${before ? "before" : "after"} send fences further mutations`,
    async (t) => {
      const f = fixture(t, { stopBeforeSend: before, stopAfterSend: !before });
      const result = await f.run();
      NodeAssert.equal(result.phase, "stopped");
      NodeAssert.equal(result.runId, before ? null : "run");
      NodeAssert.equal(
        f.rpc.filter(({ params }) => params.name === "t3_thread_send").length,
        before ? 0 : 1,
      );
      NodeAssert.ok(!f.rpc.some(({ params }) => params.name === "t3_thread_interrupt"));
      NodeAssert.deepEqual(mutations(f.wire), ["agents.conversations.create"]);
    },
  );
}

NodeTest.test(
  "stop payload using channel_id instead of Slack's channel field is not accepted",
  async (t) => {
    const f = fixture(t, {
      frames(ws) {
        ws.event(makeEnvelope(mention));
        ws.event(
          makeEnvelope(
            { ...stop, channel: undefined, channel_id: "Gcode" },
            { event_id: "WrongStop" },
          ),
        );
      },
    });
    NodeAssert.equal((await f.run()).phase, "completed");
  },
);

NodeTest.test("wrong assistant reply is not a confirmed successful smoke", async (t) => {
  const f = fixture(t, { assistantText: "wrong" });
  NodeAssert.equal((await f.run()).reason, "reconciliation-required");
  NodeAssert.deepEqual(mutations(f.wire), ["agents.conversations.create"]);
});

NodeTest.test(
  "ambiguous Slack notice preserves its reservation; one-shot usage survives restart",
  async (t) => {
    const f = fixture(t, { loseNotice: true });
    const result = await f.run();
    NodeAssert.equal(result.reason, "reconciliation-required");
    NodeAssert.equal(result.runId, "run");
    const state = openState(f.directory, { smoke: true });
    try {
      const row = state.get(result.key);
      const notice = state.ledger.notice(`y3-smoke-${result.key}-${row.desired.revision}`);
      NodeAssert.equal(notice.ts, null);
      NodeAssert.equal(row.desired.noticeWritten, false);
    } finally {
      state.close();
    }
    await NodeAssert.rejects(f.run(), { code: "smoke-already-used" });
    NodeAssert.deepEqual(mutations(f.wire), ["agents.conversations.create", "chat.postMessage"]);
  },
);

NodeTest.test(
  "unsafe WSS destination and socket disconnect fail closed without reconnect",
  async (t) => {
    const unsafe = fixture(t, { socketUrl: "wss://evil.invalid/link/?ticket=fixture" });
    await NodeAssert.rejects(unsafe.run(), { code: "unsafe-socket-url" });
    NodeAssert.ok(!unsafe.closed());
    const ended = fixture(t, {
      frames(ws) {
        ws.emit({ type: "disconnect", reason: "refresh_requested" });
      },
    });
    await NodeAssert.rejects(ended.run(), { code: "socket-ended" });
    NodeAssert.ok(ended.closed());
    NodeAssert.equal(
      ended.wire.filter(({ method }) => method === "apps.connections.open").length,
      1,
    );
    NodeAssert.deepEqual(mutations(ended.wire), []);
  },
);
