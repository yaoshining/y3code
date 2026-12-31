import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { botAvatarGenerationFailureReason } from "@t3tools/client-runtime/state/y3Bots";
import type {
  BotAvatarGenerationFailureReason,
  BotAvatarProposal,
  BotChatId,
  BotImageGenConfig,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { msg, useMessages } from "gt-react";
import { useContext, useState } from "react";
import { toastManager } from "../components/ui/toast";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { configuredImageHarness, isImageSourceReady, localAvatarVariation } from "./botImageGen";
import { y3Bots } from "./state";
import { useBotAvatarRequest } from "./useBotAvatarRequest";

export const avatarGenerationMessages = {
  cancelled: msg("Avatar generation cancelled. The original avatar was not changed."),
  timeout: msg(
    "Avatar generation timed out before completing. The original avatar was not changed.",
  ),
  harness_unavailable: msg(
    "The selected harness and model are no longer available or authenticated on this host.",
  ),
  generation_failed: msg("Generation failed. The original avatar was not changed."),
} satisfies Record<BotAvatarGenerationFailureReason, string>;

export function useBotAvatarGeneration({
  environmentId,
  botId,
  chatId,
  initialPrompt = "",
  previousProposal,
  targetId,
  active = true,
}: {
  environmentId: EnvironmentId;
  botId?: BotId;
  chatId?: BotChatId;
  initialPrompt?: string;
  previousProposal?: BotAvatarProposal;
  targetId?: string;
  active?: boolean;
}) {
  const resolve = useMessages();
  const registry = useContext(RegistryContext);
  const capabilityAtom = y3Bots.getAvatarCapabilities({ environmentId, input: {} });
  const capabilityQuery = useEnvironmentQuery(active ? capabilityAtom : null);
  const capabilities = capabilityQuery.data;
  const verifiedCapabilities =
    capabilityQuery.isSuccess && !capabilityQuery.isPending ? capabilities : null;
  const target = JSON.stringify([
    environmentId,
    botId,
    chatId,
    targetId,
    previousProposal?.proposalId,
  ]);
  const request = useBotAvatarRequest(environmentId, active, target);
  const [draftTarget, setDraftTarget] = useState(target);
  const [prompt, setPrompt] = useState(() => initialPrompt.slice(0, 2048));
  const [sourceOverride, setSource] = useState<BotImageGenConfig["mode"] | null>(null);
  const [proposal, setProposal] = useState<BotAvatarProposal | null>(null);
  const [failure, setFailure] = useState<BotAvatarGenerationFailureReason | null>(null);
  const allowed = useAtomValue(y3Bots.generateAvatarCandidates.permissionAtom(environmentId));
  const generate = useAtomCommand(y3Bots.generateAvatarCandidates, { reportFailure: false });
  const discard = useAtomCommand(y3Bots.discardAvatarProposal, {
    reportFailure: false,
    reportDefect: false,
  });
  if (target !== draftTarget) {
    setDraftTarget(target);
    setPrompt(initialPrompt.slice(0, 2048));
    setSource(null);
    setProposal(null);
    setFailure(null);
  }
  const lastProposal = proposal ?? previousProposal;
  const source =
    sourceOverride ?? previousProposal?.sourceKind ?? capabilities?.imageGenConfig.mode ?? null;
  const harness = source === "harness" ? configuredImageHarness(verifiedCapabilities) : undefined;
  const ready =
    source !== null &&
    isImageSourceReady(source, source === "harness" ? verifiedCapabilities : capabilities);
  const canGenerate = active && ready && allowed && !request.pending && prompt.trim() !== "";

  async function discardProposal(proposal: BotAvatarProposal) {
    const result = await discard({
      environmentId,
      input: { botId: proposal.botId, proposalId: proposal.proposalId },
    });
    if (result._tag === "Failure") console.warn("[y3Bots] Could not discard avatar proposal.");
  }

  async function runGeneration(onGenerate: (proposal: BotAvatarProposal) => void) {
    if (!canGenerate || source === null) return;
    if (source === "harness") {
      const current = registry.get(capabilityAtom);
      if (
        current._tag !== "Success" ||
        current.waiting ||
        current.value !== verifiedCapabilities ||
        !harness
      )
        return;
    }
    const requestId = request.start();
    if (requestId === null) return;
    const finishReview = y3Bots.beginAvatarProposalReview(
      registry,
      environmentId,
      botId,
      requestId,
    );
    setSource(source);
    setFailure(null);
    const result = await generate({
      environmentId,
      input: {
        prompt: prompt.trim(),
        source,
        requestId,
        ...(harness
          ? { expectedHarnessId: harness.providerInstanceId, expectedModel: harness.model }
          : {}),
        ...localAvatarVariation(source, lastProposal?.proposalId),
        ...(botId === undefined ? {} : { botId }),
        ...(chatId === undefined ? {} : { chatId }),
      },
    });
    const accepted = request.finish(requestId);
    finishReview(
      result._tag === "Success" ? result.value : null,
      accepted && result._tag === "Success",
    );
    if (!accepted) {
      // Keep the proposal hidden even if the host cannot discard it.
      if (result._tag === "Success") await discardProposal(result.value);
      return;
    }
    if (result._tag === "Failure") {
      const reason = botAvatarGenerationFailureReason(result.cause) ?? "generation_failed";
      if (reason === "harness_unavailable") capabilityQuery.refresh();
      setFailure(reason);
    } else {
      if (lastProposal) void discardProposal(lastProposal);
      setProposal(result.value);
      onGenerate(result.value);
    }
  }

  function cancelGeneration({ dismissing = false } = {}) {
    if ((!request.canCancel && !dismissing) || !request.cancel()) return;
    setFailure("cancelled");
    if (dismissing) toastManager.add({ title: resolve(avatarGenerationMessages.cancelled) });
  }

  return {
    capabilities,
    source,
    chooseSource: (value: BotImageGenConfig["mode"]) => {
      setSource(value);
      setFailure(null);
    },
    prompt,
    setPrompt,
    pending: request.pending,
    harness,
    capabilityQuery,
    failure,
    proposal,
    lastProposal,
    ready,
    canGenerate,
    canCancel: request.canCancel,
    runGeneration,
    cancelGeneration,
  };
}
