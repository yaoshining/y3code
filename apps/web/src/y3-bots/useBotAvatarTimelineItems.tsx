import type {
  BotChatId,
  BotId,
  BotThreadAssignment,
  EnvironmentId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import type { ExtraTimelineItem } from "../components/chat/MessagesTimeline.logic";
import { useEnvironmentQueryData, useEnvironmentQueryRefresh } from "../state/query";
import { BotAvatarProposalCard } from "./BotAvatarProposalCard";
import { y3Bots } from "./state";
import { useRefreshBotProposals } from "./useRefreshBotProposals";

type AvatarTimelineTarget = { environmentId: EnvironmentId; botId: BotId; chatId: BotChatId };
const EMPTY_ITEMS: ReadonlyArray<ExtraTimelineItem> = [];

export function useBotAvatarTimelineItems(
  target: AvatarTimelineTarget | null,
  runRevision: string | null,
  assignedThreadId?: ThreadId,
): ReadonlyArray<ExtraTimelineItem> {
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
): ReadonlyArray<ExtraTimelineItem> {
  const target =
    thread &&
    assignment?.environmentId === thread.environmentId &&
    assignment.threadId === thread.threadId
      ? assignment
      : null;
  return useBotAvatarTimelineItems(target, target ? runRevision : null, target?.threadId);
}
