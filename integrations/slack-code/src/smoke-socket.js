import { AdapterError, requireThat, slackId, upstream } from "./protocol.js";

const SOCKET_HOSTS = ["wss-primary.slack.com", "wss-backup.slack.com", "wss.slack.com"];

const READ_METHODS = new Set([
  "conversations.info",
  "conversations.members",
  "conversations.history",
]);

export async function slackApi(fetch, token, signal, method, args) {
  return upstream(async () => {
    const url = new URL(`https://slack.com/api/${method}`);
    const headers = { authorization: `Bearer ${token}` };
    const read = READ_METHODS.has(method);
    let body;
    if (read) {
      url.search = new URLSearchParams(args).toString();
    } else if (method === "apps.connections.open" || method === "auth.test") {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(args).toString();
    } else {
      headers["content-type"] = "application/json";
      body = JSON.stringify(args);
    }
    const response = await fetch(url.href, {
      method: read ? "GET" : "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
      headers,
      body,
    });
    if (response.status === 401 || response.status === 403)
      throw new AdapterError("access-revoked");
    requireThat(response.status === 200, "temporarily-unavailable");
    const reply = await response.json();
    if (["invalid_auth", "token_revoked", "missing_scope"].includes(reply?.error)) {
      throw new AdapterError("access-revoked");
    }
    requireThat(reply?.ok === true);
    return reply;
  });
}

export async function runSocket({
  fetch,
  WebSocket,
  appToken,
  signal,
  disconnect,
  onReady,
  onEnvelope,
}) {
  const opened = await slackApi(fetch, appToken, signal, "apps.connections.open", {});
  const url = await upstream(() => new URL(opened.url));
  requireThat(
    url.protocol === "wss:" &&
      SOCKET_HOSTS.includes(url.hostname) &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.hash &&
      url.pathname === "/link/" &&
      url.searchParams.has("ticket"),
    "unsafe-socket-url",
  );
  requireThat(!signal.aborted, "smoke-ended");
  return new Promise((resolve, reject) => {
    let socket;
    let hello = false;
    let ended = false;
    const finish = (result, error) => {
      if (ended) return;
      ended = true;
      signal.removeEventListener("abort", abort);
      disconnect();
      try {
        socket?.close();
      } catch {
        /* No reconnect. */
      }
      if (error) reject(error);
      else resolve(result);
    };
    const abort = () => finish(undefined, new AdapterError("smoke-ended"));
    const closed = () => finish(undefined, new AdapterError("socket-ended"));
    signal.addEventListener("abort", abort, { once: true });
    try {
      socket = new WebSocket(url.href);
      socket.addEventListener("error", closed);
      socket.addEventListener("close", closed);
      socket.addEventListener("message", ({ data }) => {
        if (ended) return;
        try {
          requireThat(typeof data === "string" && data.length <= 64 * 1024, "invalid-socket-frame");
          const frame = JSON.parse(data);
          if (frame?.type === "hello") {
            if (!hello) onReady?.();
            hello = true;
            return;
          }
          if (frame?.type === "disconnect") {
            closed();
            return;
          }
          requireThat(hello && slackId(frame?.envelope_id), "invalid-socket-frame");
          socket.send(JSON.stringify({ envelope_id: frame.envelope_id }));
          if (frame.type === "events_api" && frame.payload?.type === "event_callback") {
            onEnvelope(frame.payload, finish);
          }
        } catch (error) {
          finish(
            undefined,
            error instanceof AdapterError ? error : new AdapterError("invalid-socket-frame"),
          );
        }
      });
      if (signal.aborted) abort();
    } catch {
      closed();
    }
  });
}
