import {
  AdapterError,
  boundedId,
  digest,
  EVENT_NAMES,
  requireThat,
  slackId,
  slackTs,
  upstream,
  verifySlackRequest,
} from "./protocol.js";
import { checkedPage, checkedRun, checkedThread, project } from "./events.js";

export { AdapterError } from "./protocol.js";
export { openState } from "./state.js";
export { slackTransport, y3Transport } from "./transports.js";

const RETRY_WINDOW_MS = 5 * 60 * 1000;
const withinRetryWindow = (age) => age >= 0 && age <= RETRY_WINDOW_MS;
const ALIAS = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const HOLD = new Set([
  "access-revoked",
  "unauthorized-origin",
  "unsafe-destination",
  "invalid-response",
  "reconciliation-required",
]);
const snapshot = (row) => ({
  key: row.key,
  phase: row.phase,
  channelId: row.channelId,
  threadId: row.threadId,
  runId: row.runId,
  status: row.desired?.status ?? null,
  reason: row.reason ?? null,
});

function uniqueMap(entries, key) {
  const map = new Map(entries.map((entry) => [entry[key], entry]));
  requireThat(map.size === entries.length, "invalid-config");
  return map;
}

export function createAdapter({ config, signingSecret, slack, y3, store, now = Date.now }) {
  const { workspaceId, appId, botUserId } = config;
  requireThat(
    [workspaceId, appId, botUserId].every(slackId) &&
      Buffer.isBuffer(signingSecret) &&
      signingSecret.length >= 16 &&
      ["inspectOrigin", "inspectCode", "createCode", "setStatus", "writeNotice"].every(
        (name) => typeof slack[name] === "function",
      ),
    "invalid-config",
  );
  const secret = Buffer.from(signingSecret);
  const scope = digest(["slack-code-v1", workspaceId, appId]);
  const targets = uniqueMap(
    config.targets.map(({ alias, connectorId, homeEnvironmentId, environmentId, projectId }) => {
      requireThat(
        typeof alias === "string" &&
          ALIAS.test(alias) &&
          [connectorId, homeEnvironmentId, environmentId, projectId].every(boundedId),
        "invalid-config",
      );
      return { alias, connectorId, homeEnvironmentId, environmentId, projectId };
    }),
    "alias",
  );
  const origins = uniqueMap(
    config.origins.map(({ channelId, operatorIds, targetAliases }) => {
      requireThat(
        slackId(channelId) &&
          operatorIds.every(slackId) &&
          targetAliases.every((alias) => targets.has(alias)),
        "invalid-config",
      );
      return {
        channelId,
        operatorIds: new Set(operatorIds),
        targetAliases: new Set(targetAliases),
      };
    }),
    "channelId",
  );

  let tail = Promise.resolve();
  const serial = (operation) => {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  };
  const allowed = (origin, operatorId, alias) => {
    const policy = origins.get(origin.channelId);
    requireThat(
      operatorId !== botUserId &&
        policy?.operatorIds.has(operatorId) &&
        policy.targetAliases.has(alias),
      "unauthorized-origin",
    );
  };
  async function authorizeOrigin({ origin, operatorId, alias }) {
    allowed(origin, operatorId, alias);
    const evidence = await upstream(() =>
      slack.inspectOrigin({ workspaceId, ...origin, operatorId }),
    );
    requireThat(
      evidence?.workspaceId === workspaceId &&
        evidence.channelId === origin.channelId &&
        evidence.private === true &&
        evidence.internal === true &&
        evidence.active === true &&
        evidence.operatorEligible === true &&
        evidence.serviceAccess === true &&
        Array.isArray(evidence.memberIds) &&
        evidence.memberIds.includes(operatorId) &&
        evidence.messageTs === origin.messageTs &&
        evidence.rootTs === origin.rootTs &&
        evidence.authorId === operatorId,
      "unauthorized-origin",
    );
  }
  async function authorizeDestination(row) {
    await authorizeOrigin(row);
    const evidence = await upstream(() =>
      slack.inspectCode({ workspaceId, channelId: row.channelId, operatorId: row.operatorId }),
    );
    requireThat(
      evidence?.workspaceId === workspaceId &&
        evidence.channelId === row.channelId &&
        evidence.native === true &&
        evidence.private === true &&
        evidence.internal === true &&
        evidence.active === true &&
        evidence.audienceRestricted === true &&
        evidence.serviceAccess === true &&
        Array.isArray(evidence.memberIds) &&
        evidence.memberIds.includes(row.operatorId) &&
        evidence.memberIds.every((id) => id === row.operatorId || id === botUserId),
      "unsafe-destination",
    );
  }
  async function currentBinding(alias) {
    const target = targets.get(alias);
    requireThat(target, "access-revoked");
    const identity = await upstream(() => y3.identity(target));
    const linked = target.environmentId !== target.homeEnvironmentId;
    requireThat(
      identity?.connectorId === target.connectorId &&
        identity.homeEnvironmentId === target.homeEnvironmentId &&
        identity.environmentId === target.environmentId &&
        identity.runtimeModeCeiling === "approval-required" &&
        boundedId(identity.sessionBinding) &&
        (!linked ||
          (boundedId(identity.peerBinding) && identity.peerAccess === "approval-required")),
      "access-revoked",
    );
    return {
      ...target,
      sessionBinding: identity.sessionBinding,
      peerBinding: linked ? identity.peerBinding : null,
    };
  }
  async function verifyBinding(row) {
    requireThat(digest(await currentBinding(row.alias)) === digest(row.binding), "access-revoked");
  }
  async function guard(key, operation) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof AdapterError)) throw new AdapterError("adapter-error");
      if (!HOLD.has(error.code)) throw error;
      const row = store.get(key);
      if (!row || row.scope !== scope) throw error;
      row.phase = row.phase === "stopped" ? "stopped" : "paused";
      row.reason = error.code;
      row.desired = null;
      store.put(row);
      return snapshot(row);
    }
  }
  async function provision(row, prompt) {
    await verifyBinding(row);
    await authorizeOrigin(row);
    if (row.channelId === null) {
      const channelId = await upstream(() =>
        slack.createCode({
          originChannelId: row.origin.channelId,
          messageTs: row.origin.messageTs,
          sessionId: row.key,
        }),
      );
      requireThat(slackId(channelId) && channelId !== row.origin.channelId);
      row.channelId = channelId;
      store.put(row);
    }
    await authorizeDestination(row);
    if (row.threadId === null) {
      const launchKey = `${row.key}:launch`;
      let recovered = null;
      if (row.launchAt !== null) {
        const lookup = await y3.findLaunch(row.binding, launchKey);
        requireThat(
          lookup?.projectId === row.binding.projectId &&
            Array.isArray(lookup.threads) &&
            lookup.threads.length <= 1 &&
            lookup.nextCursor === null,
        );
        if (lookup.threads.length === 1) {
          const found = lookup.threads[0];
          requireThat(
            found?.projectId === row.binding.projectId &&
              found.latestRunId === null &&
              found.status === "idle",
          );
          recovered = found.threadId;
        } else {
          requireThat(withinRetryWindow(now() - row.launchAt), "reconciliation-required");
        }
      } else {
        row.launchAt = now();
        store.put(row);
      }
      if (recovered === null) {
        const launched = await y3.launchIdle(row.binding, launchKey);
        requireThat(
          launched?.projectId === row.binding.projectId &&
            launched.runId === null &&
            launched.status === null,
        );
        recovered = launched.threadId;
      }
      requireThat(boundedId(recovered));
      row.threadId = recovered;
      store.put(row);
    }
    for (const name of EVENT_NAMES) {
      if (row.feeds[name]) continue;
      const page = checkedPage(
        await y3.poll(row.binding, row.threadId, name, null),
        row,
        name,
        null,
      );
      requireThat(!page.truncated && !page.hasMore && page.events.length === 0);
      row.feeds[name] = { cursor: page.cursor, recovering: false };
      store.put(row);
    }
    if (row.runId === null) {
      await authorizeDestination(row);
      await verifyBinding(row);
      const thread = checkedThread(await y3.read(row.binding, row.threadId), row);
      if (row.sendAt === null) {
        requireThat(
          thread.runCount === 0 && thread.activeRunId === null && thread.latestRunId === null,
        );
        row.sendAt = now();
        store.put(row);
      } else {
        requireThat(withinRetryWindow(now() - row.sendAt), "reconciliation-required");
      }
      const sent = await y3.send(row.binding, row.threadId, `${row.key}:send`, prompt);
      requireThat(
        sent?.threadId === row.threadId &&
          boundedId(sent.runId) &&
          ["started", "queued"].includes(sent.delivery),
      );
      row.runId = sent.runId;
      row.phase = "tracking";
      store.put(row);
    }
    return snapshot(row);
  }

  function completeIfDelivered(row) {
    if (row.phase === "completed") return true;
    if (
      row.phase !== "tracking" ||
      row.terminal !== "completed" ||
      row.desired?.status !== "closed" ||
      row.desired.noticeWritten !== true ||
      row.desired.statusWritten !== true ||
      row.desired.statusUncertain === true
    ) {
      return false;
    }
    row.phase = "completed";
    store.put(row);
    return true;
  }

  async function receive(request) {
    const envelope = verifySlackRequest(request, secret, now());
    requireThat(
      envelope?.type === "event_callback" &&
        envelope.team_id === workspaceId &&
        envelope.api_app_id === appId &&
        slackId(envelope.event_id),
      "unauthenticated",
    );
    const event = envelope.event;
    if (event?.type === "agent_session_stopped") {
      requireThat(typeof slack.identifyStopped === "function", "invalid-request");
      const receipt = await upstream(() => slack.identifyStopped(event));
      requireThat(
        receipt?.workspaceId === workspaceId && slackId(receipt.channelId),
        "invalid-request",
      );
      const row = store.byChannel(scope, receipt.channelId);
      if (!row) return { phase: "ignored" };
      if (completeIfDelivered(row)) return snapshot(row);
      row.phase = "stopped";
      row.reason = "slack-session-stopped";
      row.desired = null;
      store.put(row);
      return snapshot(row);
    }
    if (event?.type !== "app_mention") return { phase: "ignored" };
    requireThat(
      slackId(event.user) &&
        slackId(event.channel) &&
        slackTs(event.ts) &&
        (event.thread_ts === undefined || slackTs(event.thread_ts)) &&
        (event.team === undefined || event.team === workspaceId) &&
        event.is_ext_shared_channel !== true &&
        event.bot_id === undefined &&
        event.subtype === undefined &&
        typeof event.text === "string" &&
        event.text.length <= 4096,
      "invalid-request",
    );
    const prefix = `<@${botUserId}> start `;
    if (!event.text.startsWith(prefix)) return { phase: "ignored" };
    const [alias, prompt] =
      event.text
        .slice(prefix.length)
        .match(/^([a-z0-9][a-z0-9_-]{0,39})\s+([\s\S]+)$/)
        ?.slice(1) ?? [];
    requireThat(alias && prompt?.trim(), "invalid-request");
    const origin = {
      channelId: event.channel,
      rootTs: event.thread_ts ?? event.ts,
      messageTs: event.ts,
    };
    const operatorId = event.user;
    allowed(origin, operatorId, alias);
    const key = digest([scope, envelope.event_id]);
    const intent = digest([origin, operatorId, alias, prompt]);
    let row = store.get(key);
    requireThat(!row || (row.scope === scope && row.intent === intent), "conflicting-request");
    await authorizeOrigin({ origin, operatorId, alias });
    if (!row) {
      const binding = await currentBinding(alias);
      row = {
        key,
        scope,
        origin,
        operatorId,
        alias,
        intent,
        binding,
        phase: "provisioning",
        channelId: null,
        threadId: null,
        runId: null,
        launchAt: null,
        sendAt: null,
        feeds: {},
        seen: [],
        approvals: [],
        lastResolution: null,
        terminal: null,
        desired: null,
        revision: 0,
      };
      store.put(row);
    }
    if (row.phase !== "provisioning") {
      completeIfDelivered(row);
      return snapshot(row);
    }
    return guard(key, () => provision(row, prompt));
  }

  async function sync(key) {
    const row = store.get(key);
    requireThat(row?.scope === scope, "not-found");
    if (completeIfDelivered(row) || row.phase !== "tracking") return snapshot(row);
    return guard(key, async () => {
      await authorizeDestination(row);
      await verifyBinding(row);
      const pages = {};
      for (const name of EVENT_NAMES) {
        const cursor = row.feeds[name].cursor;
        pages[name] = checkedPage(
          await y3.poll(row.binding, row.threadId, name, cursor),
          row,
          name,
          cursor,
        );
      }
      const gap = EVENT_NAMES.some((name) => pages[name].truncated);
      const read = await y3.read(row.binding, row.threadId);
      const thread = checkedThread(read, row);
      const run = checkedRun(read, row);
      if (gap) {
        const exact = await y3.wait(row.binding, row.threadId, row.runId);
        requireThat(exact?.threadId === row.threadId && exact.runId === row.runId);
        // A concurrent transition is not a reason to advance past the gap.
        requireThat(exact.status === run.status, "temporarily-unavailable");
      }
      const desired = project(row, pages, thread, run, gap);
      if (row.desired?.status !== desired.status || row.desired?.text !== desired.text) {
        const sameStatus = row.desired?.status === desired.status;
        requireThat(sameStatus || !row.desired?.statusUncertain, "reconciliation-required");
        row.desired = {
          ...desired,
          statusWritten: sameStatus && row.desired.statusWritten,
          statusUncertain: sameStatus && row.desired.statusUncertain,
          noticeWritten: false,
          revision: ++row.revision,
        };
      }
      store.put(row);
      const update = row.desired;
      const writeStatus = async () => {
        if (update.statusWritten) return;
        await authorizeDestination(row);
        await verifyBinding(row);
        update.statusUncertain = true;
        store.put(row);
        await upstream(() => slack.setStatus({ channelId: row.channelId, status: update.status }));
        update.statusWritten = true;
        update.statusUncertain = false;
        if (!completeIfDelivered(row)) store.put(row);
      };
      if (update.status !== "closed") await writeStatus();
      if (!update.noticeWritten) {
        await authorizeDestination(row);
        await verifyBinding(row);
        await upstream(() =>
          slack.writeNotice({
            workspaceId,
            channelId: row.channelId,
            key: row.key,
            revision: update.revision,
            text: update.text,
          }),
        );
        update.noticeWritten = true;
        if (!completeIfDelivered(row)) store.put(row);
      }
      if (update.status === "closed") await writeStatus();
      return snapshot(row);
    });
  }

  async function reconcileStopped(key) {
    const row = store.get(key);
    requireThat(row?.scope === scope && row.phase === "stopped", "not-found");
    if (row.runId === null) return snapshot(row);
    return guard(key, async () => {
      await authorizeOrigin(row);
      await verifyBinding(row);
      const read = await y3.read(row.binding, row.threadId);
      checkedThread(read, row);
      const run = checkedRun(read, row);
      return { ...snapshot(row), y3Status: run.status };
    });
  }

  // No listener or scheduler is started here. The host owns admission and bounded polling cadence.
  return Object.freeze({
    receive: (request) => serial(() => receive(request)),
    sync: (key) => serial(() => sync(key)),
    reconcileStopped: (key) => serial(() => reconcileStopped(key)),
  });
}
