import { useAtomValue } from "@effect/atom-react";
import type {
  BotAvatarCandidateId,
  BotAvatarProposal,
  BotAvatarProposalId,
  BotChatId,
  BotRecord,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { T, useMessages } from "gt-react";
import { ImagePlusIcon } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarCandidates } from "./BotAvatarCandidates";
import { BotAvatarGenerator } from "./BotAvatarGenerator";
import { avatarProposalApplyInput, avatarProposalUndoInput } from "./botAvatarProposal.logic";
import { BotCard, BotDialog } from "./BotControls";
import { imageSourceLabels } from "./botImageGen";
import { y3Bots } from "./state";
import { useBotAvatarGeneration } from "./useBotAvatarGeneration";
import { useRefreshBotProposals } from "./useRefreshBotProposals";

export function BotAvatarGenerationAction({
  environmentId,
  bot,
  chatId,
}: {
  environmentId: EnvironmentId;
  bot: BotRecord;
  chatId: BotChatId;
}) {
  const canGenerate = useAtomValue(y3Bots.generateAvatarCandidates.permissionAtom(environmentId));
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!canGenerate || bot.status !== "active"}
        onClick={() => setOpen(true)}
      >
        <ImagePlusIcon />
        <T>Generate AI avatar</T>
      </Button>
      {open && (
        <BotAvatarGenerationDialog
          environmentId={environmentId}
          botId={bot.id}
          chatId={chatId}
          active={canGenerate && bot.status === "active"}
          title={<T>Generate AI avatar</T>}
          description={
            <T>
              Generate two candidates to review in chat. Your current avatar stays unchanged until
              you apply one.
            </T>
          }
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function BotAvatarGenerationDialog({
  environmentId,
  botId,
  chatId,
  active,
  previousProposal,
  title,
  description,
  onClose,
}: {
  environmentId: EnvironmentId;
  botId: BotRecord["id"];
  chatId: BotChatId;
  active: boolean;
  previousProposal?: BotAvatarProposal;
  title: ReactNode;
  description: ReactNode;
  onClose: () => void;
}) {
  const generation = useBotAvatarGeneration({
    environmentId,
    botId,
    targetId: chatId,
    active,
    ...(previousProposal ? { initialPrompt: previousProposal.prompt, previousProposal } : {}),
  });
  return (
    <BotDialog
      width="avatar"
      title={title}
      description={description}
      onClose={() => {
        generation.cancelGeneration({ dismissing: true });
        onClose();
      }}
    >
      <BotAvatarGenerator
        environmentId={environmentId}
        generation={generation}
        disabled={false}
        onGenerate={onClose}
      />
    </BotDialog>
  );
}

export function BotAvatarProposals({
  environmentId,
  bot,
  chatId,
  runRevision,
}: {
  environmentId: EnvironmentId;
  bot: BotRecord;
  chatId: BotChatId;
  runRevision: string | null;
}) {
  const query = useEnvironmentQuery(
    y3Bots.listAvatarProposals({ environmentId, input: { botId: bot.id } }),
  );
  const detail = useEnvironmentQuery(y3Bots.get({ environmentId, input: { botId: bot.id } }));
  useRefreshBotProposals(runRevision, query.refresh);
  const undoableProposalId = query.data?.undoableProposalId ?? null;
  const visible = query.data?.proposals.filter(
    ({ status, proposalId }) =>
      status === "pending" || status === "discarded" || proposalId === undoableProposalId,
  );
  if (!visible?.length) return null;
  return (
    <div className="grid gap-2 py-2">
      {visible.map((proposal) => (
        <BotAvatarProposalCard
          key={proposal.proposalId}
          environmentId={environmentId}
          bot={bot}
          chatId={chatId}
          proposal={proposal}
          undoableProposalId={undoableProposalId}
          onConflict={() => {
            query.refresh();
            detail.refresh();
          }}
        />
      ))}
    </div>
  );
}

function BotAvatarProposalCard({
  environmentId,
  bot,
  chatId,
  proposal,
  undoableProposalId,
  onConflict,
}: {
  environmentId: EnvironmentId;
  bot: BotRecord;
  chatId: BotChatId;
  proposal: BotAvatarProposal;
  undoableProposalId: BotAvatarProposalId | null;
  onConflict: () => void;
}) {
  const resolve = useMessages();
  const canApply = useAtomValue(y3Bots.applyAvatarProposal.permissionAtom(environmentId));
  const canDiscard = useAtomValue(y3Bots.discardAvatarProposal.permissionAtom(environmentId));
  const canGenerate = useAtomValue(y3Bots.generateAvatarCandidates.permissionAtom(environmentId));
  const canUndo = useAtomValue(y3Bots.undoAvatarChange.permissionAtom(environmentId));
  const apply = useAtomCommand(y3Bots.applyAvatarProposal);
  const discard = useAtomCommand(y3Bots.discardAvatarProposal);
  const undo = useAtomCommand(y3Bots.undoAvatarChange);
  const [selected, setSelected] = useState<BotAvatarCandidateId | null>(null);
  const [pending, setPending] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  const [finished, setFinished] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const lock = useRef(false);
  const applyInput = avatarProposalApplyInput(bot, proposal, selected);
  const undoInput = avatarProposalUndoInput(bot, proposal, undoableProposalId);
  const outdated =
    proposal.status === "pending" &&
    (conflicted ||
      avatarProposalApplyInput(bot, proposal, proposal.candidates[0]?.candidateId ?? null) ===
        null);
  const discardInput = { botId: bot.id, proposalId: proposal.proposalId };
  function start() {
    if (lock.current) return false;
    lock.current = true;
    setPending(true);
    return true;
  }
  function end() {
    lock.current = false;
    setPending(false);
  }
  function reportConflict(cause: Cause.Cause<unknown>) {
    const error = Option.getOrUndefined(Cause.findErrorOption(cause));
    if (error && typeof error === "object" && "code" in error && error.code === "conflict") {
      setConflicted(true);
      onConflict();
    }
  }
  if (finished || proposal.status === "discarded") {
    return (
      <BotCard className="p-3 text-sm">
        <p role="status">
          <T>Kept the original avatar</T>
        </p>
      </BotCard>
    );
  }
  return (
    <BotCard className="grid gap-3 p-3 sm:p-4">
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold">
            {proposal.status === "applied" ? (
              <T>Bot avatar replaced</T>
            ) : (
              <T>Bot avatar proposal</T>
            )}
          </h3>
          <Badge variant="outline">{resolve(imageSourceLabels[proposal.sourceKind])}</Badge>
        </div>
        <p className="max-h-28 overflow-auto text-sm wrap-break-word text-muted-foreground">
          {proposal.prompt}
        </p>
      </header>
      {undoInput ? (
        <div className="flex items-center gap-3">
          <BotAvatar avatar={bot.avatar} environmentId={environmentId} botId={bot.id} />
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!canUndo || pending}
            onClick={async () => {
              if (!canUndo || !undoInput || !start()) return;
              const result = await undo({ environmentId, input: undoInput });
              if (result._tag === "Failure") reportConflict(result.cause);
              end();
            }}
          >
            <T>Restore original avatar</T>
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="grid justify-items-center gap-1 text-xs text-muted-foreground">
              <BotAvatar avatar={bot.avatar} environmentId={environmentId} botId={bot.id} large />
              <T>Current avatar</T>
            </div>
            <BotAvatarCandidates
              environmentId={environmentId}
              proposal={proposal}
              selected={selected}
              onSelect={setSelected}
              disabled={pending}
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="silk"
              disabled={!canApply || pending || outdated || !applyInput}
              onClick={async () => {
                if (!canApply || !applyInput || outdated || !start()) return;
                const result = await apply({ environmentId, input: applyInput });
                if (result._tag === "Failure") reportConflict(result.cause);
                end();
              }}
            >
              <T>Replace with new avatar</T>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canGenerate || !canDiscard || pending || bot.status !== "active"}
              onClick={() => setRegenerating(true)}
            >
              <T>Regenerate</T>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!canDiscard || pending}
              onClick={async () => {
                if (!canDiscard || !start()) return;
                const result = await discard({ environmentId, input: discardInput });
                if (result._tag === "Success") setFinished(true);
                end();
              }}
            >
              <T>Keep original avatar</T>
            </Button>
          </div>
        </>
      )}
      {regenerating && (
        <BotAvatarGenerationDialog
          environmentId={environmentId}
          botId={bot.id}
          chatId={chatId}
          active={
            canGenerate && canDiscard && proposal.status === "pending" && bot.status === "active"
          }
          previousProposal={proposal}
          title={<T>Regenerate</T>}
          description={<T>Your current avatar stays unchanged until you apply a candidate.</T>}
          onClose={() => setRegenerating(false)}
        />
      )}
      {(outdated || conflicted) && (
        <p role="alert" className="text-sm text-warning-foreground">
          <T>
            The Bot changed since this proposal. Refresh or generate new candidates before replacing
            its avatar.
          </T>
        </p>
      )}
    </BotCard>
  );
}
