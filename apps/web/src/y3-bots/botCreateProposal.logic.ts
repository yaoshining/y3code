import type {
  BotAvatar,
  BotCreateProposal,
  BotConfirmCreateProposalInput,
  BotModelSelection,
  BotPermissionCeiling,
} from "@t3tools/contracts/y3Bots";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { proposalProjectIds } from "./botProjectScope";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";
import type { BotAvatarCandidateSelection } from "./BotAvatarPickerDialog";

export interface BotCreateDraft {
  name: string;
  role: string;
  avatar: BotAvatar;
  authorizedProjectIds: readonly ProjectId[];
  selection: BotModelSelection | null;
  soul: string;
  skills: readonly string[];
  servers: readonly string[];
  ceiling: BotPermissionCeiling;
  avatarStylePrompt: string;
}

export function botCreateDraft(proposal?: BotCreateProposal): BotCreateDraft {
  return {
    name: proposal?.name ?? "",
    role: proposal?.role ?? "",
    avatar: proposal?.avatar ?? DEFAULT_BOT_AVATAR,
    authorizedProjectIds: proposalProjectIds(proposal),
    selection: proposal?.defaultModelSelection ?? null,
    soul: proposal?.soul ?? "",
    skills: proposal?.enabledSkills ?? [],
    servers: proposal?.enabledMcpServers ?? [],
    ceiling: proposal?.permissionCeiling ?? "read-only",
    avatarStylePrompt: "",
  };
}

export function createProposalAvatarInput(
  proposal: Pick<BotCreateProposal, "avatarProposalId">,
  candidate: BotAvatarCandidateSelection | null,
  avatar?: BotAvatar,
): Pick<BotConfirmCreateProposalInput, "avatar" | "avatarCandidateId" | "avatarProposalId"> {
  if (candidate) {
    return {
      avatarCandidateId: candidate.candidateId,
      ...(candidate.proposalId === proposal.avatarProposalId
        ? {}
        : { avatarProposalId: candidate.proposalId }),
    };
  }
  return avatar === undefined ? {} : { avatar };
}

export function initialCreateProposalCandidate(
  proposal?: BotCreateProposal,
): BotAvatarCandidateSelection | null {
  return proposal?.avatarProposalId && proposal.avatarCandidateId
    ? { proposalId: proposal.avatarProposalId, candidateId: proposal.avatarCandidateId }
    : null;
}

export function isBotProposalConflict(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  return !!error && typeof error === "object" && "code" in error && error.code === "conflict";
}

export function needsBotCreatePermissionConfirmation(
  proposal: Pick<BotCreateProposal, "permissionCeiling" | "requiresElevatedConfirmation">,
) {
  return proposal.requiresElevatedConfirmation || proposal.permissionCeiling !== "read-only";
}
