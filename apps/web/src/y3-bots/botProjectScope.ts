import {
  isBotBackingProjectId,
  type BotChat,
  type BotDetail,
  type BotCreateProposal,
  type ProjectId,
} from "@t3tools/contracts";

export function proposalProjectIds(proposal?: BotCreateProposal): readonly ProjectId[] {
  return proposal?.authorizedProjectIds ?? (proposal?.projectId ? [proposal.projectId] : []);
}

export function botProjectIds(detail: BotDetail): readonly ProjectId[] {
  return (
    detail.authorizedProjectIds ??
    detail.projectAuthorizations?.flatMap((grant) =>
      grant.revokedAt === undefined ? [grant.projectId] : [],
    ) ??
    []
  );
}

export function botChatProjectId(detail: BotDetail, chat: BotChat): ProjectId | undefined {
  return chat.kind === "home" ||
    chat.projectId === detail.bot.backingProjectId ||
    (chat.projectId !== undefined && isBotBackingProjectId(chat.projectId))
    ? undefined
    : chat.projectId;
}
