// oxlint-disable effecttsgo/node-builtin-import -- The gateway owns native HTTP upgrades and the HTTP/2 tunnel.
import * as NodeHttp from "node:http";
import * as NodeHttp2 from "node:http2";
import type * as NodeNet from "node:net";
import type * as NodeStream from "node:stream";

import * as NodeWS from "@effect/platform-node/NodeWS";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  Y3_CONNECT_PATHS,
  Y3ConnectHostToken,
  type Y3ConnectHost,
} from "@t3tools/contracts/y3Connect";
import * as Schema from "effect/Schema";

import { proxyHttp, proxyUpgrade, rejectUpgrade, stripPublicProxyClaims } from "./proxy.ts";
import {
  makeRouteSelector,
  toGatewayRoute,
  type ProxyRoute,
  type GatewayRoute,
} from "./routing.ts";
import { serveWeb } from "./web.ts";
import {
  maxStreamsPerHost,
  transport,
  tunnelProtocol,
  websocketLimits,
} from "@t3tools/shared/y3ConnectTransport";

const isHostToken = Schema.is(Y3ConnectHostToken);
const heartbeatMs = 5_000;
// The connector can still be tearing down streams after the gateway observes close.
const maxActiveRequestsPerHost = Math.floor(maxStreamsPerHost / 2);
const maxPendingRequestsPerHost = 256;
const pendingRequestTimeoutMs = 10_000;

export type { GatewayRoute } from "./routing.ts";

type Tunnel = {
  readonly session: NodeHttp2.ClientHttp2Session;
  readonly ws: NodeWS.WebSocket;
  readonly scopedRoutes: boolean;
  readonly retire: () => void;
  heartbeatDeadline: number | null;
  active: number;
  readonly pending: Set<() => void>;
};

function isUsable(tunnel: Tunnel): boolean {
  return (
    tunnel.ws.readyState === NodeWS.WebSocket.OPEN &&
    !tunnel.session.closed &&
    !tunnel.session.destroyed &&
    (tunnel.heartbeatDeadline === null || performance.now() < tunnel.heartbeatDeadline)
  );
}

export function createGateway(input: {
  routes: ReadonlyMap<string, GatewayRoute>;
  webDistDir?: string;
  forceGatewayWeb?: boolean;
  sharedOrigins?: ReadonlySet<string>;
  authorize: (hostToken: string) => Promise<Y3ConnectHost | null>;
  control: (req: NodeHttp.IncomingMessage, res: NodeHttp.ServerResponse) => void;
}) {
  const live = new Map<EnvironmentId, Tunnel>();
  const acceptedSockets = new Set<NodeNet.Socket>();
  const allowedHosts = new Map(
    [...input.routes.values()].map((route) => [route.environmentId, route]),
  );
  const retired = new Set<EnvironmentId>();
  const selector = makeRouteSelector(
    input.routes.values(),
    input.forceGatewayWeb ?? false,
    input.sharedOrigins ?? new Set(),
  );
  function isBound(host: Y3ConnectHost, route: GatewayRoute) {
    return (
      host.routeId === route.routeId &&
      (host.publicBaseUrl === route.publicBaseUrl ||
        (host.publicBaseUrl === undefined && route.routeId === undefined))
    );
  }
  function tunnelFor(route: GatewayRoute) {
    const tunnel = live.get(route.environmentId);
    return tunnel && isUsable(tunnel) && (route.routeId === undefined || tunnel.scopedRoutes)
      ? tunnel
      : undefined;
  }
  const server = NodeHttp.createServer({
    headersTimeout: 15_000,
    requestTimeout: 300_000,
    maxHeaderSize: 16_384,
  });
  const wss = new NodeWS.WebSocketServer({ noServer: true, ...websocketLimits });
  let closed = false;

  function register(
    route: GatewayRoute,
    credential: string,
    ws: NodeWS.WebSocket,
    scopedRoutes: boolean,
  ) {
    const socket = transport(ws);
    const session = NodeHttp2.connect("http://y3-tunnel.invalid", {
      createConnection: () => socket,
      maxSessionMemory: 16,
    });
    const tunnel: Tunnel = {
      session,
      ws,
      scopedRoutes,
      retire,
      heartbeatDeadline: null,
      active: 0,
      pending: new Set(),
    };
    function retire() {
      if (live.get(route.environmentId) !== tunnel) return;
      live.delete(route.environmentId);
      clearInterval(timer);
      session.destroy();
      ws.terminate();
      for (const resume of tunnel.pending) resume();
    }
    // oxlint-disable-next-line effecttsgo/global-timers -- This native heartbeat closes with its HTTP/2 session.
    const timer = setInterval(() => {
      if (!isUsable(tunnel)) {
        retire();
        return;
      }
      if (tunnel.heartbeatDeadline !== null) return;
      // A reconnect can arrive after the deadline but before the next timer callback.
      tunnel.heartbeatDeadline = performance.now() + heartbeatMs;
      void input
        .authorize(credential)
        .then((current) => {
          if (
            current?.environmentId !== route.environmentId ||
            !isBound(current, route) ||
            !isUsable(tunnel)
          ) {
            retire();
            return;
          }
          session.ping((error) => {
            if (error || !isUsable(tunnel)) retire();
            else tunnel.heartbeatDeadline = null;
          });
        })
        .catch(retire);
    }, heartbeatMs);
    live.set(route.environmentId, tunnel);
    session.on("error", retire);
    session.once("close", retire);
    ws.once("close", retire);
  }

  async function acceptTunnel(
    req: NodeHttp.IncomingMessage,
    socket: NodeStream.Duplex,
    head: Buffer,
  ) {
    const protocol = req.headers["sec-websocket-protocol"]?.split(",").map((name) => name.trim());
    if (protocol?.length !== 1 || protocol[0] !== tunnelProtocol) {
      rejectUpgrade(socket, 400);
      return;
    }
    const credential = req.headers.authorization?.match(/^Bearer (\S+)$/iu)?.[1];
    if (!isHostToken(credential)) {
      rejectUpgrade(socket, 401);
      return;
    }
    const host = await input.authorize(credential);
    if (socket.destroyed || socket.writableEnded || closed) return;
    const route = host && allowedHosts.get(host.environmentId);
    if (!host || !route || !isBound(host, route)) {
      rejectUpgrade(socket, 401);
      return;
    }
    const existing = live.get(host.environmentId);
    if (existing) {
      if (isUsable(existing)) {
        rejectUpgrade(socket, 409);
        return;
      }
      existing.retire();
    }
    const advertised = req.headers["x-y3-connect-capabilities"];
    const scopedRoutes =
      typeof advertised === "string" &&
      advertised.split(",").some((capability) => capability.trim() === "scoped-routes");
    wss.handleUpgrade(req, socket, head, (ws) => register(route, credential, ws, scopedRoutes));
  }

  function reserve(tunnel: Tunnel | undefined) {
    if (!tunnel || !isUsable(tunnel) || tunnel.active >= maxActiveRequestsPerHost) return null;
    tunnel.active++;
    return {
      session: tunnel.session,
      release: () => {
        tunnel.active--;
        tunnel.pending.values().next().value?.();
      },
    };
  }

  const unavailable = (res: NodeHttp.ServerResponse) =>
    res.writeHead(503, { "cache-control": "no-store" }).end();

  function forwardRequest(
    tunnel: Tunnel | undefined,
    req: NodeHttp.IncomingMessage,
    res: NodeHttp.ServerResponse,
    route: ProxyRoute,
  ) {
    const slot = reserve(tunnel);
    if (slot) {
      proxyHttp(slot, req, res, route);
      return;
    }
    // Browser module preloads can exceed the tunnel's stream limit in a single burst.
    if (
      !tunnel ||
      !isUsable(tunnel) ||
      tunnel.pending.size >= maxPendingRequestsPerHost ||
      (req.method !== "GET" && req.method !== "HEAD") ||
      (req.headers["content-length"] && req.headers["content-length"] !== "0") ||
      req.headers["transfer-encoding"]
    ) {
      unavailable(res);
      return;
    }
    function cancel() {
      tunnel?.pending.delete(resume);
      res.off("close", cancel);
      clearTimeout(timeout);
    }
    function resume() {
      cancel();
      if (res.destroyed) return;
      const next = reserve(tunnel);
      if (next) proxyHttp(next, req, res, route);
      else unavailable(res);
    }
    // oxlint-disable-next-line effecttsgo/global-timers -- The queue deadline follows the native response lifecycle.
    const timeout = setTimeout(() => {
      cancel();
      unavailable(res);
    }, pendingRequestTimeoutMs).unref();
    res.once("close", cancel);
    tunnel.pending.add(resume);
  }

  const path = (req: NodeHttp.IncomingMessage) => req.url?.split("?", 1)[0];
  const isControlPath = (value: string) =>
    value === Y3_CONNECT_PATHS.descriptor || value.startsWith(Y3_CONNECT_PATHS.descriptor + "/");

  server.on("request", (req, res) => {
    stripPublicProxyClaims(req.headers);
    const pathname = path(req);
    if (pathname && isControlPath(pathname)) {
      input.control(req, res);
      return;
    }
    const selected = selector.select(req, false);
    if (!selected) {
      res.writeHead(404, { "cache-control": "no-store" }).end();
      return;
    }
    if (selected.kind === "web") {
      if (selected.scopedHost && !tunnelFor(selected.scopedHost)) unavailable(res);
      else void serveWeb(input.webDistDir, selected.asset, selected.origin, req, res);
      return;
    }
    forwardRequest(tunnelFor(selected.route.host), req, res, selected.route);
  });

  server.on("upgrade", (req, socket, head) => {
    stripPublicProxyClaims(req.headers);
    socket.on("error", () => socket.destroy());
    if (
      req.method !== "GET" ||
      req.headers.upgrade?.toLowerCase() !== "websocket" ||
      (req.headers["content-length"] && req.headers["content-length"] !== "0") ||
      req.headers["transfer-encoding"]
    ) {
      rejectUpgrade(socket, 400);
      return;
    }
    const pathname = path(req);
    if (req.url === Y3_CONNECT_PATHS.tunnel) {
      void acceptTunnel(req, socket, head).catch(() => rejectUpgrade(socket, 503));
      return;
    }
    const selected = pathname && !isControlPath(pathname) ? selector.select(req, true) : null;
    if (selected?.kind !== "proxy") {
      rejectUpgrade(socket, 404);
      return;
    }
    const slot = reserve(tunnelFor(selected.route.host));
    if (slot) proxyUpgrade(slot, req, socket, head, selected.route);
    else rejectUpgrade(socket, 503);
  });

  server.on("connection", (socket) => {
    acceptedSockets.add(socket);
    socket.once("close", () => acceptedSockets.delete(socket));
  });

  return {
    server,
    activate: (host: Y3ConnectHost) => {
      // A bind response can finish after a concurrent revocation commits.
      if (retired.has(host.environmentId) || allowedHosts.has(host.environmentId)) return;
      const route = toGatewayRoute(host);
      if (!route?.routeId) return;
      allowedHosts.set(route.environmentId, route);
      selector.add(route);
    },
    revoke: (environmentId: EnvironmentId) => {
      retired.add(environmentId);
      const route = allowedHosts.get(environmentId);
      if (route) selector.remove(route);
      allowedHosts.delete(environmentId);
      live.get(environmentId)?.retire();
    },
    isOnline: (environmentId: EnvironmentId) => {
      const route = allowedHosts.get(environmentId);
      return route !== undefined && tunnelFor(route) !== undefined;
    },
    close: () => {
      closed = true;
      for (const tunnel of live.values()) tunnel.retire();
      for (const socket of acceptedSockets) socket.destroy();
      wss.close();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
