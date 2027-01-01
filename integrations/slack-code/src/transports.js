import { AdapterError, boundedId, requireThat, slackId, upstream } from "./protocol.js";

const SLACK_STATUS = Object.freeze(["active", "processing", "suspended", "closed"]);
const MCP_VERSION = "2026-07-28";

// fetch, private-channel evidence, and an idempotent notice sink are explicitly injected.
export function slackTransport({
  fetch,
  botToken,
  signal,
  inspectOrigin,
  inspectCode,
  writeNotice,
  identifyStopped,
}) {
  requireThat(
    typeof fetch === "function" && typeof botToken === "string" && botToken.length > 0,
    "invalid-config",
  );
  const post = (method, payload) =>
    upstream(async () => {
      const timeout = AbortSignal.timeout(10_000);
      const response = await fetch(`https://slack.com/api/${method}`, {
        method: "POST",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { authorization: `Bearer ${botToken}`, "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if ([401, 403].includes(response.status)) throw new AdapterError("access-revoked");
      if (response.status === 429 || response.status >= 500)
        throw new AdapterError("temporarily-unavailable");
      requireThat(response.status === 200);
      const reply = await response.json();
      if (
        ["invalid_auth", "token_revoked", "account_inactive", "missing_scope"].includes(
          reply?.error,
        )
      ) {
        throw new AdapterError("access-revoked");
      }
      if (["ratelimited", "internal_error", "fatal_error"].includes(reply?.error)) {
        throw new AdapterError("temporarily-unavailable");
      }
      requireThat(reply?.ok === true);
      return reply;
    });
  return Object.freeze({
    inspectOrigin,
    inspectCode,
    writeNotice,
    identifyStopped,
    async createCode({ originChannelId, messageTs, sessionId }) {
      const reply = await post("agents.conversations.create", {
        origin_channel_id: originChannelId,
        origin_message_ts: messageTs,
        session_id: sessionId,
      });
      const channel = reply.channel_id ?? reply.channel?.id;
      requireThat(
        slackId(channel) &&
          (reply.channel_id == null ||
            reply.channel?.id == null ||
            reply.channel_id === reply.channel.id),
      );
      return channel;
    },
    async setStatus({ channelId, status }) {
      requireThat(slackId(channelId) && SLACK_STATUS.includes(status));
      await post("agents.sessions.setStatus", { channel_id: channelId, status });
    },
  });
}

// request is a scoped, authenticated MCP client. It returns the JSON-RPC response envelope.
export function y3Transport({ identity, request }) {
  const call = (binding, method, params) =>
    upstream(async () => {
      const reply = await request({
        binding,
        method,
        headers: {
          "mcp-method": method,
          "mcp-name": params.name,
          "mcp-protocol-version": MCP_VERSION,
        },
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": MCP_VERSION,
            "io.modelcontextprotocol/clientCapabilities": {
              extensions: { "io.modelcontextprotocol/events": {} },
            },
            "io.modelcontextprotocol/clientInfo": {
              name: "y3-slack-code-adapter",
              version: "0.1.0",
            },
          },
        },
      });
      if ([-32001, -32024].includes(reply?.error?.code)) throw new AdapterError("access-revoked");
      if (reply?.error?.code === -32602) throw new AdapterError("invalid-response");
      requireThat(reply?.result != null && reply?.error == null, "temporarily-unavailable");
      return reply.result;
    });
  const tool = (binding, name, args) =>
    upstream(async () => {
      const result = await call(binding, "tools/call", {
        name,
        arguments: {
          ...(binding.environmentId === binding.homeEnvironmentId
            ? {}
            : { environmentId: binding.environmentId }),
          ...args,
        },
      });
      const response = result.structuredContent;
      if (result.isError === true) {
        if (["capability_denied", "runtime_mode_escalation_denied"].includes(response?.code)) {
          throw new AdapterError("access-revoked");
        }
        throw new AdapterError("invalid-response");
      }
      requireThat(response != null);
      return response;
    });
  return Object.freeze({
    identity,
    launchIdle: (binding, key) =>
      tool(binding, "t3_thread_launch", {
        projectId: binding.projectId,
        ...(binding.modelSelection && { modelSelection: binding.modelSelection }),
        title: "Slack Code request",
        runtimeMode: "approval-required",
        clientRequestId: key,
      }),
    findLaunch: (binding, key) =>
      tool(binding, "t3_thread_list", {
        projectId: binding.projectId,
        clientRequestId: key,
        limit: 2,
      }),
    send: (binding, threadId, key, message) =>
      tool(binding, "t3_thread_send", {
        threadId,
        message,
        mode: "queue",
        clientRequestId: key,
      }),
    read: (binding, threadId) =>
      tool(binding, "t3_thread_read", {
        threadId,
        runLimit: 2,
        ...(binding.modelSelection
          ? { view: "messages", limit: 4, maxCharsPerItem: 64 }
          : { limit: 1, maxCharsPerItem: 1 }),
      }),
    wait: (binding, threadId, runId) =>
      tool(binding, "t3_thread_wait", { threadId, runId, timeoutMs: 1 }),
    poll: (binding, threadId, name, cursor) => {
      requireThat(boundedId(threadId));
      return call(binding, "events/poll", {
        name,
        arguments: {
          environmentId: binding.environmentId,
          projectIds: [binding.projectId],
          threadIds: [threadId],
        },
        cursor,
        maxEvents: 32,
        maxAgeMs: 3_600_000,
      });
    },
  });
}
