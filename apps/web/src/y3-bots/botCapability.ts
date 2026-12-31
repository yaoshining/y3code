import type {
  BotModelSelection,
  BotPermissionCeiling,
  BotRecord,
  BotRunState,
} from "@t3tools/contracts/y3Bots";
import {
  CODEY_STRICT_BOT_UPGRADE_REQUIRED,
  BotProviderCapabilityReason,
  evaluateCodeyBotMode,
  supportsCodeyBotHostAccess,
} from "@t3tools/contracts/botProviderCapabilities";
import type { ServerProvider } from "@t3tools/contracts/server";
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
  host_access_unsupported: msg(
    "Host Full Access is not supported by this provider/version. It requires Codey strict ACP v4.",
  ),
  full_access_required: msg(
    "Save Full access for both the Bot and Home Chat before granting Host Full Access.",
  ),
  confirmation_required: msg("Confirm the Host Full Access grant before continuing."),
  host_access_teardown_unconfirmed: msg(
    "The host could not confirm that the previous session stopped. Home Chat is blocked. Retry revocation.",
  ),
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

export function botHostAccessSupport(
  provider: ServerProvider | undefined,
): "supported" | "unsupported" | "not_probed" | "probe_failed" {
  if (!provider) return "not_probed";
  if (provider.driver !== "codey") return "unsupported";
  const capabilities = provider.botCapabilities;
  if (provider.status === "error") return "probe_failed";
  if (!provider.enabled || !provider.installed || !capabilities) return "not_probed";
  if (supportsCodeyBotHostAccess(capabilities)) return "supported";
  if (
    capabilities.strictHostAccess === undefined &&
    capabilities.readOnlySandbox === "unknown" &&
    !capabilities.reasons?.includes(CODEY_STRICT_BOT_UPGRADE_REQUIRED)
  )
    return "probe_failed";
  return "unsupported";
}

export function effectiveBotAccessScope(
  bot: Pick<BotRecord, "hostAccessRevoking" | "effectiveAccessScope" | "accessScope">,
  fresh: boolean,
  support: ReturnType<typeof botHostAccessSupport>,
  plan?: boolean,
) {
  if (bot.hostAccessRevoking || bot.effectiveAccessScope === "revoking") return "revoking";
  if (!fresh) return "unverified";
  if (plan ?? bot.effectiveAccessScope === "plan_workspace_readonly")
    return "plan_workspace_readonly";
  if (bot.effectiveAccessScope === "unsupported") return "unsupported";
  if (bot.accessScope === "host" || bot.effectiveAccessScope === "host") {
    if (support === "unsupported") return "unsupported";
    if (support !== "supported") return "unverified";
  }
  return bot.effectiveAccessScope;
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

export function botHomeCapabilityResult(
  providers: ReadonlyArray<ServerProvider>,
  model: BotModelSelection,
  ceiling: BotPermissionCeiling,
  servers: readonly string[],
  gatewayAvailable: boolean,
  lane: { readonly plan: boolean; readonly accessScope: BotRecord["accessScope"] },
): BotCapabilityResult {
  const hostAccess = !lane.plan && lane.accessScope === "host";
  if (hostAccess) {
    const probe = botHostAccessSupport(
      providers.find(({ instanceId }) => instanceId === model.providerInstanceId),
    );
    if (probe === "not_probed" || probe === "probe_failed") return "capability_unknown";
  }
  return botCapabilityResult(
    providers,
    model,
    lane.plan ? "read-only" : ceiling,
    servers,
    gatewayAvailable,
    hostAccess,
  );
}

export function botCapabilityResult(
  providers: ReadonlyArray<ServerProvider>,
  model: BotModelSelection | null,
  ceiling: BotPermissionCeiling,
  servers: readonly string[],
  gatewayAvailable: boolean,
  hostAccess = false,
): BotCapabilityResult {
  const provider = providers.find(({ instanceId }) => instanceId === model?.providerInstanceId);
  return evaluateBotProviderCapability({
    provider,
    model: model?.model ?? "",
    capabilities: provider?.botCapabilities,
    ceiling,
    hostAccess,
    externalMcpRequested: servers.some(isExternalBotMcp),
    gatewayAvailable,
  });
}
