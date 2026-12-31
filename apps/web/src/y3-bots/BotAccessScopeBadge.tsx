import type { BotEffectiveAccessScope } from "@t3tools/contracts/y3Bots";
import { msg, T, useMessages } from "gt-react";
import { Badge } from "../components/ui/badge";

const scopeLabels = {
  workspace: msg("Workspace"),
  host: msg("Host Full Access"),
  plan_workspace_readonly: msg("Plan · read-only"),
  unsupported: msg("Unsupported"),
  revoking: msg("Revoking"),
  unverified: msg("Unverified"),
} satisfies Record<BotEffectiveAccessScope | "unverified", string>;

export function BotAccessScopeBadge({
  scope,
  explainRevoking = true,
  singleRun = false,
}: {
  scope: keyof typeof scopeLabels;
  explainRevoking?: boolean;
  singleRun?: boolean;
}) {
  const m = useMessages();
  const badge = (
    <Badge
      data-testid="bot-access-scope"
      variant={scope === "host" || scope === "revoking" ? "warning" : "outline"}
    >
      {scope === "host" && singleRun ? <T>Host (Single run)</T> : m(scopeLabels[scope])}
    </Badge>
  );
  return scope === "revoking" && explainRevoking ? (
    <div className="grid min-w-0 justify-items-start gap-1">
      {badge}
      <p className="text-xs break-words text-muted-foreground" role="status">
        <T>Home Chat is blocked until the previous session stops.</T>
      </p>
    </div>
  ) : (
    badge
  );
}
