import {
  atomCommandFailureMessage,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { isBotCreateOutcomeUnknown } from "@t3tools/client-runtime/state/y3Bots";
import type {
  BotClientRequestId,
  BotCreateProposal,
  BotDetail,
  BotRecord,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations, useEnvironmentConnection } from "../state/presentation";
import { useAtomCommand } from "../state/use-atom-command";
import { botCapabilityFailureReason, botCapabilityMessage } from "./botCapability";
import { y3Bots } from "./state";

export type BotCreateAttempt =
  | { clientRequestId: BotClientRequestId }
  | { proposal: Pick<BotCreateProposal, "proposalId" | "sourceThreadId"> };

type Feedback =
  | { kind: "idle" | "checking" | "unverified" | "missing" | "deleted" | "closed" }
  | { kind: "failed"; cause: Cause.Cause<unknown> };

export function useBotCreateOutcome({
  environmentId,
  onCreated,
  onProposalRead,
  onUncertain,
  active = true,
}: {
  environmentId: EnvironmentId;
  onCreated: (botId: BotId, bot?: BotRecord) => void;
  onProposalRead?: (proposal: BotCreateProposal) => void;
  onUncertain?: (attempt: BotCreateAttempt) => void;
  active?: boolean;
}) {
  const { connection } = useEnvironmentConnection(environmentId);
  const connected = connection?.phase === "connected";
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState<{
    environmentId: EnvironmentId;
    attempt: BotCreateAttempt;
  } | null>(null);
  const [feedback, setFeedback] = useState<Feedback>({ kind: "idle" });
  const lifetime = useRef<AbortController | null>(null);
  const check = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const readReceipt = useAtomCommand(y3Bots.getCreateReceipt, { reportFailure: false });
  const readProposals = useAtomCommand(y3Bots.readCreateProposals, { reportFailure: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Ignore mutation completions after the surface unmounts.
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => {
      controller.abort();
      check.current?.abort();
    };
  }, []);

  function markUncertain(attempt: BotCreateAttempt) {
    setUncertain({ environmentId, attempt });
    setFeedback({ kind: "checking" });
  }

  function reset() {
    check.current?.abort();
    setUncertain(null);
    setFeedback({ kind: "idle" });
  }

  function checkStatus() {
    setFeedback({ kind: "checking" });
    setUncertain((current) => current && { ...current });
  }

  const reconcile = useStableCallback(async (attempt: BotCreateAttempt, signal: AbortSignal) => {
    if ("proposal" in attempt) {
      const { sourceThreadId, proposalId } = attempt.proposal;
      const result = await readProposals({ environmentId, input: { sourceThreadId } }, { signal });
      if (signal.aborted) return;
      const proposal =
        result._tag === "Success"
          ? result.value.find(
              (entry) => entry.proposalId === proposalId && entry.sourceThreadId === sourceThreadId,
            )
          : undefined;
      if (!proposal) {
        setFeedback({ kind: "unverified" });
        return;
      }
      onProposalRead?.(proposal);
      setUncertain(null);
      if (proposal.createdBotId) onCreated(proposal.createdBotId);
      else setFeedback({ kind: proposal.status === "pending" ? "missing" : "closed" });
      return;
    }
    const result = await readReceipt({ environmentId, input: attempt }, { signal });
    if (signal.aborted) return;
    if (result._tag === "Failure") {
      setFeedback({ kind: "unverified" });
      return;
    }
    setUncertain(null);
    if (result.value.status === "created") {
      appAtomRegistry.refresh(y3Bots.list({ environmentId, input: {} }));
      onCreated(result.value.bot.bot.id, result.value.bot.bot);
    } else {
      setFeedback({ kind: result.value.status });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- On reconnect, make a cancellable read only; never replay a write.
  useEffect(() => {
    if (!active || !connected || uncertain?.environmentId !== environmentId) return;
    const controller = new AbortController();
    check.current = controller;
    void reconcile(uncertain.attempt, controller.signal).catch(() => {
      if (!controller.signal.aborted) setFeedback({ kind: "unverified" });
    });
    return () => controller.abort();
  }, [active, connected, environmentId, reconcile, uncertain]);

  const blocked = !connected || uncertain !== null || feedback.kind === "closed";

  function submit<E>(
    attempt: BotCreateAttempt,
    run: () => Promise<AtomCommandResult<BotDetail, E>>,
    showSpecificFailure?: (cause: Cause.Cause<E>) => boolean,
  ) {
    const signal = lifetime.current?.signal;
    if (
      !signal ||
      signal.aborted ||
      blocked ||
      lock.current ||
      appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) !==
        "connected"
    )
      return;
    lock.current = true;
    setPending(true);
    setFeedback({ kind: "idle" });
    return Promise.resolve()
      .then(run)
      .catch((error: unknown) => AsyncResult.failure<BotDetail, E>(Cause.die(error)))
      .then((result) => {
        if (signal.aborted) return;
        if (result._tag === "Success") onCreated(result.value.bot.id, result.value.bot);
        else if (isBotCreateOutcomeUnknown(result)) {
          markUncertain(attempt);
          onUncertain?.(attempt);
        } else if (!showSpecificFailure?.(result.cause)) {
          setFeedback({ kind: "failed", cause: result.cause });
        }
      })
      .finally(() => {
        lock.current = false;
        if (!signal.aborted) setPending(false);
      });
  }

  return {
    blocked,
    connected,
    pending,
    uncertain,
    feedback,
    submit,
    reset,
    checkStatus,
    markUncertain,
  };
}

export function BotCreateOutcomeNotice({
  connected,
  uncertain,
  feedback,
  checkStatus,
  className,
}: Pick<
  ReturnType<typeof useBotCreateOutcome>,
  "connected" | "uncertain" | "feedback" | "checkStatus"
> & { className?: string }) {
  const gt = useGT();
  const m = useMessages();
  const reason = feedback.kind === "failed" ? botCapabilityFailureReason(feedback.cause) : null;
  const failure = reason
    ? botCapabilityMessage(m, reason)
    : feedback.kind === "failed"
      ? atomCommandFailureMessage(feedback, m)
      : null;
  const message =
    feedback.kind === "unverified" ? (
      <T>Could not confirm whether the Bot was created. Check its status before trying again.</T>
    ) : uncertain ? (
      <T>
        Connection was lost while creating the Bot. Its status will be checked when the host is
        connected.
      </T>
    ) : feedback.kind === "missing" ? (
      <T>The host confirmed the Bot was not created. You can try again.</T>
    ) : feedback.kind === "deleted" ? (
      <T>The Bot was created and has since been deleted. You can create a new Bot.</T>
    ) : feedback.kind === "closed" ? (
      <T>This Bot creation proposal is no longer pending.</T>
    ) : failure ? (
      gt`Could not create the Bot: ${{ failure }}`
    ) : null;
  if (connected && !message) return null;
  return (
    <div className={cn("grid gap-2", className)}>
      {!connected && (
        <Alert variant="warning">
          <AlertDescription>
            <T>The host is disconnected or reconnecting. Bot creation is unavailable.</T>
          </AlertDescription>
        </Alert>
      )}
      {message && (
        <Alert variant={failure ? "error" : "warning"}>
          <AlertDescription>{message}</AlertDescription>
          {feedback.kind === "unverified" && (
            <AlertAction>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!connected}
                onClick={checkStatus}
              >
                <T>Check status</T>
              </Button>
            </AlertAction>
          )}
        </Alert>
      )}
    </div>
  );
}
