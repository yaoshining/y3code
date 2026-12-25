import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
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
        providers={providers}
        selection={selection}
        onChange={() => {}}
        capability={botCapabilityResult(providers, selection, "read-only", ["review"], gateway)}
      />
    );
  };
  await using screen = await render(runtime(undefined), { locale: "zh", router: false });
  const warning = screen.getByRole("status");
  await expect.element(warning).toHaveTextContent("无法验证严格隔离能力。");
  await screen.rerender(runtime({ ...verified, readOnlySandbox: "unavailable" }));
  await expect.element(warning).toHaveTextContent("当前平台或提供方版本的严格只读沙箱不可用。");
  await screen.rerender(runtime({ ...verified, mcpIsolation: "unsupported" }));
  await expect.element(warning).toHaveTextContent("此提供方版本尚未支持 Bot MCP 隔离。");
  await screen.rerender(runtime({ ...verified, skillsIsolation: "unsupported" }));
  await expect.element(warning).toHaveTextContent("此提供方版本尚未支持 Bot Skills 隔离。");
  await screen.rerender(runtime(verified, false));
  await expect.element(warning).toHaveTextContent("Bot MCP 网关不可用。");
  await screen.rerender(runtime(verified));
  await expect.element(warning).not.toBeInTheDocument();
});
