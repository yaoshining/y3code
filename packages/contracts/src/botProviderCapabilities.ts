import * as Schema from "effect/Schema";
import { RuntimeMode } from "./providerPolicy.ts";

export const BotProviderAuthState = Schema.Literals([
  "authenticated",
  "unauthenticated",
  "network_error",
  "unknown",
]);
export type BotProviderAuthState = typeof BotProviderAuthState.Type;

export const CodeyStrictWritableIsolation = Schema.Struct({
  protocolVersion: Schema.Literal(2),
  sandbox: Schema.Literal("workspace-write"),
  backend: Schema.Literal("darwin-seatbelt"),
  approval: Schema.Literal("acp_request_permission_once"),
  approvalTools: Schema.Tuple([
    Schema.Literal("edit"),
    Schema.Literal("write"),
    Schema.Literal("bash"),
    Schema.Literal("mcp"),
  ]),
  mcpIsolation: Schema.Literal("gateway_only"),
  skillsIsolation: Schema.Literal("allowlist_only"),
  workerNetwork: Schema.Literal("deny"),
});

export const BotStrictWritableCapability = CodeyStrictWritableIsolation.mapFields((fields) => ({
  ...fields,
  status: Schema.Literals(["supported", "unavailable"]),
  runtimeModes: Schema.Array(Schema.Literal("approval-required")),
  reasons: Schema.Array(Schema.String),
}));

export type CodeyBotProtocol = 1 | 2 | 3 | 4;

export const CodeyStrictHostIsolation = Schema.Struct({
  protocolVersion: Schema.Literal(4),
  accessScope: Schema.Literal("host"),
  permissionSemantics: Schema.Literal("host_full_access"),
  backend: Schema.Literal("darwin-host-managed"),
  mcpIsolation: Schema.Literal("gateway_only"),
  skillsIsolation: Schema.Literal("allowlist_only"),
  hostNetwork: Schema.Literal("allow"),
  localDevices: Schema.Literal("allow"),
});

const strictHostProbeFields = {
  ...CodeyStrictHostIsolation.fields,
  platform: Schema.String,
  reasons: Schema.Array(Schema.String),
};
export const BotStrictHostCapability = Schema.Union([
  Schema.Struct({
    ...strictHostProbeFields,
    status: Schema.Literal("supported"),
    runtimeModes: Schema.Tuple([Schema.Literal("full-access")]),
  }),
  Schema.Struct({
    ...strictHostProbeFields,
    status: Schema.Literal("unsupported"),
    runtimeModes: Schema.Tuple([]),
  }),
]);

const isStrictHost = Schema.is(BotStrictHostCapability);

export function supportsCodeyBotHostAccess(
  capabilities: Partial<BotProviderCapabilities> | undefined,
) {
  const host = capabilities?.strictHostAccess;
  return (
    isStrictHost(host) &&
    host.status === "supported" &&
    host.platform === "darwin" &&
    host.reasons.length === 0
  );
}

export const CodeyStrictPermissionsIsolation = CodeyStrictWritableIsolation.mapFields((fields) => ({
  ...fields,
  protocolVersion: Schema.Literal(3),
  approval: Schema.Literal("bounded_permission_modes"),
  permissionSemantics: Schema.Literal("workspace_bound"),
}));

export const BotStrictPermissionsCapability = CodeyStrictPermissionsIsolation.mapFields(
  (fields) => ({
    ...fields,
    status: Schema.Literals(["supported", "unavailable"]),
    runtimeModes: Schema.Array(RuntimeMode),
    reasons: Schema.Array(Schema.String),
  }),
);

export const CODEY_STRICT_PERMISSIONS_INVALID = "codey_strict_permissions_invalid";
export const CODEY_STRICT_BOT_UPGRADE_REQUIRED = "codey_strict_bot_upgrade_required";
export const CODEY_STRICT_WRITABLE_INVALID = "codey_strict_writable_invalid";

export const BotProviderCapabilities = Schema.Struct({
  authState: Schema.optionalKey(BotProviderAuthState),
  readOnlySandbox: Schema.Literals(["supported", "unavailable", "unknown"]),
  mcpIsolation: Schema.Literals(["gateway_only", "unsupported", "unknown"]),
  skillsIsolation: Schema.Literals(["allowlist_only", "unsupported", "unknown"]),
  reasons: Schema.optionalKey(Schema.Array(Schema.String)),
  strictWritable: Schema.optionalKey(BotStrictWritableCapability),
  strictPermissions: Schema.optionalKey(BotStrictPermissionsCapability),
  strictHostAccess: Schema.optionalKey(BotStrictHostCapability),
  hostAccess: Schema.optionalKey(Schema.Literals(["supported", "unsupported"])),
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
  CODEY_STRICT_BOT_UPGRADE_REQUIRED,
  "non_readonly_unsupported",
  "host_access_unsupported",
  "full_access_required",
  "confirmation_required",
  "host_access_teardown_unconfirmed",
  "runtime_mode_unsupported",
  "writable_sandbox_unavailable",
  "capability_unknown",
]);
export type BotProviderCapabilityReason = typeof BotProviderCapabilityReason.Type;

const isStrictWritable = Schema.is(BotStrictWritableCapability);
const isStrictPermissions = Schema.is(BotStrictPermissionsCapability);
const isRuntimeMode = Schema.is(RuntimeMode);

export function evaluateCodeyBotMode(
  capabilities: Partial<BotProviderCapabilities> | undefined,
  mode: string,
): "supported" | BotProviderCapabilityReason {
  if (capabilities?.reasons?.includes(CODEY_STRICT_BOT_UPGRADE_REQUIRED))
    return CODEY_STRICT_BOT_UPGRADE_REQUIRED;
  if (mode === "read-only") return "supported";
  if (capabilities?.reasons?.includes(CODEY_STRICT_PERMISSIONS_INVALID))
    return "capability_unknown";
  const permissions = capabilities?.strictPermissions;
  if (permissions !== undefined) {
    if (!isStrictPermissions(permissions)) return "capability_unknown";
    if (permissions.status === "unavailable") return "writable_sandbox_unavailable";
    if (permissions.reasons.length > 0 || permissions.runtimeModes.length === 0)
      return "capability_unknown";
    return isRuntimeMode(mode) && permissions.runtimeModes.includes(mode)
      ? "supported"
      : "runtime_mode_unsupported";
  }
  const writable = capabilities?.strictWritable;
  if (writable === undefined)
    return capabilities?.reasons?.includes(CODEY_STRICT_WRITABLE_INVALID)
      ? "capability_unknown"
      : "non_readonly_unsupported";
  if (!isStrictWritable(writable)) return "capability_unknown";
  if (writable.status === "unavailable") return "writable_sandbox_unavailable";
  if (writable.reasons.length > 0 || !writable.runtimeModes.includes("approval-required"))
    return "capability_unknown";
  return mode === "approval-required" ? "supported" : "runtime_mode_unsupported";
}

export function selectCodeyBotProtocol(
  capabilities: Partial<BotProviderCapabilities> | undefined,
  mode: string,
): CodeyBotProtocol | undefined {
  if (evaluateCodeyBotMode(capabilities, mode) !== "supported") return undefined;
  return mode === "read-only" ? 1 : capabilities?.strictPermissions !== undefined ? 3 : 2;
}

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
