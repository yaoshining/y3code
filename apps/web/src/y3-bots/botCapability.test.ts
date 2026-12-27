import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { mSource } from "gt-react";
import { expect, it } from "vite-plus/test";
import { botCapabilityMessage, botCapabilityResult } from "./botCapability";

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
