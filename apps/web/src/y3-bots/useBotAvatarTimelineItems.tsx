import type { BotChatId, BotThreadAssignment } from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ExtraTimelineItem } from "../components/chat/MessagesTimeline.logic";
import { useEnvironmentQueryData, useEnvironmentQueryRefresh } from "../state/query";
import { BotAvatarProposalCard } from "./BotAvatarProposalCard";
import { y3Bots } from "./state";
import { useRefreshBotProposals } from "./useRefreshBotProposals";

type AvatarTimelineTarget = { environmentId: EnvironmentId; botId: BotId; chatId: BotChatId };
export type BotAvatarTimelineItem = ExtraTimelineItem & { mountId: string };
const EMPTY_ITEMS: readonly BotAvatarTimelineItem[] = [];

export function useBotAvatarTimelineItems(
  target: AvatarTimelineTarget | null,
  runRevision: string | null,
  assignedThreadId?: ThreadId,
): readonly BotAvatarTimelineItem[] {
  const { environmentId, botId, chatId } = target ?? {};
  const botTarget = environmentId && botId ? { environmentId, input: { botId } } : null;
  const proposalsAtom = y3Bots.listAvatarProposals(botTarget);
  const detailAtom = y3Bots.get(botTarget);
  const history = useEnvironmentQueryData(proposalsAtom);
  const detail = useEnvironmentQueryData(detailAtom);
  const { refresh: refreshProposals } = useEnvironmentQueryRefresh(proposalsAtom);
  const { refresh: refreshDetail } = useEnvironmentQueryRefresh(detailAtom);
  const revision = target ? JSON.stringify([environmentId, botId, chatId, runRevision]) : null;
  useRefreshBotProposals(revision, refreshProposals);
  const bot = detail?.bot;
  if (!environmentId || !botId || !chatId || bot?.id !== botId || !history) return EMPTY_ITEMS;
  if (
    assignedThreadId !== undefined &&
    !detail?.chats.some(
      (chat) =>
        chat.id === chatId &&
        chat.botId === botId &&
        chat.threadId === assignedThreadId &&
        chat.detachedAt === undefined,
    )
  )
    return EMPTY_ITEMS;
  const { proposals, undoableProposalId } = history;
  function onConflict() {
    refreshProposals();
    refreshDetail();
  }
  return proposals
    .filter((proposal) => proposal.botId === botId && proposal.chatId === chatId)
    .map((proposal) => ({
      id: `bot-avatar:${proposal.proposalId}`,
      mountId: JSON.stringify([environmentId, botId, proposal.proposalId]),
      createdAt: proposal.createdAt,
      content: (
        <BotAvatarProposalCard
          environmentId={environmentId}
          bot={bot}
          chatId={chatId}
          proposal={proposal}
          undoableProposalId={undoableProposalId}
          onConflict={onConflict}
        />
      ),
    }));
}

export function useAssignedBotAvatarTimelineItems(
  thread: ScopedThreadRef | null,
  assignment: BotThreadAssignment | null,
  runRevision: string | null,
): readonly BotAvatarTimelineItem[] {
  const target =
    thread &&
    assignment?.environmentId === thread.environmentId &&
    assignment.threadId === thread.threadId
      ? assignment
      : null;
  return useBotAvatarTimelineItems(target, target ? runRevision : null, target?.threadId);
}
