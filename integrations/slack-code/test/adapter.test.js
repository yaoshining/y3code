import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { createAdapter, openState, slackTransport, y3Transport } from "../src/index.js";

const names = ["thread.input_resolved", "thread.needs_input", "thread.run_settled"];
const terminal = ["completed", "failed", "interrupted", "cancelled"];
const timestamp = "1760000000.123456";
const rootTs = "1760000000.000001";
const requestedAt = "2025-10-09T08:53:20.000Z";
const occurrencesAt = "2025-10-09T08:53:21.000Z";

function fixture(t, { linked = true } = {}) {
  const directory = NodeFS.mkdtempSync(NodePath.join(process.cwd(), ".state-test-"));
  let store = openState(directory);
  t.after(() => {
    store.close();
    NodeFS.rmSync(directory, { recursive: true, force: true });
  });
  const secret = NodeCrypto.randomBytes(32);
  const environmentId = linked ? "peer" : "home";
  const config = {
    workspaceId: "Tsynthetic",
    appId: "Asynthetic",
    botUserId: "Ubot",
    origins: [{ channelId: "Gorigin", operatorIds: ["Uoperator"], targetAliases: ["dev"] }],
    targets: [
      {
        alias: "dev",
        connectorId: "connector",
        homeEnvironmentId: "home",
        environmentId,
        projectId: "project",
      },
    ],
  };
  const wire = [],
    mcp = [],
    delivery = [],
    notices = new Map(),
    channels = new Map(),
    launches = new Map(),
    sends = new Map();
  const controls = {
    now: 1_760_000_000_000,
    origin: {},
    code: {},
    status: "running",
    pending: 0,
    thread: {},
    sessionBinding: "mcp-session-binding",
    peerBinding: "peer-session-binding",
    pages: new Map(),
  };
  const event = {
    type: "app_mention",
    user: "Uoperator",
    channel: "Gorigin",
    ts: timestamp,
    thread_ts: rootTs,
    text: "<@Ubot> start dev synthetic request",
  };
  const raw = ({ patch = {}, envelope = {}, timestampOffset = 0 } = {}) => {
    const body = Buffer.from(
      JSON.stringify({
        type: "event_callback",
        api_app_id: "Asynthetic",
        team_id: "Tsynthetic",
        event_id: "Evsynthetic",
        event: { ...event, ...patch },
        ...envelope,
      }),
    );
    const timestamp = String(Math.floor(controls.now / 1000) + timestampOffset);
    const signature = `v0=${NodeCrypto.createHmac("sha256", secret).update(`v0:${timestamp}:`).update(body).digest("hex")}`;
    return { body, timestamp, signature };
  };
  const lose = (field) => {
    if (controls[field]) {
      controls[field] = false;
      throw new Error("upstream private data must not surface");
    }
  };
  const slack = slackTransport({
    botToken: NodeCrypto.randomBytes(32).toString("hex"),
    async fetch(url, init) {
      NodeAssert.equal(init.method, "POST");
      NodeAssert.equal(init.redirect, "error");
      NodeAssert.equal(new URL(url).origin, "https://slack.com");
      const method = new URL(url).pathname.split("/").at(-1);
      const body = JSON.parse(init.body);
      wire.push({ method, body });
      if (method === "agents.conversations.create") {
        if (!channels.has(body.session_id))
          channels.set(body.session_id, `Gcode${channels.size + 1}`);
        lose("loseCreate");
        return Response.json({ ok: true, channel_id: channels.get(body.session_id) });
      }
      NodeAssert.equal(method, "agents.sessions.setStatus");
      delivery.push(method);
      lose("loseStatus");
      return Response.json({ ok: true });
    },
    async inspectOrigin() {
      return {
        workspaceId: "Tsynthetic",
        channelId: "Gorigin",
        private: true,
        internal: true,
        active: true,
        operatorEligible: true,
        serviceAccess: true,
        memberIds: ["Uoperator", "Ubot"],
        messageTs: timestamp,
        rootTs,
        authorId: "Uoperator",
        ...controls.origin,
      };
    },
    async inspectCode({ channelId }) {
      return {
        workspaceId: "Tsynthetic",
        channelId,
        native: true,
        private: true,
        internal: true,
        active: true,
        audienceRestricted: true,
        serviceAccess: true,
        memberIds: ["Uoperator", "Ubot"],
        ...controls.code,
      };
    },
    async writeNotice(notice) {
      const key = `${notice.key}:${notice.revision}`;
      if (!notices.has(key)) {
        notices.set(key, notice.text);
        delivery.push("notice");
      }
      lose("loseNotice");
    },
    identifyStopped: (e) => ({ workspaceId: e.team, channelId: e.channel_id }),
  });
  const y3 = y3Transport({
    identity: async () => ({
      connectorId: "connector",
      homeEnvironmentId: "home",
      environmentId,
      runtimeModeCeiling: "approval-required",
      sessionBinding: controls.sessionBinding,
      peerBinding: controls.peerBinding,
      peerAccess: "approval-required",
    }),
    async request({ binding, method, params, headers }) {
      NodeAssert.deepEqual(headers, {
        "mcp-method": method,
        "mcp-name": params.name,
        "mcp-protocol-version": "2026-07-28",
      });
      NodeAssert.deepEqual(params._meta["io.modelcontextprotocol/clientCapabilities"], {
        extensions: { "io.modelcontextprotocol/events": {} },
      });
      NodeAssert.equal(binding.environmentId, environmentId);
      NodeAssert.equal(binding.projectId, "project");
      NodeAssert.equal(binding.sessionBinding, controls.sessionBinding);
      NodeAssert.equal(binding.peerBinding, linked ? controls.peerBinding : null);
      mcp.push({ method, params: structuredClone(params) });
      if (controls.revoked)
        return { error: { code: -32024, message: "sensitive upstream detail" } };
      if (method === "events/poll") {
        if (controls.unsupportedPeer) return { error: { code: -32602 } };
        NodeAssert.deepEqual(params.arguments, {
          environmentId,
          projectIds: ["project"],
          threadIds: ["thread"],
        });
        NodeAssert.ok(names.includes(params.name));
        if (params.cursor === null)
          return {
            result: {
              cursor: `${params.name}:initial`,
              events: [],
              truncated: false,
              hasMore: false,
            },
          };
        const next = controls.pages.get(params.name);
        controls.pages.delete(params.name);
        return {
          result: {
            cursor: params.cursor,
            truncated: false,
            hasMore: false,
            events: [],
            ...next,
          },
        };
      }
      NodeAssert.equal(method, "tools/call");
      const { name, arguments: args } = params;
      NodeAssert.equal(args.environmentId, linked ? "peer" : undefined);
      const result = (structuredContent) => ({ result: { structuredContent } });
      if (name === "t3_thread_launch") {
        NodeAssert.equal(args.runtimeMode, "approval-required");
        NodeAssert.equal(args.projectId, "project");
        NodeAssert.equal(args.message, undefined);
        NodeAssert.equal(args.attachments, undefined);
        launches.set(args.clientRequestId, "thread");
        lose("loseLaunch");
        return result({ threadId: "thread", projectId: "project", runId: null, status: null });
      }
      if (name === "t3_thread_list") {
        return result({
          projectId: "project",
          nextCursor: null,
          threads: launches.has(args.clientRequestId)
            ? [{ threadId: "thread", projectId: "project", latestRunId: null, status: "idle" }]
            : [],
        });
      }
      NodeAssert.equal(args.threadId, "thread");
      if (name === "t3_thread_send") {
        NodeAssert.equal(args.mode, "queue");
        const baselines = mcp.filter(
          ({ method, params }) => method === "events/poll" && params.cursor === null,
        );
        NodeAssert.deepEqual(
          baselines.map(({ params }) => params.name),
          names,
        );
        sends.set(args.clientRequestId, "run");
        lose("loseSend");
        return result({ threadId: "thread", runId: "run", delivery: "started", status: "running" });
      }
      if (name === "t3_thread_wait") {
        NodeAssert.equal(args.runId, "run");
        return result({
          threadId: "thread",
          runId: "run",
          status: controls.status,
          timedOut: !terminal.includes(controls.status),
        });
      }
      NodeAssert.equal(name, "t3_thread_read");
      return result({
        thread: {
          threadId: "thread",
          projectId: "project",
          parentThreadId: null,
          archived: false,
          runtimeMode: "approval-required",
          runCount: sends.size,
          pendingRequestCount: controls.pending,
          latestRunId: sends.size ? "run" : null,
          activeRunId: sends.size && !terminal.includes(controls.status) ? "run" : null,
          ...controls.thread,
        },
        recentRuns: sends.size ? [{ runId: "run", status: controls.status, requestedAt }] : [],
        items: [{ text: "synthetic raw provider output; must not be mirrored" }],
      });
    },
  });
  let adapter;
  function build() {
    adapter = createAdapter({
      config,
      signingSecret: secret,
      slack,
      y3,
      store,
      now: () => controls.now,
    });
  }
  build();
  let epoch = 0;
  const page = (name, events = [], extra = {}) => {
    controls.pages.set(name, {
      cursor: `cursor:${++epoch}`,
      events: events.map((data) => ({ data })),
      ...extra,
    });
  };
  const milestone = (type, data = {}) => ({
    type,
    id: `${type}:first`,
    threadId: "thread",
    projectId: "project",
    environmentId,
    isSubagentChild: false,
    parentThreadId: null,
    occurredAt: occurrencesAt,
    ...(type === "thread.run_settled"
      ? { runId: "run", outcome: controls.status }
      : { requestId: "approval:1", kind: "approval" }),
    ...data,
  });
  return {
    wire,
    mcp,
    delivery,
    notices,
    launches,
    channels,
    sends,
    controls,
    raw,
    page,
    milestone,
    get adapter() {
      return adapter;
    },
    get store() {
      return store;
    },
    directory,
    restart: () => {
      store.close();
      store = openState(directory);
      build();
    },
    lastNotice: () => [...notices.values()].at(-1),
  };
}

const code = (code) => ({ name: "AdapterError", code, message: code });

NodeTest.test(
  "strict signed ingress: bad signature/age/workspace and unauthorized or private-origin mismatches stop before mutation",
  async (t) => {
    const f = fixture(t);
    const bad = f.raw();
    bad.body[bad.body.length - 1] ^= 1;
    await NodeAssert.rejects(f.adapter.receive(bad), code("unauthenticated"));
    await NodeAssert.rejects(
      f.adapter.receive(f.raw({ timestampOffset: -301 })),
      code("unauthenticated"),
    );
    await NodeAssert.rejects(
      f.adapter.receive(f.raw({ envelope: { team_id: "Tother" } })),
      code("unauthenticated"),
    );
    await NodeAssert.rejects(
      f.adapter.receive(f.raw({ patch: { user: "Uother" } })),
      code("unauthorized-origin"),
    );
    for (const origin of [
      { private: false },
      { private: undefined },
      { internal: false },
      { memberIds: ["Ubot"] },
      { operatorEligible: false },
      { authorId: "SomeoneElse" },
      { rootTs: timestamp },
    ]) {
      f.controls.origin = origin;
      await NodeAssert.rejects(f.adapter.receive(f.raw()), code("unauthorized-origin"));
    }
    NodeAssert.deepEqual(f.wire, []);
    NodeAssert.deepEqual(f.mcp, []);
  },
);

NodeTest.test(
  "concurrent redelivery, conflicting intent and lost Slack/Y3 replies survive a restart without duplicate channels or runs",
  async (t) => {
    const f = fixture(t);
    f.controls.loseCreate = f.controls.loseLaunch = f.controls.loseSend = true;
    for (let attempt = 0; attempt < 3; attempt++) {
      await NodeAssert.rejects(f.adapter.receive(f.raw()), code("temporarily-unavailable"));
      f.restart();
    }
    const [row, duplicate] = await Promise.all([
      f.adapter.receive(f.raw()),
      f.adapter.receive(f.raw()),
    ]);
    NodeAssert.deepEqual(row, duplicate);
    NodeAssert.equal(row.phase, "tracking");
    NodeAssert.equal(f.channels.size, 1);
    NodeAssert.equal(f.launches.size, 1);
    NodeAssert.equal(f.sends.size, 1);
    NodeAssert.equal(f.wire.length, 2);
    NodeAssert.deepEqual(
      f.wire.map(({ body }) => body),
      Array.from({ length: 2 }, () => ({
        origin_channel_id: "Gorigin",
        origin_message_ts: timestamp,
        session_id: row.key,
      })),
    );
    NodeAssert.equal(row.key.length, 64);
    NodeAssert.ok(f.mcp.some(({ params }) => params.name === "t3_thread_list"));
    NodeAssert.equal(f.mcp.filter(({ params }) => params.name === "t3_thread_send").length, 2);
    await NodeAssert.rejects(
      f.adapter.receive(f.raw({ patch: { text: "<@Ubot> start dev new intent" } })),
      code("conflicting-request"),
    );
    NodeAssert.ok(
      !NodeFS.readFileSync(NodePath.join(f.directory, "adapter.sqlite")).includes(
        Buffer.from("synthetic request"),
      ),
    );
  },
);

NodeTest.test(
  "native destination must remain private, internal and restricted to the verified audience",
  async (t) => {
    const f = fixture(t);
    f.controls.code = { audienceRestricted: undefined, syntheticAudienceOnly: true };
    const blocked = await f.adapter.receive(f.raw());
    NodeAssert.equal(blocked.phase, "paused");
    NodeAssert.equal(blocked.reason, "unsafe-destination");
    NodeAssert.deepEqual(f.mcp, []);
    f.controls.code = {};
    const row = await f.adapter.receive(f.raw({ envelope: { event_id: "Evsafe" } }));
    f.controls.code = { memberIds: ["Uoperator", "Ubot", "Ustranger"] };
    NodeAssert.equal((await f.adapter.sync(row.key)).reason, "unsafe-destination");
    NodeAssert.equal(
      f.wire.filter(({ method }) => method === "agents.sessions.setStatus").length,
      0,
    );
    NodeAssert.equal(f.notices.size, 0);
  },
);

NodeTest.test(
  "stale cursor uses the committed exact feed, reconciles the exact run, and never invents an approval",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    const before = f.store.get(row.key).feeds;
    f.controls.pending = 1;
    f.page("thread.needs_input", [f.milestone("thread.needs_input")], { truncated: true });
    f.restart();
    await f.adapter.sync(row.key);
    NodeAssert.ok(
      f.mcp.some(
        ({ params }) => params.name === "t3_thread_wait" && params.arguments.runId === row.runId,
      ),
    );
    NodeAssert.ok(
      f.mcp.some(
        ({ params }) =>
          params.name === "thread.needs_input" &&
          params.cursor === before["thread.needs_input"].cursor,
      ),
    );
    NodeAssert.notEqual(
      f.store.get(row.key).feeds["thread.needs_input"].cursor,
      before["thread.needs_input"].cursor,
    );
    NodeAssert.ok(!f.lastNotice().includes("approval"));
    f.controls.status = "cancelled";
    await f.adapter.sync(row.key); // Queued runs can cancel without a milestone.
    NodeAssert.match(f.lastNotice(), /run cancelled/);
  },
);

for (const [field, value] of [
  ["environmentId", "wrong-peer"],
  ["threadId", "thread-other"],
  ["projectId", "project-other"],
  ["isSubagentChild", true],
]) {
  NodeTest.test(
    `mixed-scope page with wrong ${field} is quarantined without advancing or delivering`,
    async (t) => {
      const f = fixture(t);
      const row = await f.adapter.receive(f.raw());
      const before = f.store.get(row.key).feeds;
      f.controls.pending = 1;
      f.page("thread.needs_input", [
        f.milestone("thread.needs_input"),
        f.milestone("thread.needs_input", { id: "wrong", [field]: value }),
      ]);
      NodeAssert.equal((await f.adapter.sync(row.key)).phase, "paused");
      NodeAssert.deepEqual(f.store.get(row.key).feeds, before);
      NodeAssert.equal(f.notices.size, 0);
    },
  );
}

NodeTest.test(
  "approval waiting and revoked are notices only; duplicate/foreign events and late pending cannot regress status",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    const pending = f.milestone("thread.needs_input", {
      actor: { label: "PRIVATE actor" },
      command: "PRIVATE command",
    });
    f.controls.pending = 1;
    f.page("thread.needs_input", [pending, pending]);
    const waiting = await f.adapter.sync(row.key);
    NodeAssert.equal(waiting.phase, "tracking");
    NodeAssert.equal(waiting.status, "suspended");
    NodeAssert.equal(f.lastNotice(), "Waiting for approval in Y3 Code.");
    NodeAssert.deepEqual(f.wire.at(-1).body, { channel_id: row.channelId, status: "suspended" });
    NodeAssert.deepEqual(
      await f.adapter.receive(f.raw({ patch: { text: "<@Ubot> approve approval:1" } })),
      { phase: "ignored" },
    );
    f.controls.pending = 0;
    f.page("thread.input_resolved", [
      f.milestone("thread.input_resolved", { resolution: "cancelled", approvalOutcome: "revoked" }),
    ]);
    f.page("thread.run_settled", [
      f.milestone("thread.run_settled", {
        id: "foreign-run",
        runId: "different-run",
        outcome: "completed",
      }),
    ]);
    NodeAssert.equal((await f.adapter.sync(row.key)).status, "active");
    NodeAssert.match(f.lastNotice(), /Approval: revoked/);
    f.controls.pending = 1;
    f.page("thread.needs_input", [{ ...pending, id: "late-distinct-occurrence" }]);
    await f.adapter.sync(row.key);
    NodeAssert.equal(f.notices.size, 2);
    NodeAssert.ok(!JSON.stringify([...f.notices]).includes("PRIVATE"));
    NodeAssert.ok(
      !f.mcp.some(({ params }) => /pending_request|approve|interrupt/.test(params.name)),
    );
    f.controls.status = "completed";
    f.page("thread.run_settled", [f.milestone("thread.run_settled")]);
    NodeAssert.equal((await f.adapter.sync(row.key)).status, "closed");
    NodeAssert.deepEqual(f.delivery.slice(-2), ["notice", "agents.sessions.setStatus"]);
    NodeAssert.match(f.lastNotice(), /run completed/);
    NodeAssert.ok(!f.lastNotice().includes("synthetic raw provider output"));
  },
);

NodeTest.test(
  "local route omits tool target but still binds the event environment; interruption retains the native channel",
  async (t) => {
    const f = fixture(t, { linked: false });
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "interrupted";
    f.page("thread.run_settled", [f.milestone("thread.run_settled")]);
    const interrupted = await f.adapter.sync(row.key);
    NodeAssert.equal(interrupted.phase, "tracking");
    NodeAssert.equal(interrupted.status, "suspended");
    NodeAssert.match(f.lastNotice(), /run interrupted/);
    NodeAssert.ok(f.wire.every(({ method }) => !method.endsWith("archive")));
  },
);

NodeTest.test(
  "confirmed completion survives restart, inactive destination, repeated sync, and request replay",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "completed";
    f.page("thread.run_settled", [f.milestone("thread.run_settled")]);
    const confirmed = await f.adapter.sync(row.key);
    const persisted = f.store.get(row.key);
    const counts = [f.mcp.length, f.wire.length, f.delivery.length];
    f.restart();
    f.controls.code = { active: false };
    for (let i = 0; i < 2; i++) {
      const repeated = await f.adapter.sync(row.key);
      NodeAssert.equal(repeated.phase, "completed");
      NodeAssert.deepEqual(repeated, confirmed);
    }
    NodeAssert.deepEqual(await f.adapter.receive(f.raw()), confirmed);
    NodeAssert.deepEqual(f.store.get(row.key), persisted);
    NodeAssert.deepEqual([f.mcp.length, f.wire.length, f.delivery.length], counts);
  },
);

NodeTest.test(
  "completed run stays tracking until its final notice and closed status replies are both confirmed",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "completed";
    f.page("thread.run_settled", [f.milestone("thread.run_settled")]);
    f.controls.loseNotice = f.controls.loseStatus = true;
    await NodeAssert.rejects(f.adapter.sync(row.key), code("temporarily-unavailable"));
    const first = f.store.get(row.key);
    NodeAssert.equal(first.phase, "tracking");
    NodeAssert.equal(first.desired.noticeWritten, false);
    NodeAssert.equal(first.desired.statusWritten, false);
    NodeAssert.deepEqual(f.delivery, ["notice"]);
    f.restart();
    await NodeAssert.rejects(f.adapter.sync(row.key), code("temporarily-unavailable"));
    const second = f.store.get(row.key);
    NodeAssert.equal(second.phase, "tracking");
    NodeAssert.equal(second.desired.noticeWritten, true);
    NodeAssert.equal(second.desired.statusWritten, false);
    NodeAssert.equal(second.desired.revision, first.desired.revision);
    f.restart();
    NodeAssert.equal((await f.adapter.sync(row.key)).phase, "completed");
    const final = f.store.get(row.key);
    NodeAssert.equal(final.phase, "completed");
    NodeAssert.equal(final.desired.noticeWritten, true);
    NodeAssert.equal(final.desired.statusWritten, true);
    NodeAssert.equal(final.desired.revision, first.desired.revision);
    NodeAssert.equal(f.notices.size, 1);
    NodeAssert.deepEqual(
      f.wire.slice(1).map(({ body }) => body),
      [
        { channel_id: row.channelId, status: "closed" },
        { channel_id: row.channelId, status: "closed" },
      ],
    );
  },
);

NodeTest.test(
  "a late signed Slack stop cannot overwrite confirmed completion or its replay record",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "completed";
    const completed = await f.adapter.sync(row.key);
    const before = f.store.get(row.key);
    f.restart();
    const stop = f.raw({
      envelope: {
        event_id: "Evstop",
        event: {
          type: "agent_session_stopped",
          team: "Tsynthetic",
          channel_id: row.channelId,
        },
      },
    });
    const stopped = await f.adapter.receive(stop);
    NodeAssert.equal(stopped.phase, "completed");
    NodeAssert.deepEqual(stopped, completed);
    NodeAssert.deepEqual(f.store.get(row.key), before);
    NodeAssert.deepEqual(await f.adapter.receive(f.raw()), completed);
  },
);

NodeTest.test(
  "a previously confirmed tracking record is finalized locally before handling a signed Slack stop",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "completed";
    const completed = await f.adapter.sync(row.key);
    const confirmed = f.store.get(row.key);
    f.store.put({ ...confirmed, phase: "tracking" });
    f.restart();
    const calls = [f.mcp.length, f.wire.length];
    const stopped = await f.adapter.receive(
      f.raw({
        envelope: {
          event_id: "Evstop",
          event: {
            type: "agent_session_stopped",
            team: "Tsynthetic",
            channel_id: row.channelId,
          },
        },
      }),
    );
    NodeAssert.equal(stopped.phase, "completed");
    NodeAssert.deepEqual(stopped, completed);
    NodeAssert.deepEqual(f.store.get(row.key), confirmed);
    NodeAssert.deepEqual([f.mcp.length, f.wire.length], calls);
  },
);

NodeTest.test(
  "an inactive destination does not confirm an ambiguous closed status reply",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "completed";
    f.controls.loseStatus = true;
    await NodeAssert.rejects(f.adapter.sync(row.key), code("temporarily-unavailable"));
    f.controls.code = { active: false };
    const paused = await f.adapter.sync(row.key);
    NodeAssert.equal(paused.phase, "paused");
    NodeAssert.equal(paused.reason, "unsafe-destination");
    NodeAssert.equal(paused.channelId, row.channelId);
    NodeAssert.equal(paused.runId, row.runId);
    NodeAssert.equal(f.notices.size, 1);
    NodeAssert.equal(
      f.wire.filter(({ method }) => method === "agents.sessions.setStatus").length,
      1,
    );
  },
);

NodeTest.test(
  "a failed run remains retained and reconcilable, not completed or archived",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.status = "failed";
    f.page("thread.run_settled", [f.milestone("thread.run_settled")]);
    const failed = await f.adapter.sync(row.key);
    NodeAssert.equal(failed.phase, "tracking");
    NodeAssert.equal(failed.status, "suspended");
    NodeAssert.deepEqual(
      f.wire.map(({ method }) => method),
      ["agents.conversations.create", "agents.sessions.setStatus"],
    );
    await f.adapter.receive(
      f.raw({
        envelope: {
          event_id: "Evstop",
          event: {
            type: "agent_session_stopped",
            team: "Tsynthetic",
            channel_id: row.channelId,
          },
        },
      }),
    );
    NodeAssert.equal((await f.adapter.reconcileStopped(row.key)).y3Status, "failed");
  },
);

NodeTest.test(
  "a lost human notice reply replays the same durable revision and does not repeat a confirmed Slack status",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.loseNotice = true;
    await NodeAssert.rejects(f.adapter.sync(row.key), code("temporarily-unavailable"));
    const revision = f.store.get(row.key).desired.revision;
    f.restart();
    await f.adapter.sync(row.key);
    NodeAssert.equal(f.notices.size, 1);
    NodeAssert.equal(f.store.get(row.key).desired.revision, revision);
    NodeAssert.equal(
      f.wire.filter(({ method }) => method === "agents.sessions.setStatus").length,
      1,
    );
  },
);

NodeTest.test(
  "an unconfirmed Slack status cannot race a different terminal status after a lost reply",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    f.controls.loseStatus = true;
    await NodeAssert.rejects(f.adapter.sync(row.key), code("temporarily-unavailable"));
    f.restart();
    f.controls.status = "completed";
    NodeAssert.equal((await f.adapter.sync(row.key)).reason, "reconciliation-required");
    NodeAssert.equal(
      f.wire.filter(({ method }) => method === "agents.sessions.setStatus").length,
      1,
    );
    NodeAssert.equal(f.notices.size, 0);
  },
);

NodeTest.test(
  "signed Slack stop halts writes and allows exact read-only reconciliation; revocation does not retry under a new principal",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    const stopped = await f.adapter.receive(
      f.raw({
        envelope: {
          event_id: "Evstop",
          event: {
            type: "agent_session_stopped",
            team: "Tsynthetic",
            channel_id: row.channelId,
          },
        },
      }),
    );
    NodeAssert.equal(stopped.phase, "stopped");
    NodeAssert.equal((await f.adapter.reconcileStopped(row.key)).y3Status, "running");
    await f.adapter.sync(row.key);
    NodeAssert.equal(f.wire.length, 1);
    f.controls.sessionBinding = "replacement";
    NodeAssert.equal((await f.adapter.reconcileStopped(row.key)).reason, "access-revoked");
    NodeAssert.equal(f.sends.size, 1);
    NodeAssert.equal(f.notices.size, 0);
  },
);

NodeTest.test(
  "unsupported peer feeds pause before send and do not fall back to a local or wildcard feed",
  async (t) => {
    const f = fixture(t);
    f.controls.unsupportedPeer = true;
    NodeAssert.equal((await f.adapter.receive(f.raw())).phase, "paused");
    NodeAssert.equal(f.sends.size, 0);
    const polls = f.mcp.filter(({ method }) => method === "events/poll");
    NodeAssert.equal(polls.length, 1);
    NodeAssert.equal(polls[0].params.arguments.environmentId, "peer");
  },
);

NodeTest.test(
  "Y3 revocation stops a tracking mapping with the committed cursor intact",
  async (t) => {
    const f = fixture(t);
    const row = await f.adapter.receive(f.raw());
    const feeds = f.store.get(row.key).feeds;
    f.controls.revoked = true;
    NodeAssert.equal((await f.adapter.sync(row.key)).reason, "access-revoked");
    NodeAssert.deepEqual(f.store.get(row.key).feeds, feeds);
    NodeAssert.equal(f.wire.length, 1);
    NodeAssert.equal(f.notices.size, 0);
  },
);

NodeTest.test(
  "relinking the peer does not allow retrying an ambiguous launch in a new namespace",
  async (t) => {
    const f = fixture(t);
    f.controls.loseLaunch = true;
    await NodeAssert.rejects(f.adapter.receive(f.raw()), code("temporarily-unavailable"));
    f.controls.peerBinding = "replacement-peer";
    const row = await f.adapter.receive(f.raw());
    NodeAssert.equal(row.reason, "access-revoked");
    NodeAssert.equal(f.mcp.filter(({ params }) => params.name === "t3_thread_launch").length, 1);
    NodeAssert.equal(f.sends.size, 0);
  },
);

NodeTest.test(
  "a late retry cannot resend an uncertain Y3 prompt after the recovery window",
  async (t) => {
    const f = fixture(t);
    f.controls.loseSend = true;
    await NodeAssert.rejects(f.adapter.receive(f.raw()), code("temporarily-unavailable"));
    f.controls.now += 301_000;
    const row = await f.adapter.receive(f.raw());
    NodeAssert.equal(row.reason, "reconciliation-required");
    NodeAssert.equal(f.mcp.filter(({ params }) => params.name === "t3_thread_send").length, 1);
    NodeAssert.equal(f.sends.size, 1);
    NodeAssert.equal(row.runId, null);
  },
);

NodeTest.test(
  "exclusive SQLite state has one writer and rejects a competing process/connection",
  (t) => {
    const f = fixture(t);
    NodeAssert.throws(() => openState(f.directory), code("state-unavailable"));
  },
);
