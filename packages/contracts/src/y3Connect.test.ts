import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { EnvironmentId } from "./baseSchemas.ts";
import {
  formatY3ConnectEnrollmentLink,
  formatY3ConnectPublicBaseUrl,
  generateY3ConnectRouteId,
  parseY3ConnectEnrollmentLink,
  parseY3ConnectPath,
  parseY3ConnectPublicBaseUrl,
  parseY3ConnectUrl,
  Y3ConnectHost,
  Y3ConnectRouteId,
  Y3ConnectState,
} from "./y3Connect.ts";

const origin = "https://code.example.com";

it("accepts only canonical route IDs", () => {
  const isRouteId = Schema.is(Y3ConnectRouteId);
  for (const valid of ["a", "0", "mac-studio", "win--desktop", "a".repeat(64)]) {
    expect(isRouteId(valid)).toBe(true);
  }
  for (const invalid of [
    "",
    "Mac",
    "a.b",
    "a/b",
    "a\\b",
    "%61bc",
    "a b",
    "a\n",
    "-a",
    "a-",
    "a".repeat(65),
  ]) {
    expect(isRouteId(invalid)).toBe(false);
  }
  expect(generateY3ConnectRouteId()).toMatch(/^[0-9a-f]{32}$/u);
});

describe("Y3 Connect public base URLs", () => {
  it("normalizes only the HTTPS origin and its optional explicit scope", () => {
    expect(parseY3ConnectPublicBaseUrl(`${origin}/`)).toEqual({
      kind: "root",
      origin,
      basePath: "",
      baseUrl: origin,
      relativePath: "/",
    });
    expect(parseY3ConnectPublicBaseUrl("https://CODE.example.com:443/e/mac-studio/")).toEqual({
      kind: "scoped",
      origin,
      routeId: "mac-studio",
      basePath: "/e/mac-studio",
      baseUrl: `${origin}/e/mac-studio`,
      relativePath: "/",
    });
    expect(formatY3ConnectPublicBaseUrl(`${origin}/`, "win-desktop")).toBe(
      `${origin}/e/win-desktop`,
    );
    expect(formatY3ConnectPublicBaseUrl(origin)).toBe(origin);
    expect(() => formatY3ConnectPublicBaseUrl(origin, "a/b")).toThrow(/route ID/);
  });

  it.each([
    "/pair",
    "/api/auth/session",
    "/ws",
    "/connect-agent",
    "/foo/bar",
    "/e/a/b",
    "/e/a/pair?code=xyz",
    "/e/a?",
    "/#",
    "/path/..",
    "/e/..",
  ])("rejects %s as a configured public base", (path) => {
    expect(parseY3ConnectPublicBaseUrl(`${origin}${path}`)).toBeNull();
  });

  it("rejects insecure schemes and URL credentials", () => {
    expect(parseY3ConnectPublicBaseUrl("http://code.example.com/e/mac-studio")).toBeNull();
    expect(
      parseY3ConnectPublicBaseUrl("https://user:pass@code.example.com/e/mac-studio"),
    ).toBeNull();
  });
});

describe("Y3 Connect pathname splitting", () => {
  it("keeps the scope distinct from the relative route", () => {
    expect(parseY3ConnectUrl(`${origin}/e/abc123/pair?code=xyz`).path).toEqual({
      kind: "scoped",
      routeId: "abc123",
      basePath: "/e/abc123",
      relativePath: "/pair",
    });
    expect(parseY3ConnectUrl(`${origin}/pair?code=xyz`).path).toEqual({
      kind: "root",
      basePath: "",
      relativePath: "/pair",
    });
    expect(parseY3ConnectPath("/e/a/b")).toMatchObject({ routeId: "a", relativePath: "/b" });
  });

  it.each([
    "/e",
    "/e/",
    "/e/INVALID_UPPER/pair",
    "/e/%61bc/pair",
    "/e/abc%2fdef/pair",
    "/e/a /pair",
    "/e/a\t/pair",
    "/e/a ",
    "/e//a/pair",
    "/e/a//pair",
    "/e/a/%2e%2e/another/pair",
    "/e/../pair",
    "/e\\a\\pair",
    "/%65/a/pair",
    "/e%2fa/pair",
    "//e/a/pair",
    "/path/../e/a/pair",
  ])("does not fall back to root for malformed or rewritten paths: %s", (path) => {
    expect(parseY3ConnectUrl(`${origin}${path}`).path.kind).toBe("invalid");
  });
});

it("round-trips a paste-only enrollment with exactly one scoped HTTPS assignment", () => {
  const input = {
    environmentId: EnvironmentId.make("machine-1"),
    publicBaseUrl: `${origin}/e/mac-studio`,
    bindingCode: "a".repeat(32),
  };
  const link = formatY3ConnectEnrollmentLink(input);
  expect(parseY3ConnectEnrollmentLink(` ${link}\n`)).toEqual({ ...input, serverOrigin: origin });
  for (const invalid of [
    `${link}&route=${encodeURIComponent(`${origin}/e/another`)}`,
    link.replace("/v1#", "/v2#"),
    link.replace("/v1#", "/v1?code=abc#"),
    link.replace("environment=machine-1", "environment=machine%1B1"),
    formatY3ConnectEnrollmentLink({ ...input, publicBaseUrl: `${origin}/e/mac-studio/pair` }),
    formatY3ConnectEnrollmentLink({
      ...input,
      publicBaseUrl: "http://code.example.com/e/mac-studio",
    }),
    formatY3ConnectEnrollmentLink({
      ...input,
      publicBaseUrl: "https://name@code.example.com/e/mac-studio",
    }),
    `${origin}/e/mac-studio/pair#token=${input.bindingCode}`,
  ])
    expect(parseY3ConnectEnrollmentLink(invalid)).toBeNull();
});

it("keeps legacy bindings and desktop status readable without route metadata", () => {
  const host = { environmentId: "environment-1" };
  const state = { ...host, serverOrigin: origin, enabled: true, online: false, problem: null };
  const decodeHost = Schema.decodeUnknownSync(Y3ConnectHost);
  const decodeState = Schema.decodeUnknownSync(Y3ConnectState);
  expect(decodeHost(host)).toEqual(host);
  expect(decodeState(state)).toEqual(state);

  const scoped = { routeId: "mac-studio", publicBaseUrl: `${origin}/e/mac-studio` };
  expect(decodeHost({ ...host, ...scoped })).toEqual({ ...host, ...scoped });
  expect(decodeState({ ...state, ...scoped })).toEqual({ ...state, ...scoped });
  expect(() => decodeHost({ ...host, routeId: "%61bc" })).toThrow();
  expect(() => decodeHost({ ...host, publicBaseUrl: `${origin}/e/a/b` })).toThrow();
});
