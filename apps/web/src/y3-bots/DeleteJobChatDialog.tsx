import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { botFailureCode } from "@t3tools/client-runtime/state/y3Bots";
import {
  BotClientRequestId,
  Y3BotsError,
  type BotChat,
  type BotChatDeletionReport,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, Var } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";
import * as Schema from "effect/Schema";
import { useComposerDraftStore } from "../composerDraftStore";
import { releaseComposerDraftUploads } from "../lib/composerDraftUploads";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { randomUUID } from "../lib/utils";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotDialog } from "./BotControls";
import { BotDeletionWorktrees } from "./BotDeletionReports";
import { openBotThreadAssignment } from "./BotThreadAssignmentDialog";
import { y3Bots } from "./state";

const isBotsError = Schema.is(Y3BotsError);

function deletionError(code: string | undefined, fallback: ReactNode) {
  switch (code) {
    case "forbidden":
      return <T>This connection cannot delete Job Chats.</T>;
    case "deleted":
    case "not_found":
      return <T>Chat not found</T>;
    case "impact_changed":
    case "confirmation_mismatch":
      return <T>The impact changed. Review the updated preview and confirm again.</T>;
    default:
      return fallback;
  }
}

function didDeleteThread(report: BotChatDeletionReport) {
  return report.status === "completed" || report.completedSteps.includes("threads_deleted");
}

function clearDeletedJobDraft(environmentId: EnvironmentId, chat: BotChat) {
  const ref = scopeThreadRef(environmentId, chat.threadId);
  releaseComposerDraftUploads(ref);
  useComposerDraftStore.getState().clearDraftThread(ref);
}

export function DeleteJobChatDialog({
  environmentId,
  chat,
  onClose,
  onDeleted,
}: {
  environmentId: EnvironmentId;
  chat: BotChat;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [impactChanged, setImpactChanged] = useState(false);
  const [pending, setPending] = useState(false);
  const [requestId, setRequestId] = useState<BotClientRequestId | null>(null);
  const [receipt, setReceipt] = useState<BotChatDeletionReport | null>(null);
  const [checkingReport, setCheckingReport] = useState(false);
  const [failed, setFailed] = useState<{ code: string | undefined } | null>(null);
  const reportPermission = y3Bots.getChatDeletionReportPermissionAtom(environmentId);
  const canReadReport = useAtomValue(reportPermission);
  if (!canReadReport) {
    if (receipt) setReceipt(null);
    if (checkingReport) setCheckingReport(false);
    if (confirmation) setConfirmation(null);
  }
  const canDelete = useAtomValue(y3Bots.deleteChat.permissionAtom(environmentId));
  const canPreview = useAtomValue(y3Bots.previewDeleteChatPermissionAtom(environmentId));
  const canUnassign = useAtomValue(y3Bots.unassignThread.permissionAtom(environmentId));
  const remove = useAtomCommand(y3Bots.deleteChat, { reportFailure: false, reportDefect: false });
  const input = { botId: chat.botId, chatId: chat.id };
  const preview = useEnvironmentQuery(
    y3Bots.previewDeleteChat(
      chat.kind === "job" && !receipt && canPreview ? { environmentId, input } : null,
    ),
  );
  const checked = useEnvironmentQuery(
    y3Bots.getChatDeletionReport(
      canReadReport && checkingReport
        ? {
            environmentId,
            input: { ...input, ...(receipt ? { deletionId: receipt.deletionId } : {}) },
          }
        : null,
    ),
  );
  const report = canReadReport ? (checked.data ?? receipt) : null;
  const verifiedDeletion = checked.data !== null && didDeleteThread(checked.data);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- recover draft cleanup if a report confirms a deletion whose RPC response was lost
  useEffect(() => {
    if (verifiedDeletion) clearDeletedJobDraft(environmentId, chat);
  }, [chat, environmentId, verifiedDeletion]);
  const checkError =
    checked.error &&
    deletionError(
      isBotsError(checked.failure) ? checked.failure.code : undefined,
      <T>Could not load the deletion report.</T>,
    );
  const impact = preview.data;
  const assigned = chat.kind === "assigned" || impact?.disposition === "assigned_unassign_only";
  const protectedHome = chat.kind === "home" || impact?.disposition === "home_protected";
  const deletable = !assigned && !protectedHome && impact?.disposition === "deletable";
  const ready =
    deletable &&
    preview.isSuccess &&
    !preview.isPending &&
    !pending &&
    !checked.isPending &&
    canPreview &&
    canDelete;
  const close = () => {
    if (!pending) onClose();
  };
  function closeReport() {
    if (report && didDeleteThread(report)) onDeleted();
    close();
  }
  function checkReport() {
    if (checkingReport) checked.refresh();
    else setCheckingReport(true);
  }
  async function confirmDeletion() {
    if (!ready || confirmation !== impact.impactVersion) return;
    const clientRequestId = requestId ?? BotClientRequestId.make(randomUUID());
    setRequestId(clientRequestId);
    setPending(true);
    setConfirmation(null);
    setFailed(null);
    const result = await remove({
      environmentId,
      input: { ...input, impactVersion: impact.impactVersion, clientRequestId },
    });
    setPending(false);
    if (result._tag === "Success") {
      const deleted = didDeleteThread(result.value);
      if (deleted) clearDeletedJobDraft(environmentId, chat);
      if (appAtomRegistry.get(reportPermission)) {
        setReceipt(result.value);
      } else {
        if (deleted) onDeleted();
        onClose();
      }
      return;
    }
    const code = botFailureCode(result.cause);
    if (code === "impact_changed" || code === "confirmation_mismatch") {
      setRequestId(null);
      setCheckingReport(false);
      setImpactChanged(true);
      preview.refresh();
    } else {
      setFailed({ code });
    }
  }
  if (report) {
    return (
      <BotDialog
        title={<T>Job Chat deletion report</T>}
        description={
          <T>
            Cleanup results for <Var>{chat.title}</Var>.
          </T>
        }
        onClose={closeReport}
        footer={
          <>
            <Button
              variant="outline"
              disabled={checked.isPending || !canReadReport}
              onClick={checkReport}
            >
              <T>Re-check report</T>
            </Button>
            <Button onClick={closeReport}>
              <T>Close</T>
            </Button>
          </>
        }
      >
        {report.status === "running" && (
          <p role="status">
            <T>Deletion cleanup is still running.</T>
          </p>
        )}
        {(report.status === "failed" || report.lastError) && (
          <p role="alert" className="text-sm">
            {deletionError(report.lastError ?? undefined, <T>Deletion cleanup did not finish.</T>)}
          </p>
        )}
        {checkError && (
          <p role="alert" className="text-sm">
            {checkError}
          </p>
        )}
        <h3 className="text-sm font-semibold">
          <T>Preserved worktrees</T>
        </h3>
        {report.status === "completed" && !report.preservedWorktrees.length && (
          <p>
            <T>No worktrees were preserved.</T>
          </p>
        )}
        <BotDeletionWorktrees worktrees={report.preservedWorktrees} />
      </BotDialog>
    );
  }
  return (
    <BotDialog
      title={protectedHome || assigned ? chat.title : <T>Permanently delete Job Chat</T>}
      description={
        protectedHome ? (
          <T>Home Chat cannot be deleted individually.</T>
        ) : assigned ? (
          <T>
            Assigned project threads cannot be deleted here. Unassign this thread to keep the
            original conversation.
          </T>
        ) : (
          <T>
            Review what deleting <Var>{chat.title}</Var> will affect. Its conversation cannot be
            recovered.
          </T>
        )
      }
      onClose={close}
      footer={
        <>
          <Button variant="outline" disabled={pending} onClick={close}>
            <T>Cancel</T>
          </Button>
          {assigned ? (
            <Button
              disabled={!canUnassign}
              onClick={() => {
                onClose();
                openBotThreadAssignment(
                  scopeThreadRef(environmentId, chat.threadId),
                  "bot-unassign",
                );
              }}
            >
              <T>Unassign &amp; keep original thread</T>
            </Button>
          ) : (
            deletable && (
              <Button
                variant="destructive"
                disabled={!ready || confirmation !== impact.impactVersion}
                onClick={() => void confirmDeletion()}
              >
                {pending ? <T>Deleting Job Chat…</T> : <T>Permanently delete</T>}
              </Button>
            )
          )}
        </>
      }
    >
      {protectedHome || assigned ? null : !canPreview || !canDelete ? (
        <p>
          <T>This connection cannot delete Job Chats.</T>
        </p>
      ) : (
        <>
          {impactChanged && (
            <p role="alert" className="text-sm text-warning-foreground">
              <T>The impact changed. Review the updated preview and confirm again.</T>
            </p>
          )}
          {failed && (
            <p role="alert" className="text-sm">
              {deletionError(
                failed.code,
                <T>Deletion could not be confirmed. Check the report before trying again.</T>,
              )}
            </p>
          )}
          {checkingReport && !checked.isPending && (
            <p role="status" className="text-sm">
              {checkError ?? <T>No deletion report was found.</T>}
            </p>
          )}
          {failed && canReadReport && (
            <div>
              <Button variant="outline" disabled={checked.isPending} onClick={checkReport}>
                <T>Check deletion report</T>
              </Button>
            </div>
          )}
          {preview.isPending && (
            <p role="status">
              <T>Checking deletion impact…</T>
            </p>
          )}
          {preview.error && (
            <div className="grid justify-items-start gap-2">
              <p role="alert">
                {deletionError(
                  isBotsError(preview.failure) ? preview.failure.code : undefined,
                  <T>Could not check the deletion impact.</T>,
                )}
              </p>
              <Button variant="outline" onClick={preview.refresh}>
                <T>Retry</T>
              </Button>
            </div>
          )}
          {deletable && preview.isSuccess && !preview.isPending && (
            <>
              <dl className="grid grid-cols-[1fr_auto] gap-2 text-sm tabular-nums">
                <dt>
                  <T>Active runs to stop</T>
                </dt>
                <dd>{impact.activeRuns}</dd>
                <dt>
                  <T>Queued messages to cancel</T>
                </dt>
                <dd>{impact.queuedMessages}</dd>
                <dt>
                  <T>Workers affected</T>
                </dt>
                <dd>{impact.workers}</dd>
                <dt>
                  <T>Automations to pause and retarget</T>
                </dt>
                <dd>{impact.automations}</dd>
                <dt>
                  <T>Worktrees</T>
                </dt>
                <dd>{impact.worktrees.length}</dd>
              </dl>
              <BotDeletionWorktrees worktrees={impact.worktrees} />
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  checked={confirmation === impact.impactVersion}
                  disabled={!ready}
                  onCheckedChange={(checked) =>
                    setConfirmation(checked ? impact.impactVersion : null)
                  }
                />
                <T>I reviewed the impact and want to permanently delete this Job Chat.</T>
              </label>
            </>
          )}
        </>
      )}
    </BotDialog>
  );
}
