import {
  type BotModelSelection,
  type BotPermissionCeiling,
  type BotRecord,
  type BotRunState,
  CODEY_STRICT_BOT_UPGRADE_REQUIRED,
  BotProviderCapabilityReason,
  evaluateCodeyBotMode,
  type ServerProvider,
} from "@t3tools/contracts";
import { evaluateBotProviderCapability, isExternalBotMcp } from "@t3tools/y3-bots/permissions";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import type { MessageResolver } from "../i18n/messages";

const messages = {
  provider_unavailable: msg("The Bot provider is unavailable."),
  provider_unauthenticated: msg(
    "Sign in to the provider on the Bot host, then refresh its status.",
  ),
  provider_network_error: msg(
    "The provider could not be reached. Check the Bot host’s network connection and try again.",
  ),
  model_unavailable: msg("The selected Bot model is unavailable."),
  sandbox_unavailable: msg(
    "The strict read-only sandbox is unavailable. Check the sandbox on the Bot host and refresh the provider.",
  ),
  bot_mcp_isolation_unsupported: msg(
    "Bot MCP isolation is not supported by this provider version.",
  ),
  bot_skills_isolation_unsupported: msg(
    "Bot Skills isolation is not supported by this provider version.",
  ),
  bot_mcp_gateway_unavailable: msg("The Bot MCP gateway is unavailable."),
  non_readonly_unsupported: msg("This provider supports only read-only Bot sessions."),
  runtime_mode_unsupported: msg(
    "This Codey version does not support the selected Bot permission tier.",
  ),
  writable_sandbox_unavailable: msg(
    "Codey failed to verify the writable sandbox on this host. Use a read-only Bot or check the Codey sandbox and refresh the provider.",
  ),
  capability_unknown: msg("Strict Bot isolation capabilities could not be verified."),
} satisfies Record<
  Exclude<BotProviderCapabilityReason, typeof CODEY_STRICT_BOT_UPGRADE_REQUIRED>,
  string
>;
const codeyReleaseUrl = "https://github.com/yaoshining/codey/releases/latest";
const codeyReleaseTag = "codey-v0.1.0";
const codeyProbeCommand = "codey acp --probe-bot-capabilities";
const codeyStrictStatus = 'strictPermissions.status = "supported"';
const codeyRuntimeModes = "runtimeModes";
const codeyUpgrade = msg`On the Bot host, use the prebuilt installer from the official Codey GitHub Release (${{ codeyReleaseUrl }}, for example ${{ codeyReleaseTag }}). The installer verifies the package with SHA-256 and requires no source checkout, Git, or npm install. For all five v3 permission tiers, run ${{ codeyProbeCommand }} and confirm ${{ codeyStrictStatus }} and that ${{ codeyRuntimeModes }} lists all five modes. Older v1/v2 builds still work for the modes they advertise. Then refresh the Codey provider.`;

export type BotCapabilityFailure = BotProviderCapabilityReason;
export type BotCapabilityResult = "supported" | BotCapabilityFailure;

export function botCapabilityMessage(
  resolve: MessageResolver,
  reason: BotCapabilityFailure,
  driver?: ServerProvider["driver"],
) {
  if (reason === "non_readonly_unsupported" && driver === "codey") {
    return `${resolve(msg("This Codey version supports only read-only Bot sessions."))} ${resolve(codeyUpgrade)}`;
  }
  return resolve(reason === CODEY_STRICT_BOT_UPGRADE_REQUIRED ? codeyUpgrade : messages[reason]);
}

export function botDisplayStatus(
  status: BotRunState | "archived",
  reason: BotCapabilityFailure | undefined,
) {
  if (status === "offline" || status === "archived") return status;
  if (reason === "provider_network_error") return "network_error";
  if (reason === "provider_unauthenticated") return "auth_pending";
  return status;
}

export function isBotProviderAuthBlocked(reason: BotCapabilityResult | undefined) {
  return reason === "provider_unauthenticated" || reason === "provider_network_error";
}

export function savedBotProviderReason(
  selection: BotModelSelection | null,
  saved: BotModelSelection,
  reason: BotCapabilityFailure | undefined,
) {
  return selection?.providerInstanceId === saved.providerInstanceId &&
    isBotProviderAuthBlocked(reason)
    ? reason
    : undefined;
}

const isCapabilityReason = Schema.is(BotProviderCapabilityReason);

export function botCapabilityFailureReason(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return error && typeof error === "object" && "reason" in error && isCapabilityReason(error.reason)
    ? error.reason
    : null;
}

export function botActivationCapability(
  providers: readonly ServerProvider[],
  bot: Pick<BotRecord, "defaultModelSelection" | "permissionCeiling" | "enabledMcpServers">,
  gatewayAvailable: boolean,
  serverReason: BotCapabilityFailure | undefined,
): BotCapabilityResult {
  const local = botCapabilityResult(
    providers,
    bot.defaultModelSelection,
    bot.permissionCeiling,
    bot.enabledMcpServers,
    gatewayAvailable,
  );
  return (
    savedBotProviderReason(bot.defaultModelSelection, bot.defaultModelSelection, serverReason) ??
    (local === "supported" ? (serverReason ?? local) : local)
  );
}

export function hasCodeyWorkspacePermissions(provider: ServerProvider | undefined) {
  const permissions = provider?.botCapabilities?.strictPermissions;
  return (
    provider?.driver === "codey" &&
    permissions?.protocolVersion === 3 &&
    permissions.status === "supported"
  );
}

export function botPermissionModeSupported(
  provider: ServerProvider | undefined,
  mode: BotPermissionCeiling,
) {
  return (
    provider?.driver !== "codey" ||
    evaluateCodeyBotMode(provider.botCapabilities, mode) === "supported"
  );
}

export function botCapabilityResult(
  providers: ReadonlyArray<ServerProvider>,
  model: BotModelSelection | null,
  ceiling: BotPermissionCeiling,
  servers: readonly string[],
  gatewayAvailable: boolean,
): BotCapabilityResult {
  const provider = providers.find(({ instanceId }) => instanceId === model?.providerInstanceId);
  return evaluateBotProviderCapability({
    provider,
    model: model?.model ?? "",
    capabilities: provider?.botCapabilities,
    ceiling,
    externalMcpRequested: servers.some(isExternalBotMcp),
    gatewayAvailable,
  });
}
