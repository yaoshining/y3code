import {
  type BotModelSelection,
  type BotPermissionCeiling,
  BotProviderCapabilityReason,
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
  model_unavailable: msg("The selected Bot model is unavailable."),
  sandbox_unavailable: msg(
    "The strict read-only sandbox is unavailable on this platform or provider version.",
  ),
  bot_mcp_isolation_unsupported: msg(
    "Bot MCP isolation is not supported by this provider version.",
  ),
  bot_skills_isolation_unsupported: msg(
    "Bot Skills isolation is not supported by this provider version.",
  ),
  bot_mcp_gateway_unavailable: msg("The Bot MCP gateway is unavailable."),
  non_readonly_unsupported: msg("This provider supports only read-only Bot sessions."),
  capability_unknown: msg("Strict Bot isolation capabilities could not be verified."),
} satisfies Record<BotProviderCapabilityReason, string>;

export function botCapabilityMessage(
  resolve: MessageResolver,
  reason: BotProviderCapabilityReason,
) {
  return resolve(messages[reason]);
}

const isCapabilityReason = Schema.is(BotProviderCapabilityReason);

export function botCapabilityFailureReason(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return error && typeof error === "object" && "reason" in error && isCapabilityReason(error.reason)
    ? error.reason
    : null;
}

export function botCapabilityResult(
  providers: ReadonlyArray<ServerProvider>,
  model: BotModelSelection | null,
  ceiling: BotPermissionCeiling,
  servers: readonly string[],
  gatewayAvailable: boolean,
) {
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
