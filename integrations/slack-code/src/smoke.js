import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { createSocketSmokeAdapter, openState, y3Transport } from "./index.js";
import { AdapterError, boundedId, requireThat, slackId } from "./protocol.js";
import { createSmokeSlack } from "./smoke-slack.js";

const PURPOSE = "synthetic-private-slack-code-smoke";

export async function runSmoke({
  config,
  connector,
  appToken,
  botToken,
  stateDirectory,
  fetch = globalThis.fetch,
  WebSocket = globalThis.WebSocket,
  now,
  onReady,
  timeoutMs = 120_000,
  pollMs = 2_500,
}) {
  const target = config?.target;
  requireThat(
    config?.purpose === PURPOSE &&
      config.verifiedWorkspaceOwner === config.operatorId &&
      [
        config.workspaceId,
        config.appId,
        config.botUserId,
        config.operatorId,
        config.originChannelId,
      ].every(slackId) &&
      config.botUserId !== config.operatorId &&
      typeof config.operatorId === "string" &&
      [
        target?.connectorId,
        target?.homeEnvironmentId,
        target?.environmentId,
        target?.projectId,
        target?.modelSelection?.instanceId,
        target?.modelSelection?.model,
      ].every(boundedId) &&
      typeof connector?.identity === "function" &&
      typeof connector?.request === "function" &&
      /^xapp-[A-Za-z0-9-]+$/.test(appToken) &&
      /^xoxb-[A-Za-z0-9-]+$/.test(botToken) &&
      typeof fetch === "function" &&
      typeof WebSocket === "function" &&
      Number.isSafeInteger(timeoutMs) &&
      timeoutMs > 0 &&
      timeoutMs <= 120_000 &&
      Number.isSafeInteger(pollMs) &&
      pollMs >= 0 &&
      process.env.NODE_TLS_REJECT_UNAUTHORIZED !== "0",
    "invalid-config",
  );
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
  const store = openState(stateDirectory, { smoke: true });
  // The injected connector must also honor the signal for its underlying I/O.
  async function bounded(call) {
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(8_000)]);
    if (requestSignal.aborted) throw new AdapterError("smoke-ended");
    let abort;
    try {
      return await Promise.race([
        new Promise((_, reject) => {
          abort = () => reject(new AdapterError("temporarily-unavailable"));
          requestSignal.addEventListener("abort", abort, { once: true });
        }),
        Promise.resolve().then(() => {
          requireThat(!requestSignal.aborted, "smoke-ended");
          return call(requestSignal);
        }),
      ]);
    } finally {
      requestSignal.removeEventListener("abort", abort);
    }
  }
  try {
    requireThat(!store.ledger.used(), "smoke-already-used");
    const slack = await createSmokeSlack({ config, fetch, botToken, signal, ledger: store.ledger });
    const y3 = y3Transport({
      identity: (target) => bounded((signal) => connector.identity(target, { signal })),
      request: (request) => bounded((signal) => connector.request({ ...request, signal })),
    });
    return await createSocketSmokeAdapter(
      {
        config: {
          workspaceId: config.workspaceId,
          appId: config.appId,
          botUserId: config.botUserId,
          origins: [
            {
              channelId: config.originChannelId,
              operatorIds: [config.operatorId],
              targetAliases: ["smoke"],
            },
          ],
          targets: [{ ...target, alias: "smoke" }],
        },
        slack,
        y3,
        store,
        now,
      },
      {
        fetch,
        WebSocket,
        appToken,
        signal,
        disconnect: () => controller.abort(),
        onReady,
        pollMs,
      },
    ).run();
  } finally {
    controller.abort();
    store.close();
  }
}

function readOwnerFile(path, maxBytes) {
  requireThat(typeof path === "string" && NodePath.isAbsolute(path), "invalid-config");
  const fd = NodeFS.openSync(
    path,
    NodeFS.constants.O_RDONLY | NodeFS.constants.O_NOFOLLOW | NodeFS.constants.O_NONBLOCK,
  );
  try {
    const stat = NodeFS.fstatSync(fd);
    requireThat(
      stat.isFile() &&
        stat.nlink === 1 &&
        stat.uid === process.getuid() &&
        (stat.mode & 0o077) === 0 &&
        stat.size > 0 &&
        stat.size <= maxBytes,
      "invalid-config",
    );
    const buffer = Buffer.alloc(maxBytes + 1);
    const length = NodeFS.readSync(fd, buffer);
    requireThat(length > 0 && length <= maxBytes && length === stat.size, "invalid-config");
    return buffer.subarray(0, length).toString("utf8");
  } finally {
    NodeFS.closeSync(fd);
  }
}

function secret(env, name) {
  const value = env[name];
  const file = env[`${name}_FILE`];
  requireThat(Boolean(value) !== Boolean(file), "invalid-config");
  return value ?? readOwnerFile(file, 4096).trim();
}

export async function runSmokeFromEnv(env, { onReady } = {}) {
  // Load the operator-owned connector before reading any Slack token files.
  const path = env.Y3_SLACK_SMOKE_CONNECTOR;
  requireThat(typeof path === "string" && NodePath.isAbsolute(path), "invalid-config");
  readOwnerFile(path, 256 * 1024);
  const { connector } = await import(NodeURL.pathToFileURL(path).href);
  const config = JSON.parse(readOwnerFile(env.Y3_SLACK_SMOKE_CONFIG, 16 * 1024));
  requireThat(
    typeof env.Y3_SLACK_SMOKE_STATE === "string" && NodePath.isAbsolute(env.Y3_SLACK_SMOKE_STATE),
    "invalid-config",
  );
  return runSmoke({
    config,
    connector,
    appToken: secret(env, "SLACK_SMOKE_APP_TOKEN"),
    botToken: secret(env, "SLACK_SMOKE_BOT_TOKEN"),
    stateDirectory: env.Y3_SLACK_SMOKE_STATE,
    onReady,
  });
}
