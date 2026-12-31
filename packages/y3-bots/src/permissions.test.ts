import { describe, expect, it } from "vite-plus/test";
import { BotProviderCapabilities } from "@t3tools/contracts/botProviderCapabilities";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as Schema from "effect/Schema";
import {
  BOT_PROPOSAL_TOOL_NAMES,
  effectiveBotPermissions,
  hasBotProposalToolGrant,
  evaluateBotProviderCapability,
  type BotPermissionInput,
} from "./permissions.ts";

const capabilities = {
  readOnlySandbox: "supported",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
} as const;
const provider = {
  enabled: true,
  installed: true,
  status: "ready",
  driver: ProviderDriverKind.make("codey"),
  auth: { status: "authenticated" },
  models: [{ slug: "test", name: "Test", isCustom: false, capabilities: null }],
} as const;
const admission = { provider, model: "test", ceiling: "read-only", capabilities } as const;

it.each(BOT_PROPOSAL_TOOL_NAMES)("requires the exact grant for %s", (name) => {
  expect(hasBotProposalToolGrant(name, ["t3-code", "t3-code/*", name])).toBe(false);
  expect(hasBotProposalToolGrant(name, [`t3-code/${name}`])).toBe(true);
  expect(hasBotProposalToolGrant("other_tool", ["t3-code/other_tool"])).toBe(false);
});

describe("Bot provider capability admission", () => {
  it.each([
    [{ provider: undefined, capabilities: undefined }, "provider_unavailable"],
    [{ provider: { ...provider, enabled: false }, model: "missing" }, "provider_unavailable"],
    [{ provider: { ...provider, installed: false } }, "provider_unavailable"],
    [{ provider: { ...provider, status: "error" } }, "provider_unavailable"],
    [{ model: "missing", capabilities: undefined }, "model_unavailable"],
    [
      { capabilities: { ...capabilities, authState: "unauthenticated" } },
      "provider_unauthenticated",
    ],
    [{ capabilities: { ...capabilities, authState: "network_error" } }, "provider_network_error"],
    [{ capabilities: { ...capabilities, authState: "authenticated" } }, "supported"],
    [{ capabilities: { ...capabilities, authState: "unknown" } }, "capability_unknown"],
    [
      {
        provider: { ...provider, status: "error", auth: { status: "unauthenticated" }, models: [] },
      },
      "provider_unauthenticated",
    ],
    [
      {
        provider: {
          ...provider,
          driver: ProviderDriverKind.make("codex"),
          auth: { status: "unauthenticated" },
        },
        capabilities: { ...capabilities, mcpIsolation: "unsupported", authState: "network_error" },
      },
      "provider_network_error",
    ],
    [
      {
        provider: { ...provider, status: "error", auth: { status: "unauthenticated" } },
        capabilities: {
          readOnlySandbox: "unknown",
          mcpIsolation: "unsupported",
          skillsIsolation: "unsupported",
          reasons: ["codey_strict_bot_upgrade_required"],
        },
      },
      "provider_unauthenticated",
    ],
    [
      {
        capabilities: {
          readOnlySandbox: "unavailable",
          mcpIsolation: "unsupported",
          skillsIsolation: "unsupported",
        },
      },
      "sandbox_unavailable",
    ],
    [
      {
        capabilities: {
          ...capabilities,
          mcpIsolation: "unsupported",
          skillsIsolation: "unsupported",
        },
      },
      "bot_mcp_isolation_unsupported",
    ],
    [
      {
        capabilities: { ...capabilities, skillsIsolation: "unsupported" },
        externalMcpRequested: true,
      },
      "bot_skills_isolation_unsupported",
    ],
    [
      { externalMcpRequested: true, gatewayAvailable: false, ceiling: "auto" },
      "bot_mcp_gateway_unavailable",
    ],
    [
      { externalMcpRequested: true, gatewayAvailable: true, ceiling: "approval-required" },
      "non_readonly_unsupported",
    ],
    [
      {
        capabilities: {
          readOnlySandbox: "unknown",
          mcpIsolation: "unsupported",
          skillsIsolation: "unknown",
        },
      },
      "bot_mcp_isolation_unsupported",
    ],
    [{ capabilities: undefined }, "capability_unknown"],
    [{ capabilities: { readOnlySandbox: "unknown" } }, "capability_unknown"],
    [
      { capabilities: { readOnlySandbox: "supported", skillsIsolation: "allowlist_only" } },
      "capability_unknown",
    ],
    [
      { capabilities: { readOnlySandbox: "supported", mcpIsolation: "gateway_only" } },
      "capability_unknown",
    ],
    [{ capabilities: { ...capabilities, mcpIsolation: "unknown" } }, "capability_unknown"],
    [{ capabilities: { ...capabilities, skillsIsolation: "unknown" } }, "capability_unknown"],
    [{ externalMcpRequested: true, gatewayAvailable: true }, "supported"],
    [{}, "supported"],
  ] satisfies ReadonlyArray<
    readonly [Partial<Parameters<typeof evaluateBotProviderCapability>[0]>, string]
  >)("evaluates %o as %s", (override, expected) =>
    expect(evaluateBotProviderCapability({ ...admission, ...override })).toBe(expected),
  );
});

const strictWritable = {
  protocolVersion: 2,
  sandbox: "workspace-write",
  backend: "darwin-seatbelt",
  approval: "acp_request_permission_once",
  approvalTools: ["edit", "write", "bash", "mcp"],
  workerNetwork: "deny",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
  status: "supported",
  runtimeModes: ["approval-required"],
  reasons: [],
} as const;

it("preserves legacy capability decoding and fails closed unless the writable lane is verified", () => {
  const decode = Schema.decodeUnknownSync(BotProviderCapabilities);
  expect(decode(capabilities)).toEqual(capabilities);
  const writable = decode({ ...capabilities, strictWritable });
  const check = (override: Partial<Parameters<typeof evaluateBotProviderCapability>[0]>) =>
    evaluateBotProviderCapability({
      ...admission,
      capabilities: writable,
      ceiling: "approval-required",
      gatewayAvailable: true,
      ...override,
    });
  expect(check({})).toBe("supported");
  expect(check({ ceiling: "read-only" })).toBe("supported");
  expect(check({ capabilities })).toBe("non_readonly_unsupported");
  expect(
    check({ capabilities: { ...capabilities, reasons: ["codey_strict_bot_upgrade_required"] } }),
  ).toBe("codey_strict_bot_upgrade_required");
  expect(check({ gatewayAvailable: false })).toBe("bot_mcp_gateway_unavailable");
  expect(check({ provider: { ...provider, auth: { status: "unknown" } } })).toBe(
    "capability_unknown",
  );
  expect(check({ capabilities: { ...writable, authState: "unauthenticated" } })).toBe(
    "provider_unauthenticated",
  );
  expect(check({ capabilities: { ...writable, authState: "network_error" } })).toBe(
    "provider_network_error",
  );
  expect(
    check({
      capabilities: {
        ...writable,
        strictWritable: {
          ...strictWritable,
          status: "unavailable",
          runtimeModes: [],
          reasons: ["writable_sandbox_preflight_failed"],
        },
      },
    }),
  ).toBe("writable_sandbox_unavailable");
  const neitherSandbox = {
    ...writable,
    readOnlySandbox: "unavailable",
    strictWritable: {
      ...strictWritable,
      status: "unavailable",
      runtimeModes: [],
      reasons: ["writable_sandbox_preflight_failed"],
    },
  } as const;
  expect(check({ capabilities: neitherSandbox })).toBe("sandbox_unavailable");
  expect(check({ capabilities: neitherSandbox, ceiling: "read-only" })).toBe("sandbox_unavailable");
  for (const mode of ["auto-accept-edits", "auto", "full-access"] as const) {
    expect(check({ ceiling: mode })).toBe("runtime_mode_unsupported");
    expect(check({ requestedCeiling: mode })).toBe("runtime_mode_unsupported");
  }
  for (const [field, malformed] of Object.entries({
    protocolVersion: 3,
    sandbox: "none",
    backend: "unknown",
    approval: "always",
    approvalTools: [],
    workerNetwork: "allow",
    mcpIsolation: "unknown",
    skillsIsolation: undefined,
    status: "unknown",
    runtimeModes: [],
    reasons: ["preflight_failed"],
  })) {
    const invalid = { ...capabilities, strictWritable: { ...strictWritable, [field]: malformed } };
    expect(check({ capabilities: invalid })).toBe("capability_unknown");
    expect(check({ capabilities: invalid, ceiling: "read-only" })).toBe("supported");
  }
});

it("requires both requested and effective Codey v3 modes to be advertised", () => {
  const strictPermissions = {
    ...strictWritable,
    protocolVersion: 3,
    approval: "bounded_permission_modes",
    permissionSemantics: "workspace_bound",
    runtimeModes: ["auto"],
  } as const;
  const check = (override: Partial<Parameters<typeof evaluateBotProviderCapability>[0]> = {}) =>
    evaluateBotProviderCapability({
      ...admission,
      capabilities: { ...capabilities, strictPermissions, strictWritable },
      ceiling: "auto",
      gatewayAvailable: true,
      ...override,
    });
  expect(check()).toBe("supported");
  expect(check({ ceiling: "approval-required" })).toBe("runtime_mode_unsupported");
  expect(check({ ceiling: "approval-required", requestedCeiling: "auto" })).toBe(
    "runtime_mode_unsupported",
  );
  expect(check({ requestedCeiling: "full-access" })).toBe("runtime_mode_unsupported");
  expect(check({ ceiling: "read-only", gatewayAvailable: false })).toBe("supported");
  expect(check({ gatewayAvailable: false })).toBe("bot_mcp_gateway_unavailable");
});

const baseline = {
  host: {
    ceiling: "auto",
    tools: { skills: ["review", "build", "only-host"], mcpServers: ["docs", "git"] },
  },
  workspace: {
    mode: "project",
    policy: {
      ceiling: "auto-accept-edits",
      tools: { skills: ["review", "build"], mcpServers: ["docs", "git"] },
    },
  },
  bot: {
    ceiling: "full-access",
    tools: { skills: ["build", "review", "only-bot"], mcpServers: ["docs"] },
  },
  chat: {
    runtimeMode: "approval-required",
    ceiling: "auto",
    tools: { skills: ["review"], mcpServers: ["docs", "git"] },
  },
  execution: { kind: "interactive" },
} as const satisfies BotPermissionInput;

describe("Bot permission ceilings", () => {
  it("narrows runtime and intersects exact skills and MCP IDs at every layer", () => {
    expect(effectiveBotPermissions(baseline)).toEqual({
      ceiling: "approval-required",
      runtimeMode: "approval-required",
      readOnly: false,
      tools: { skills: ["review"], mcpServers: ["docs"] },
    });
    expect(
      effectiveBotPermissions({ ...baseline, chat: { ...baseline.chat, runtimeMode: "auto" } })
        .ceiling,
    ).toBe("auto-accept-edits");
  });

  it("fails closed for an unknown project policy, and does not treat approval-mode as read-only", () => {
    const expected = {
      ceiling: "read-only",
      runtimeMode: "approval-required",
      readOnly: true,
      tools: { skills: [], mcpServers: [] },
    };
    expect(effectiveBotPermissions({ ...baseline, workspace: { mode: "project" } })).toEqual(
      expected,
    );
    expect(
      effectiveBotPermissions({
        workspace: { mode: "isolated" },
        execution: { kind: "interactive" },
      }),
    ).toEqual(expected);
  });

  it("never broadens a run's authorization at autonomous dispatch or human takeover", () => {
    const constrained = {
      ceiling: "approval-required",
      tools: { skills: [], mcpServers: ["docs"] },
    } as const;
    const relaxed = { ...baseline, chat: { ...baseline.chat, runtimeMode: "auto" } } as const;
    const autonomous = effectiveBotPermissions({
      ...relaxed,
      execution: { kind: "autonomous", authorized: constrained },
    });
    expect(autonomous).toMatchObject({
      ceiling: "approval-required",
      tools: { skills: [], mcpServers: ["docs"] },
    });
    const takeover = effectiveBotPermissions({
      ...relaxed,
      execution: { kind: "takeover", previous: autonomous },
    });
    expect(takeover).toEqual(autonomous);
  });
});
