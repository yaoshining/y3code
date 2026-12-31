import type {
  BotApplyAvatarProposalInput,
  BotAvatarCandidateId,
  BotAvatarProposal,
  BotRecord,
  BotUndoAvatarChangeInput,
} from "@t3tools/contracts/y3Bots";
import type { BotAvatarProposalId } from "@t3tools/contracts/botIds";
import { sameBotAvatar } from "./botAvatar.logic";

export function avatarProposalApplyInput(
  bot: BotRecord,
  proposal: BotAvatarProposal,
  candidateId: BotAvatarCandidateId | null,
): BotApplyAvatarProposalInput | null {
  if (
    bot.status !== "active" ||
    proposal.botId !== bot.id ||
    proposal.status !== "pending" ||
    proposal.authVersion !== bot.authVersion ||
    proposal.previousAvatar === undefined ||
    !sameBotAvatar(proposal.previousAvatar, bot.avatar) ||
    !candidateId ||
    !proposal.candidates.some((candidate) => candidate.candidateId === candidateId)
  )
    return null;
  return {
    botId: bot.id,
    proposalId: proposal.proposalId,
    expectedAuthVersion: bot.authVersion,
    expectedUpdatedAt: bot.updatedAt,
    candidateId,
  };
}

export function avatarProposalUndoInput(
  bot: BotRecord,
  proposal: BotAvatarProposal,
  undoableProposalId: BotAvatarProposalId | null,
): BotUndoAvatarChangeInput | null {
  if (proposal.proposalId !== undoableProposalId || proposal.botId !== bot.id) return null;
  return { botId: bot.id, proposalId: proposal.proposalId };
}
