import * as Schema from "effect/Schema";

export const BotProviderAuthState = Schema.Literals([
  "authenticated",
  "unauthenticated",
  "network_error",
  "unknown",
]);
export type BotProviderAuthState = typeof BotProviderAuthState.Type;

export const BotProviderCapabilities = Schema.Struct({
  authState: Schema.optionalKey(BotProviderAuthState),
  readOnlySandbox: Schema.Literals(["supported", "unavailable", "unknown"]),
  mcpIsolation: Schema.Literals(["gateway_only", "unsupported", "unknown"]),
  skillsIsolation: Schema.Literals(["allowlist_only", "unsupported", "unknown"]),
  reasons: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BotProviderCapabilities = typeof BotProviderCapabilities.Type;

export const BotProviderCapabilityReason = Schema.Literals([
  "provider_unavailable",
  "provider_unauthenticated",
  "provider_network_error",
  "model_unavailable",
  "sandbox_unavailable",
  "bot_mcp_isolation_unsupported",
  "bot_skills_isolation_unsupported",
  "bot_mcp_gateway_unavailable",
  "non_readonly_unsupported",
  "capability_unknown",
]);
export type BotProviderCapabilityReason = typeof BotProviderCapabilityReason.Type;

export function evaluateBotIsolation(
  capabilities: Partial<BotProviderCapabilities> | undefined,
): "supported" | BotProviderCapabilityReason {
  if (capabilities?.readOnlySandbox === "unavailable") return "sandbox_unavailable";
  if (capabilities?.mcpIsolation === "unsupported") return "bot_mcp_isolation_unsupported";
  if (capabilities?.skillsIsolation === "unsupported") return "bot_skills_isolation_unsupported";
  if (capabilities?.authState === "unauthenticated") return "provider_unauthenticated";
  if (capabilities?.authState === "network_error") return "provider_network_error";
  if (capabilities?.authState === "unknown") return "capability_unknown";
  if (
    capabilities?.readOnlySandbox === "supported" &&
    capabilities.mcpIsolation === "gateway_only" &&
    capabilities.skillsIsolation === "allowlist_only"
  )
    return "supported";
  return "capability_unknown";
}
