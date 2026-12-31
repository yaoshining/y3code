import {
  evaluateBotIsolation,
  evaluateCodeyBotMode,
  supportsCodeyBotHostAccess,
  type BotProviderCapabilities,
  type BotProviderCapabilityReason,
} from "@t3tools/contracts/botProviderCapabilities";
import type { BotPermissionCeiling, BotToolAllowlist } from "@t3tools/contracts/y3Bots";
import type { ServerProvider } from "@t3tools/contracts/server";
import { isRuntimeModeAbove, type RuntimeMode } from "@t3tools/contracts/providerPolicy";

export function evaluateBotProviderCapability(input: {
  readonly provider:
    | (Pick<ServerProvider, "enabled" | "installed" | "status" | "driver" | "models"> &
        Partial<Pick<ServerProvider, "auth">>)
    | undefined;
  readonly model: string;
  readonly capabilities?: Partial<BotProviderCapabilities> | undefined;
  readonly ceiling: BotPermissionCeiling;
  readonly requestedCeiling?: BotPermissionCeiling | undefined;
  readonly externalMcpRequested?: boolean;
  readonly hostAccess?: boolean;
  readonly gatewayAvailable?: boolean;
}): "supported" | BotProviderCapabilityReason {
  const { provider, capabilities, ceiling } = input;
  if (
    input.hostAccess &&
    (provider?.driver !== "codey" || !supportsCodeyBotHostAccess(capabilities))
  )
    return "host_access_unsupported";
  if (input.hostAccess && ceiling !== "full-access") return "full_access_required";
  if (!provider?.enabled || !provider.installed) return "provider_unavailable";
  const authState =
    capabilities?.authState !== "network_error" && provider.auth?.status === "unauthenticated"
      ? "unauthenticated"
      : capabilities?.authState;
  if (authState === "unauthenticated") return "provider_unauthenticated";
  if (authState === "network_error") return "provider_network_error";
  if (provider.status === "error") return "provider_unavailable";
  if (provider.driver === "claudeAgent" && ceiling !== "read-only")
    return "non_readonly_unsupported";
  const isolation = input.hostAccess ? "supported" : evaluateBotIsolation(capabilities);
  const requested = input.requestedCeiling;
  const codeyMode =
    provider.driver === "codey" && !input.hostAccess
      ? evaluateCodeyBotMode(
          capabilities,
          requested !== undefined &&
            requested !== "read-only" &&
            isRuntimeModeAbove(requested, "approval-required")
            ? requested
            : ceiling,
        )
      : "supported";
  if (codeyMode === "codey_strict_bot_upgrade_required") return codeyMode;
  if (isolation !== "supported" && isolation !== "capability_unknown") return isolation;
  if (!provider.models.some(({ slug }) => slug === input.model)) return "model_unavailable";
  if (isolation !== "supported") return isolation;
  if (input.externalMcpRequested && !input.gatewayAvailable) return "bot_mcp_gateway_unavailable";
  if (codeyMode !== "supported") return codeyMode;
  if (
    !input.hostAccess &&
    provider.driver === "codey" &&
    capabilities?.strictPermissions !== undefined
  ) {
    const effectiveMode = evaluateCodeyBotMode(capabilities, ceiling);
    if (effectiveMode !== "supported") return effectiveMode;
  }
  if (provider.driver === "codey" && ceiling !== "read-only") {
    if ((authState ?? provider.auth?.status) !== "authenticated") return "capability_unknown";
    if (!input.gatewayAvailable) return "bot_mcp_gateway_unavailable";
  }
  return "supported";
}

export function isExternalBotMcp(name: string) {
  return name !== "t3-code" && !name.startsWith("t3-code/");
}

export const BOT_PROPOSAL_TOOL_NAMES = ["y3_bot_generate_avatar", "y3_bot_propose_create"] as const;
const explicitProposalToolNames: ReadonlySet<string> = new Set(BOT_PROPOSAL_TOOL_NAMES);

export function hasBotProposalToolGrant(name: string, allowed: readonly string[]) {
  return explicitProposalToolNames.has(name) && allowed.includes(`t3-code/${name}`);
}

export interface BotPermissionPolicy {
  readonly ceiling: BotPermissionCeiling;
  readonly tools: BotToolAllowlist;
}

interface ChatPermissionPolicy {
  readonly runtimeMode: RuntimeMode;
  readonly ceiling: BotPermissionCeiling;
  readonly tools?: BotToolAllowlist;
}

type ExecutionAuthority =
  | { readonly kind: "interactive" }
  | { readonly kind: "autonomous"; readonly authorized: BotPermissionPolicy }
  | { readonly kind: "takeover"; readonly previous: BotPermissionPolicy };

export interface BotPermissionInput {
  readonly host?: BotPermissionPolicy;
  readonly workspace:
    | { readonly mode: "isolated" }
    | { readonly mode: "project"; readonly policy?: BotPermissionPolicy };
  readonly bot?: BotPermissionPolicy;
  readonly chat?: ChatPermissionPolicy;
  readonly execution: ExecutionAuthority;
}

const noTools: BotToolAllowlist = { skills: [], mcpServers: [] };
const restricted: BotPermissionPolicy = { ceiling: "read-only", tools: noTools };

export function narrowerBotCeiling(left: BotPermissionCeiling, right: BotPermissionCeiling) {
  if (left === "read-only" || right === "read-only") return "read-only" as const;
  return isRuntimeModeAbove(left, right) ? right : left;
}

function intersect(left: readonly string[], right: readonly string[]) {
  const allowed = new Set(right);
  return [...new Set(left)].filter((id) => allowed.has(id));
}

export function intersectBotToolAllowlist(
  left: BotToolAllowlist,
  right: BotToolAllowlist,
): BotToolAllowlist {
  return {
    skills: intersect(left.skills, right.skills),
    mcpServers: intersect(left.mcpServers, right.mcpServers),
  };
}

export function effectiveBotPermissions(input: BotPermissionInput) {
  const host = input.host ?? restricted;
  const bot = input.bot ?? restricted;
  const chat = input.chat;
  const additionalPolicies = [
    ...(input.workspace.mode === "project" ? [input.workspace.policy ?? restricted] : []),
    ...(input.execution.kind === "autonomous" ? [input.execution.authorized] : []),
    ...(input.execution.kind === "takeover" ? [input.execution.previous] : []),
  ];
  let ceiling = narrowerBotCeiling(host.ceiling, bot.ceiling);
  ceiling = narrowerBotCeiling(ceiling, chat?.ceiling ?? "read-only");
  if (chat) ceiling = narrowerBotCeiling(ceiling, chat.runtimeMode);
  for (const policy of additionalPolicies) ceiling = narrowerBotCeiling(ceiling, policy.ceiling);

  let tools = host.tools;
  for (const allowlist of [
    bot.tools,
    ...(chat?.tools ? [chat.tools] : []),
    ...additionalPolicies.map((policy) => policy.tools),
  ]) {
    tools = intersectBotToolAllowlist(tools, allowlist);
  }

  const readOnly = ceiling === "read-only";
  return {
    ceiling,
    runtimeMode: ceiling === "read-only" ? ("approval-required" as const) : ceiling,
    readOnly,
    tools,
  };
}
