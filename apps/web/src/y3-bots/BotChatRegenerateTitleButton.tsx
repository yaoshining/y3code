import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { BotChat, BotDetail } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";

import { Button } from "../components/ui/button";
import { useThreadTitleRegeneration } from "../components/useThreadTitleRegeneration";
import { useQuietThreadShellSelector } from "../state/entities";
import { useEnvironmentScope } from "../state/session";
import { useCanRegenerateBotChatTitle } from "./state";

export function BotChatRegenerateTitleButton({
  environmentId,
  chat,
  detail,
  compact = false,
}: {
  environmentId: EnvironmentId;
  chat: BotChat;
  detail: BotDetail;
  compact?: boolean;
}) {
  const gt = useGT();
  const permitted = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const threadRef = scopeThreadRef(environmentId, chat.threadId);
  const projectId = useQuietThreadShellSelector(threadRef, (shell) => shell?.projectId);
  const canRegenerate = useCanRegenerateBotChatTitle(environmentId, chat, detail, projectId);
  const shellState = useQuietThreadShellSelector(threadRef, (shell) =>
    shell?.deletedAt != null || shell?.archivedAt != null
      ? "unavailable"
      : shell?.titleRegeneration != null
        ? "pending"
        : "ready",
  );
  const { isPending, regenerate } = useThreadTitleRegeneration(threadRef);
  if (chat.kind !== "job") return null;
  const pending = isPending || shellState === "pending";
  const label = pending ? gt`Regenerating…` : gt`Regenerate title`;
  return (
    <Button
      size={compact ? "icon-sm" : "xs"}
      variant="ghost"
      aria-label={label}
      title={label}
      disabled={!canRegenerate || !permitted || shellState === "unavailable" || pending}
      onClick={() => void regenerate()}
    >
      <RefreshCwIcon />
      {!compact && label}
    </Button>
  );
}
