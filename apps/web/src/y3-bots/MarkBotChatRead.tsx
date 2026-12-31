import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { BotChatId } from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { useEffect } from "react";
import { useOwnerWindow } from "../lib/ownerWindow";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useThreadProjectionSelector } from "../state/entities";
import { y3Bots } from "./rpc";

export function MarkBotChatRead({
  environmentId,
  botId,
  chatId,
  threadId,
  authorityEpoch,
  enabled,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  chatId: BotChatId;
  threadId: ThreadId;
  authorityEpoch?: number;
  enabled: boolean;
}) {
  const readThrough = useThreadProjectionSelector(
    scopeThreadRef(environmentId, threadId),
    (thread) => {
      const projection = thread?.projection;
      if (
        !projection ||
        (authorityEpoch !== undefined && projection.thread.authorityEpoch !== authorityEpoch)
      )
        return null;
      const message = projection.messages.findLast(
        ({ role }) => role === "user" || role === "assistant",
      );
      return message?.role === "assistant" && !message.streaming
        ? DateTime.formatIso(message.updatedAt)
        : null;
    },
  );
  const permitted = useAtomValue(y3Bots.markChatRead.permissionAtom(environmentId));
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the visible chat’s unread watermark, independently of approval state
  useEffect(() => {
    if (!enabled || !permitted || readThrough === null) return;
    const markVisible = () => {
      if (view.document.visibilityState !== "visible") return;
      void runAtomCommand(
        appAtomRegistry,
        y3Bots.markChatRead,
        { environmentId, input: { botId, chatId, readThrough } },
        { reportFailure: false },
      );
    };
    markVisible();
    view.document.addEventListener("visibilitychange", markVisible);
    return () => view.document.removeEventListener("visibilitychange", markVisible);
  }, [botId, chatId, enabled, environmentId, permitted, readThrough, view]);
  return null;
}
