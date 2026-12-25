import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { render } from "../../test/render";
import { BotRuntimeFields } from "./BotControls";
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
  const runtime = (botCapabilities: ServerProvider["botCapabilities"], gateway = true) => {
    const providers =
      botCapabilities === undefined ? [provider] : [{ ...provider, botCapabilities }];
    return (
      <BotRuntimeFields
        environmentId={EnvironmentId.make("fixture")}
        providers={providers}
        selection={selection}
        onChange={() => {}}
        capability={botCapabilityResult(providers, selection, "read-only", ["review"], gateway)}
      />
    );
  };
  await using screen = await render(runtime(undefined), { locale: "zh" });
  const warning = screen.getByRole("alert");
  await expect.element(warning.getByText("无法验证严格隔离能力。", { exact: true })).toBeVisible();
  await screen.rerender(
    runtime({
      readOnlySandbox: "unknown",
      mcpIsolation: "unsupported",
      skillsIsolation: "unsupported",
      reasons: ["codey_strict_bot_upgrade_required"],
    }),
  );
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
    .element(warning.getByText("当前平台或提供方版本的严格只读沙箱不可用。", { exact: true }))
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
});
