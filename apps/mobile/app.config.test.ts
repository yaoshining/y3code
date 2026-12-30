import { afterEach, expect, it, vi } from "vite-plus/test";

// Do not read local env files or build credentials.
const { configEnv } = vi.hoisted(() => ({ configEnv: {} as Record<string, string> }));
vi.mock("../../scripts/lib/public-config.ts", () => ({ loadRepoEnv: () => configEnv }));

afterEach(() => {
  vi.unstubAllEnvs();
  for (const key of Object.keys(configEnv)) delete configEnv[key];
});

async function loadConfig(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
    configEnv[key] = value;
  }
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects unknown APP_VARIANT=%j", async (value) => {
  await expect(loadConfig({ APP_VARIANT: value })).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  ["development", ".dev", " Dev", "-dev"],
  ["preview", ".preview", " Preview", "-preview"],
  ["production", "", "", ""],
])("brands %s without changing existing app IDs or links", async (variant, id, label, link) => {
  const config = await loadConfig({ APP_VARIANT: variant });
  expect(config.name).toBe(`Y3 Code${label}`);
  expect(config.ios?.bundleIdentifier).toBe(`com.t3tools.t3code${id}`);
  expect(config.android?.package).toBe(`com.t3tools.t3code${id}`);
  expect(config.scheme).toBe(`y3code${link}`);
  expect(config.ios?.scheme).toEqual([`y3code${link}`, `t3code${link}`]);
  expect(config.android?.scheme).toEqual([`y3code${link}`, `t3code${link}`]);
  expect(config.ios?.infoPlist?.NSLocalNetworkUsageDescription).toContain("Allow Y3 Code");
  expect(config.plugins).toContainEqual([
    "expo-secure-store",
    { faceIDPermission: "Allow Y3 Code to use Face ID." },
  ]);
  expect(config.ios?.associatedDomains).toEqual([]);
  expect(config.extra?.hostedAppOrigin).toBeNull();
  expect(config.android?.intentFilters).toEqual([]);
  expect(config.updates).toMatchObject({ enabled: false });
  expect(config.updates?.url).toBeUndefined();
});

it("discards former upstream endpoints but accepts an independent hosted app", async () => {
  const retired = await loadConfig({
    T3CODE_RELAY_URL: "https://relay.t3.codes",
    T3CODE_HOSTED_APP_URL: "https://app.t3.codes",
    Y3CODE_EAS_PROJECT_ID: "d763fcb8-d37c-41ea-a773-b54a0ab4a454",
  });
  expect(retired.extra?.relay).toEqual({ url: null });
  expect(retired.updates?.enabled).toBe(false);
  expect(retired.ios?.associatedDomains).toEqual([]);
  expect(retired.extra?.hostedAppOrigin).toBeNull();

  for (const key of Object.keys(configEnv)) delete configEnv[key];
  const own = await loadConfig({ T3CODE_HOSTED_APP_URL: "https://code.example.com/welcome" });
  expect(own.extra?.hostedAppOrigin).toBe("https://code.example.com");
  expect(own.ios?.associatedDomains).toContain("applinks:code.example.com");
  expect(own.android?.intentFilters?.[0]?.data).toEqual([
    { scheme: "https", host: "code.example.com", pathPrefix: "/threads/" },
  ]);
});

it("keeps Personal Team builds independent of upstream signing and restricted capabilities", async () => {
  const config = await loadConfig({
    APP_VARIANT: "production",
    T3CODE_IOS_PERSONAL_TEAM: "1",
    T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID: "com.example.y3code.dev",
    T3CODE_APPLE_TEAM_ID: "OTHERTEAM1",
    T3CODE_HOSTED_APP_URL: "https://code.example.com",
    T3CODE_CLERK_PASSKEY_RP_DOMAINS: "code.example.com",
  });
  expect(config.ios?.bundleIdentifier).toBe("com.example.y3code.dev");
  expect(config.ios?.appleTeamId).toBeUndefined();
  expect(config.ios?.associatedDomains).toBeUndefined();
  expect(config.ios?.entitlements).toBeUndefined();
  expect(config.plugins).toContainEqual([
    "expo-notifications",
    expect.objectContaining({ enableRemoteNotifications: false }),
  ]);
  expect(config.extra?.iosPersonalTeamBuild).toBe(true);
});

it("preserves remote notifications and signing entitlements for non-Personal Team builds", async () => {
  const config = await loadConfig({ APP_VARIANT: "production" });
  expect(config.ios?.entitlements).toMatchObject({
    "keychain-access-groups": ["$(AppIdentifierPrefix)com.t3tools.t3code"],
  });
  expect(config.plugins).toContainEqual([
    "expo-notifications",
    expect.objectContaining({ enableRemoteNotifications: true }),
  ]);
});
