import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";
import {
  botCapabilityMessage,
  botCapabilityResult,
  botHomeCapabilityResult,
  botHostAccessSupport,
} from "./botCapability";

const provider = {
  instanceId: ProviderInstanceId.make("fixture"),
  driver: ProviderDriverKind.make("codey"),
  enabled: true,
  installed: true,
  status: "ready",
  version: null,
  checkedAt: "2026-01-01T00:00:00.000Z",
  skills: [],
  slashCommands: [],
  auth: { status: "authenticated" },
  models: [{ slug: "fixture", name: "Fixture", isCustom: false, capabilities: null }],
} satisfies ServerProvider;

it("requires the strict v4 attestation instead of accepting a generic host access hint", () => {
  const legacy = {
    ...provider,
    botCapabilities: {
      readOnlySandbox: "supported",
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
      hostAccess: "supported",
    },
  } satisfies ServerProvider;
  expect(botHostAccessSupport(legacy)).toBe("unsupported");
  expect(botHostAccessSupport({ ...provider, driver: ProviderDriverKind.make("codex") })).toBe(
    "unsupported",
  );
  expect(botHostAccessSupport(provider)).toBe("not_probed");
  expect(
    botHostAccessSupport({
      ...legacy,
      botCapabilities: { ...legacy.botCapabilities, readOnlySandbox: "unknown" },
    }),
  ).toBe("probe_failed");
});

it("chooses the Home lane before checking capabilities", () => {
  const workspaceV3 = {
    ...provider,
    botCapabilities: {
      readOnlySandbox: "supported",
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
      strictPermissions: {
        protocolVersion: 3,
        sandbox: "workspace-write",
        backend: "darwin-seatbelt",
        approval: "bounded_permission_modes",
        approvalTools: ["edit", "write", "bash", "mcp"],
        mcpIsolation: "gateway_only",
        skillsIsolation: "allowlist_only",
        workerNetwork: "deny",
        permissionSemantics: "workspace_bound",
        status: "supported",
        runtimeModes: ["full-access"],
        reasons: [],
      },
    },
  } satisfies ServerProvider;
  const hostV4 = {
    ...workspaceV3,
    botCapabilities: {
      ...workspaceV3.botCapabilities,
      strictHostAccess: {
        protocolVersion: 4,
        accessScope: "host",
        status: "supported",
        platform: "darwin",
        backend: "darwin-host-managed",
        permissionSemantics: "host_full_access",
        mcpIsolation: "gateway_only",
        skillsIsolation: "allowlist_only",
        runtimeModes: ["full-access"],
        hostNetwork: "allow",
        localDevices: "allow",
        reasons: [],
      },
    },
  } satisfies ServerProvider;
  const check = (candidate: ServerProvider, plan: boolean, accessScope: "host" | "workspace") =>
    botHomeCapabilityResult(
      [candidate],
      { providerInstanceId: provider.instanceId, model: "fixture" },
      "full-access",
      [],
      true,
      { plan, accessScope },
    );
  expect(check(workspaceV3, false, "workspace")).toBe("supported");
  expect(check(workspaceV3, false, "host")).toBe("host_access_unsupported");
  expect(check(workspaceV3, true, "host")).toBe("supported");
  expect(check(hostV4, false, "host")).toBe("supported");
  expect(check(provider, false, "host")).toBe("capability_unknown");
});

function recovery(
  botCapabilities: ServerProvider["botCapabilities"],
  auth: ServerProvider["auth"] = provider.auth,
) {
  const reason = botCapabilityResult(
    [{ ...provider, auth, ...(botCapabilities ? { botCapabilities } : {}) }],
    { providerInstanceId: provider.instanceId, model: "fixture" },
    "approval-required",
    [],
    true,
  );
  return reason === "supported" ? null : botCapabilityMessage(mSource, reason, provider.driver);
}

it("guides an old Codey instance through sign-in before showing the upgrade instructions", () => {
  const old = {
    readOnlySandbox: "unknown",
    mcpIsolation: "unsupported",
    skillsIsolation: "unsupported",
    reasons: ["codey_strict_bot_upgrade_required"],
  } as const;
  expect(recovery(old, { status: "unauthenticated" })).toMatch(/^Sign in to the provider/);
  expect(recovery(old)).toContain(
    "use the prebuilt installer from the official Codey GitHub Release (https://github.com/yaoshining/codey/releases/latest",
  );
});

it("does not recommend a read-only Bot if both sandboxes failed to verify", () => {
  const unavailable = {
    readOnlySandbox: "unavailable",
    mcpIsolation: "gateway_only",
    skillsIsolation: "allowlist_only",
    strictWritable: {
      protocolVersion: 2,
      sandbox: "workspace-write",
      backend: "darwin-seatbelt",
      approval: "acp_request_permission_once",
      approvalTools: ["edit", "write", "bash", "mcp"],
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
      workerNetwork: "deny",
      status: "unavailable",
      runtimeModes: [],
      reasons: ["writable_sandbox_preflight_failed"],
    },
  } as const;
  expect(recovery(unavailable)).toMatch(/^The strict read-only sandbox is unavailable/);
  expect(recovery(unavailable)).not.toContain("Use a read-only Bot");
  expect(recovery({ ...unavailable, readOnlySandbox: "supported" })).toContain(
    "Use a read-only Bot",
  );
});
