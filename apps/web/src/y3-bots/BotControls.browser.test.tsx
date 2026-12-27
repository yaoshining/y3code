import {
  type BotPermissionCeiling,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { BotPermissionSelect, BotRuntimeFields } from "./BotControls";
import { botCapabilityResult } from "./botCapability";

const provider = {
  instanceId: ProviderInstanceId.make("fixture-codey"),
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
const selection = { providerInstanceId: provider.instanceId, model: "fixture" };
const verified = {
  readOnlySandbox: "supported",
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
} as const;

it("renders distinct Chinese Bot capability warnings and clears them only for a verified lane", async () => {
  const runtime = (
    botCapabilities: ServerProvider["botCapabilities"],
    gateway = true,
    ceiling: BotPermissionCeiling = "read-only",
    auth: ServerProvider["auth"] = provider.auth,
  ) => {
    const providers =
      botCapabilities === undefined ? [provider] : [{ ...provider, botCapabilities, auth }];
    return (
      <BotRuntimeFields
        environmentId={EnvironmentId.make("fixture")}
        providers={providers}
        selection={selection}
        onChange={() => {}}
        capability={botCapabilityResult(providers, selection, ceiling, ["review"], gateway)}
      />
    );
  };
  await using screen = await render(runtime(undefined), { locale: "zh" });
  const warning = screen.getByRole("alert");
  await expect.element(warning.getByText("无法验证严格隔离能力。", { exact: true })).toBeVisible();
  const oldCodey = {
    readOnlySandbox: "unknown",
    mcpIsolation: "unsupported",
    skillsIsolation: "unsupported",
    reasons: ["codey_strict_bot_upgrade_required"],
  } as const;
  await screen.rerender(
    runtime(oldCodey, true, "approval-required", { status: "unauthenticated" }),
  );
  await expect
    .element(warning.getByText("请在 Bot 主机上登录提供方，然后刷新其状态。", { exact: true }))
    .toBeVisible();
  await screen.rerender(runtime(oldCodey));
  await expect
    .element(
      warning.getByText(
        '当前 Codey 二进制文件不支持 Bot 严格模式所需的 ACP v1（Codey PR #91+）。请在装有 Node.js 22.19 或更高版本的 macOS 主机上，检出包含 PR #91 的已审查 Codey 提交，并在该目录中运行官方安装脚本：bash codey/install.sh "$(git rev-parse HEAD)"。然后运行 codey acp --probe-bot-capabilities，确认输出包含 protocolVersion: 1，再刷新 Codey 提供方状态。',
        { exact: true },
      ),
    )
    .toBeVisible();
  await screen.rerender(
    runtime({
      ...verified,
      readOnlySandbox: "unavailable",
      reasons: ["sandbox_preflight_failed"],
    }),
  );
  await expect
    .element(
      warning.getByText("严格只读沙箱不可用。请检查 Bot 主机上的沙箱，然后刷新提供方状态。", {
        exact: true,
      }),
    )
    .toBeVisible();
  await screen.rerender(runtime({ ...verified, mcpIsolation: "unsupported" }));
  await expect
    .element(warning.getByText("此提供方版本尚未支持 Bot MCP 隔离。", { exact: true }))
    .toBeVisible();
  await screen.rerender(runtime({ ...verified, skillsIsolation: "unsupported" }));
  await expect
    .element(warning.getByText("此提供方版本尚未支持 Bot Skills 隔离。", { exact: true }))
    .toBeVisible();
  await screen.rerender(runtime(verified, false));
  await expect.element(warning.getByText("Bot MCP 网关不可用。", { exact: true })).toBeVisible();
  await screen.rerender(runtime(verified));
  await expect.element(warning).not.toBeInTheDocument();
  await screen.rerender(runtime(verified, true, "approval-required"));
  await expect
    .element(
      warning.getByText(
        "此版本的 Codey 仅支持只读 Bot 会话。要使用「需要审批」，请升级至支持 Bot 严格模式 v2 的 Codey 版本。",
        { exact: true },
      ),
    )
    .toBeVisible();
  const v2 = {
    ...verified,
    strictWritable: {
      protocolVersion: 2,
      sandbox: "workspace-write",
      backend: "darwin-seatbelt",
      approval: "acp_request_permission_once",
      approvalTools: ["edit", "write", "bash", "mcp"],
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
      workerNetwork: "deny",
      status: "supported",
      runtimeModes: ["approval-required"],
      reasons: [],
    },
  } as const;
  await screen.rerender(runtime(v2, true, "approval-required"));
  await expect.element(warning).not.toBeInTheDocument();
  await screen.rerender(runtime(v2, true, "full-access"));
  await expect
    .element(warning.getByText("此 Codey 版本不支持所选的 Bot 权限级别。", { exact: true }))
    .toBeVisible();
  const noWritable = {
    ...v2,
    strictWritable: {
      ...v2.strictWritable,
      status: "unavailable",
      runtimeModes: [],
      reasons: ["writable_sandbox_preflight_failed"],
    },
  } as const;
  await screen.rerender(runtime(noWritable, true, "approval-required"));
  await expect
    .element(
      warning.getByText(
        "Codey 未能在此主机上验证可写沙箱。请使用只读 Bot，或检查 Codey 沙箱后刷新提供方状态。",
        { exact: true },
      ),
    )
    .toBeVisible();
  await screen.rerender(
    runtime({ ...noWritable, readOnlySandbox: "unavailable" }, true, "approval-required"),
  );
  await expect
    .element(
      warning.getByText("严格只读沙箱不可用。请检查 Bot 主机上的沙箱，然后刷新提供方状态。", {
        exact: true,
      }),
    )
    .toBeVisible();
  await expect
    .element(warning.getByText("请使用只读 Bot", { exact: false }))
    .not.toBeInTheDocument();
});

const writable = {
  sandbox: "workspace-write",
  backend: "darwin-seatbelt",
  approvalTools: ["edit", "write", "bash", "mcp"],
  mcpIsolation: "gateway_only",
  skillsIsolation: "allowlist_only",
  workerNetwork: "deny",
  status: "supported",
  reasons: [],
} as const;

it.each([
  ["v1", verified, 1],
  [
    "v2",
    {
      ...verified,
      strictWritable: {
        ...writable,
        protocolVersion: 2,
        approval: "acp_request_permission_once",
        runtimeModes: ["approval-required"],
      },
    },
    2,
  ],
  [
    "v3",
    {
      ...verified,
      strictPermissions: {
        ...writable,
        protocolVersion: 3,
        approval: "bounded_permission_modes",
        permissionSemantics: "workspace_bound",
        runtimeModes: ["approval-required", "auto-accept-edits", "auto", "full-access"],
      },
    },
    5,
  ],
] as const)(
  "offers exactly the advertised strict Codey %s permissions",
  async (_, botCapabilities, supported) => {
    const selectedProvider = { ...provider, botCapabilities };
    function Picker() {
      const [mode, setMode] = useState<BotPermissionCeiling>("read-only");
      return <BotPermissionSelect value={mode} onChange={setMode} provider={selectedProvider} />;
    }
    await using screen = await render(<Picker />, { locale: "en" });
    const picker = screen.getByRole("combobox", { name: "Permission ceiling" });
    await picker.click();
    const labels = ["Read-only", "Approval required", "Auto-accept edits", "Auto", "Full access"];
    for (const [index, name] of labels.entries()) {
      const option = page.getByRole("option", { name, exact: true });
      if (index < supported) await expect.element(option).toBeEnabled();
      else await expect.element(option).toBeDisabled();
    }
    await page.getByRole("option", { name: labels[supported - 1]!, exact: true }).click();
    await expect.element(picker).toHaveTextContent(labels[supported - 1]!);
    if (supported === 5) {
      await expect.element(screen.getByText(/Access outside it remains restricted/)).toBeVisible();
      expect(botCapabilityResult([selectedProvider], selection, "full-access", [], true)).toBe(
        "supported",
      );
    }
  },
);
