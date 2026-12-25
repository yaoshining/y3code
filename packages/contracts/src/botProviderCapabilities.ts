import * as Schema from "effect/Schema";

export const BotProviderCapabilities = Schema.Struct({
  readOnlySandbox: Schema.Literals(["supported", "unavailable", "unknown"]),
  mcpIsolation: Schema.Literals(["gateway_only", "unsupported", "unknown"]),
  skillsIsolation: Schema.Literals(["allowlist_only", "unsupported", "unknown"]),
  reasons: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BotProviderCapabilities = typeof BotProviderCapabilities.Type;

export const BotProviderCapabilityReason = Schema.Literals([
  "provider_unavailable",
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
  if (
    capabilities?.readOnlySandbox === undefined ||
    capabilities.mcpIsolation === undefined ||
    capabilities.skillsIsolation === undefined
  )
    return "capability_unknown";
  if (capabilities.readOnlySandbox === "unavailable") return "sandbox_unavailable";
  if (capabilities.readOnlySandbox !== "supported") return "capability_unknown";
  if (capabilities.mcpIsolation === "unsupported") return "bot_mcp_isolation_unsupported";
  if (capabilities.mcpIsolation !== "gateway_only") return "capability_unknown";
  if (capabilities.skillsIsolation === "unsupported") return "bot_skills_isolation_unsupported";
  if (capabilities.skillsIsolation !== "allowlist_only") return "capability_unknown";
  return "supported";
}
