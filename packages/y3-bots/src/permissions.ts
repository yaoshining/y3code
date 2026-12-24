import {
  type BotPermissionCeiling,
  type BotToolAllowlist,
  isRuntimeModeAbove,
  type RuntimeMode,
} from "@t3tools/contracts";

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

function narrower(left: BotPermissionCeiling, right: BotPermissionCeiling) {
  if (left === "read-only" || right === "read-only") return "read-only" as const;
  return isRuntimeModeAbove(left, right) ? right : left;
}

function intersect(left: readonly string[], right: readonly string[]) {
  const allowed = new Set(right);
  return [...new Set(left)].filter((id) => allowed.has(id));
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
  let ceiling = narrower(host.ceiling, bot.ceiling);
  ceiling = narrower(ceiling, chat?.ceiling ?? "read-only");
  if (chat) ceiling = narrower(ceiling, chat.runtimeMode);
  for (const policy of additionalPolicies) ceiling = narrower(ceiling, policy.ceiling);

  let tools = host.tools;
  for (const allowlist of [
    bot.tools,
    ...(chat?.tools ? [chat.tools] : []),
    ...additionalPolicies.map((policy) => policy.tools),
  ]) {
    tools = {
      skills: intersect(tools.skills, allowlist.skills),
      mcpServers: intersect(tools.mcpServers, allowlist.mcpServers),
    };
  }

  const readOnly = ceiling === "read-only";
  return {
    ceiling,
    runtimeMode: ceiling === "read-only" ? ("approval-required" as const) : ceiling,
    readOnly,
    tools: readOnly ? noTools : tools,
  };
}
