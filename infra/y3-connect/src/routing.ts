import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  parseY3ConnectPath,
  parseY3ConnectPublicBaseUrl,
  type Y3ConnectHost,
  type Y3ConnectRouteId,
} from "@t3tools/contracts/y3Connect";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- The native listener shares this selector for HTTP and upgrades.
import type * as NodeHttp from "node:http";

export interface GatewayRoute {
  readonly environmentId: EnvironmentId;
  readonly origin: URL;
  readonly publicBaseUrl: string;
  readonly routeId?: Y3ConnectRouteId;
}

export function toGatewayRoute(host: Y3ConnectHost): GatewayRoute | undefined {
  const base = host.publicBaseUrl && parseY3ConnectPublicBaseUrl(host.publicBaseUrl);
  if (!base || host.routeId !== (base.kind === "scoped" ? base.routeId : undefined)) return;
  return { ...host, publicBaseUrl: base.baseUrl, origin: new URL(base.origin) };
}

export interface ProxyRoute {
  readonly host: GatewayRoute;
  readonly target: string;
  readonly pathname: string;
  readonly shared: boolean;
}

type Selection =
  | { readonly kind: "proxy"; readonly route: ProxyRoute }
  | {
      readonly kind: "web";
      readonly origin: URL;
      readonly asset: string;
      readonly scopedHost?: GatewayRoute;
    }
  | null;

interface Domain {
  readonly origin: URL;
  readonly scoped: Map<Y3ConnectRouteId, GatewayRoute>;
  root?: GatewayRoute;
}

const webPrefix = "/__y3-web/";
const oauthDiscovery = /^(\/\.well-known\/oauth-[^/]+)(\/.*)$/iu;
const encodedSeparators = /%2f|%5c/giu;
const dotSegments = /\/(?:\.|%2e){1,2}(?=\/|$)/iu;
const namespace = (path: string, prefix: string) =>
  path === prefix || path.startsWith(`${prefix}/`);
const isUpstreamPath = (path: string) =>
  [
    "/api",
    "/ws",
    "/mcp",
    "/oauth",
    "/.well-known",
    "/attachments",
    "/v1",
    "/assets",
    "/__y3-web",
  ].some((prefix) => namespace(path, prefix));
const isNavigation = (req: NodeHttp.IncomingMessage, pathname: string) =>
  (req.method === "GET" || req.method === "HEAD") &&
  (pathname === "/" ||
    pathname === "/pair" ||
    pathname === "/connect-agent" ||
    (!isUpstreamPath(pathname) &&
      (req.headers["sec-fetch-mode"] === "navigate" || req.headers.accept?.includes("text/html"))));

function isReserved(pathname: string) {
  const discovery = oauthDiscovery.exec(pathname);
  return (
    namespace(pathname, "/__y3-web") ||
    parseY3ConnectPath(pathname).kind !== "root" ||
    (discovery !== null && parseY3ConnectPath(discovery[2]!).kind !== "root")
  );
}

export function makeRouteSelector(
  routes: Iterable<GatewayRoute>,
  forceGatewayWeb: boolean,
  sharedOrigins: ReadonlySet<string>,
) {
  const domains = new Map<string, Domain>();
  function domainFor(origin: URL) {
    let domain = domains.get(origin.host);
    if (!domain) {
      domain = { origin, scoped: new Map() };
      domains.set(origin.host, domain);
    }
    return domain;
  }
  const add = (route: GatewayRoute) => {
    const domain = domainFor(route.origin);
    if (route.routeId === undefined) domain.root = route;
    else domain.scoped.set(route.routeId, route);
  };
  const remove = (route: GatewayRoute) => {
    if (route.routeId !== undefined) domains.get(route.origin.host)?.scoped.delete(route.routeId);
  };
  for (const origin of sharedOrigins) domainFor(new URL(origin));
  for (const route of routes) add(route);

  const select = (req: NodeHttp.IncomingMessage, upgrade: boolean): Selection => {
    const domain = req.headers.host && domains.get(req.headers.host.toLowerCase());
    const target = req.url;
    if (!domain || !target?.startsWith("/") || target.startsWith("//")) return null;
    const query = target.indexOf("?");
    const path = query === -1 ? target : target.slice(0, query);
    const suffix = query === -1 ? "" : target.slice(query);
    const shared =
      forceGatewayWeb || sharedOrigins.has(domain.origin.origin) || domain.scoped.size > 0;
    const normalized = path
      .replace(encodedSeparators, "/")
      .replaceAll("\\", "/")
      .replace(/\/{2,}/gu, "/");
    const decoded = normalized.replace(/%([\da-f]{2})/giu, (encoded, hex: string) => {
      const char = String.fromCharCode(Number.parseInt(hex, 16));
      return /[\w.-]/u.test(char) ? char : encoded;
    });
    if (normalized !== path || dotSegments.test(decoded)) {
      const resolved = new URL(`https://route.invalid${decoded}`).pathname;
      if (shared || isReserved(path) || isReserved(decoded) || isReserved(resolved)) return null;
    }
    if (!isReserved(path) && decoded !== path && isReserved(decoded)) return null;

    if (namespace(path, "/__y3-web")) {
      return upgrade ||
        !path.startsWith(webPrefix) ||
        (req.method !== "GET" && req.method !== "HEAD")
        ? null
        : { kind: "web", origin: domain.origin, asset: path.slice(webPrefix.length) };
    }

    const discovery = oauthDiscovery.exec(path);
    const discoveryPath = discovery && parseY3ConnectPath(discovery[2]!);
    if (discoveryPath && discoveryPath.kind !== "root") {
      if (discoveryPath.kind !== "scoped" || upgrade) return null;
      const host = domain.scoped.get(discoveryPath.routeId);
      const pathname = discovery[1]!;
      const relativePath = discoveryPath.relativePath;
      if (
        !host ||
        !(
          (pathname === "/.well-known/oauth-protected-resource" && relativePath === "/mcp") ||
          (pathname === "/.well-known/oauth-authorization-server" &&
            discovery[2] === discoveryPath.basePath)
        )
      )
        return null;
      return { kind: "proxy", route: { host, pathname, target: pathname + suffix, shared } };
    }

    const parsed = parseY3ConnectPath(path);
    if (parsed.kind === "invalid") return null;
    const host = parsed.kind === "scoped" ? domain.scoped.get(parsed.routeId) : domain.root;
    if (parsed.kind === "scoped" && !host) return null;
    const pathname = parsed.relativePath;
    if (shared && !upgrade && isNavigation(req, pathname)) {
      return {
        kind: "web",
        origin: domain.origin,
        asset: "index.html",
        ...(parsed.kind === "scoped" && host ? { scopedHost: host } : {}),
      };
    }
    if (!host) return null;
    return { kind: "proxy", route: { host, pathname, target: pathname + suffix, shared } };
  };
  return { select, add, remove };
}
