import { BotAvatarAssetId, BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import {
  BotAvatarCandidateId,
  BotChatId,
  type BotAvatarProposal,
  type BotRecord,
} from "@t3tools/contracts/y3Bots";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { expect, it } from "vite-plus/test";
import { botAvatarEmoji, botAvatarMonogram, sameBotAvatar } from "./botAvatar.logic";
import { avatarProposalApplyInput, avatarProposalUndoInput } from "./botAvatarProposal.logic";
import { createProposalAvatarInput } from "./botCreateProposal.logic";

it("retains a complete emoji and only submits valid Bot monograms", () => {
  expect(botAvatarEmoji(" 👩🏽‍🚀 ")).toBe("👩🏽‍🚀");
  expect(botAvatarEmoji("🇧🇷")).toBe("🇧🇷");
  expect(botAvatarEmoji("🤖🙂")).toBeNull();
  expect(sameBotAvatar({ kind: "emoji", value: "🤖" }, { kind: "emoji", emoji: "🤖" })).toBe(true);
  expect(botAvatarMonogram(" ｂ2 ", "violet")).toEqual({
    kind: "monogram",
    text: "B2",
    color: "violet",
  });
  expect(botAvatarMonogram("B2C", "violet")).toBeNull();
  expect(botAvatarMonogram("A-", "violet")).toBeNull();
});

it("binds apply to the live Bot version and trusts only the host undo target", () => {
  const at = "2026-12-24T00:00:00.000Z";
  const bot: BotRecord = {
    id: BotId.make("atlas"),
    name: "Atlas",
    role: "Review",
    avatar: { kind: "lucide", name: "bot", color: "violet" },
    status: "active",
    hostEnvironmentId: EnvironmentId.make("local"),
    workspaceMode: "isolated",
    homeChatId: BotChatId.make("atlas-home"),
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
    defaultModelSelection: {
      providerInstanceId: ProviderInstanceId.make("codex"),
      model: "example",
    },
    permissionCeiling: "read-only",
    enabledSkills: [],
    enabledMcpServers: [],
    authVersion: 7,
    updatedAt: at,
    createdAt: at,
  };
  const candidate = {
    candidateId: BotAvatarCandidateId.make("first"),
    assetId: BotAvatarAssetId.make("11111111-1111-4111-8111-111111111111"),
    label: "First",
  };
  const proposal: BotAvatarProposal = {
    proposalId: BotAvatarProposalId.make("new-avatar"),
    botId: bot.id,
    sourceKind: "builtin_local",
    sourceLabel: "Local",
    prompt: "Space robot",
    previousAvatar: bot.avatar,
    candidates: [candidate],
    status: "pending",
    authVersion: 7,
    expiresAt: at,
    createdAt: at,
  };
  expect(avatarProposalApplyInput(bot, proposal, candidate.candidateId)).toEqual({
    botId: bot.id,
    proposalId: proposal.proposalId,
    candidateId: candidate.candidateId,
    expectedAuthVersion: 7,
    expectedUpdatedAt: at,
  });
  expect(
    avatarProposalApplyInput({ ...bot, authVersion: 8 }, proposal, candidate.candidateId),
  ).toBeNull();
  const changed = { ...bot, avatar: { kind: "image", assetId: candidate.assetId } } as const;
  expect(avatarProposalApplyInput(changed, proposal, candidate.candidateId)).toBeNull();
  const applied = {
    ...proposal,
    status: "applied",
    appliedCandidateId: candidate.candidateId,
  } as const;
  expect(avatarProposalUndoInput(changed, applied, proposal.proposalId)).toEqual({
    botId: bot.id,
    proposalId: proposal.proposalId,
  });
  expect(avatarProposalUndoInput(changed, applied, null)).toBeNull();
  expect(avatarProposalUndoInput(changed, applied, BotAvatarProposalId.make("newer"))).toBeNull();
});

it("keeps candidate confirmation bound to the selected proposal", () => {
  const avatarProposalId = BotAvatarProposalId.make("linked");
  const regenerated = BotAvatarProposalId.make("regenerated");
  const candidateId = BotAvatarCandidateId.make("alternate");
  const proposal = { avatarProposalId };
  expect(
    createProposalAvatarInput(proposal, { proposalId: avatarProposalId, candidateId }),
  ).toEqual({
    avatarCandidateId: candidateId,
  });
  expect(createProposalAvatarInput(proposal, { proposalId: regenerated, candidateId })).toEqual({
    avatarProposalId: regenerated,
    avatarCandidateId: candidateId,
  });
  const avatar = { kind: "emoji", emoji: "🤖" } as const;
  expect(createProposalAvatarInput(proposal, null, avatar)).toEqual({ avatar });
});
