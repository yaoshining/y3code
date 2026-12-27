import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { isBotOriginatedThread } from "@t3tools/client-runtime/state/composer-dispatch";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  BotClientRequestId,
  Y3BotsError,
  isBotBackingProjectId,
  type BotPreviewThreadAssignmentResult,
  type BotThreadBlockingReason,
  type BotThreadAssignment,
  type ContextMenuItem,
  type ProjectId,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, msg, useMessages, Var } from "gt-react";
import { useContext, useState } from "react";
import { DialogWindow } from "../components/DialogWindow";
import { Button } from "../components/ui/button";
import type { MessageResolver } from "../i18n/messages";
import { randomUUID } from "../lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects } from "../state/entities";
import { useAtomCommand } from "../state/use-atom-command";
import { BotDialog, BotModelDisplay, BotPermissionLabel } from "./BotControls";
import { readBotThreadAuthority, y3Bots } from "./state";

const isY3BotsError = Schema.is(Y3BotsError);
const assignLabel = msg("Assign to Bot");
const transferLabel = msg("Transfer to another Bot");
const unassignLabel = msg("Unassign (take over myself)");
const openBotLabel = msg("Open Bot");
const blockingMessages = {
  runtime_request_pending: msg("A runtime request is awaiting a response."),
  turn_active: msg("A turn is still in progress or queued."),
  tool_call_active: msg("An MCP tool call is still active."),
  workspace_preparation_pending: msg("Workspace preparation is awaiting resolution."),
  worker_active: msg("A Bot Worker is still active or settling."),
  child_work_active: msg("Child or background work is still active."),
  handoff_pending: msg("A context transfer or workspace handoff is pending."),
  effect_settling: msg("A thread effect is still settling."),
  provider_work_active: msg("Provider background work is still active."),
  inactive_project: msg("This thread does not belong to an active ordinary project."),
  other_authority: msg("This thread carries another execution authority."),
  guest_link_open: msg("Close this thread's guest link first."),
} satisfies Record<BotThreadBlockingReason, string>;
type AssignmentCandidate = BotPreviewThreadAssignmentResult["candidates"][number];
const candidateMessages = {
  project_not_authorized: msg("This Bot is not authorized for the project."),
  paused: msg("This Bot is paused."),
  provider_incompatible: msg("This Bot’s provider is incompatible with this thread."),
  thread_busy: msg("This thread is busy."),
  inactive_project: blockingMessages.inactive_project,
  other_authority: blockingMessages.other_authority,
  guest_link_open: blockingMessages.guest_link_open,
  already_assigned: msg("This Bot already controls the thread."),
} satisfies Record<NonNullable<AssignmentCandidate["ineligibleReason"]>, string>;

type AssignmentMode = "bot-assign" | "bot-transfer" | "bot-unassign";
export type BotThreadMenuAction = AssignmentMode | "bot-open";
const dialogAtom = Atom.make<{
  threadRef: ScopedThreadRef;
  mode: AssignmentMode;
  id: string;
} | null>(null).pipe(Atom.keepAlive);

export function openBotThreadAssignment(threadRef: ScopedThreadRef, mode: AssignmentMode) {
  appAtomRegistry.set(dialogAtom, { threadRef, mode, id: randomUUID() });
}

export function botThreadMenuItems(
  threadRef: ScopedThreadRef,
  thread: {
    id: ThreadId;
    projectId: ProjectId;
    archivedAt?: string | null;
    source?: { botAssigned?: boolean };
  },
  m: MessageResolver,
): ContextMenuItem<BotThreadMenuAction>[] {
  const { environmentId } = threadRef;
  if (!appAtomRegistry.get(y3Bots.enabledAtom(environmentId))) return [];
  const assignment = readBotThreadAuthority(threadRef)?.assignment;
  const canPreview = appAtomRegistry.get(y3Bots.listEligibleBotsPermissionAtom(environmentId));
  if (assignment || thread.source?.botAssigned === true) {
    return [
      ...(assignment
        ? [{ id: "bot-open" as const, label: m(openBotLabel), separatorBefore: true }]
        : []),
      ...(assignment &&
      canPreview &&
      appAtomRegistry.get(y3Bots.transferThread.permissionAtom(environmentId))
        ? [{ id: "bot-transfer" as const, label: m(transferLabel) }]
        : []),
      ...(canPreview && appAtomRegistry.get(y3Bots.unassignThread.permissionAtom(environmentId))
        ? [{ id: "bot-unassign" as const, label: m(unassignLabel) }]
        : []),
    ];
  }
  const isProjectThread =
    !thread.archivedAt &&
    !isBotOriginatedThread(thread.id) &&
    !isBotBackingProjectId(thread.projectId) &&
    readProjects().some(
      (project) =>
        project.environmentId === environmentId &&
        project.id === thread.projectId &&
        !project.isScratch,
    );
  return isProjectThread &&
    canPreview &&
    appAtomRegistry.get(y3Bots.assignThread.permissionAtom(environmentId))
    ? [{ id: "bot-assign", label: m(assignLabel), separatorBefore: true }]
    : [];
}

export function BotThreadAssignmentActions({
  assignment,
  showBot = true,
}: {
  assignment: BotThreadAssignment;
  showBot?: boolean;
}) {
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, botId } = assignment;
  const enabled = useAtomValue(y3Bots.enabledAtom(environmentId));
  const canPreview = useAtomValue(y3Bots.listEligibleBotsPermissionAtom(environmentId));
  const canTransfer = useAtomValue(y3Bots.transferThread.permissionAtom(environmentId));
  const canUnassign = useAtomValue(y3Bots.unassignThread.permissionAtom(environmentId));
  if (!enabled) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {showBot && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() =>
            void navigate({ to: "/bots/$environmentId/$botId", params: { environmentId, botId } })
          }
        >
          {m(openBotLabel)}
        </Button>
      )}
      {canPreview && canTransfer && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => openBotThreadAssignment(assignment, "bot-transfer")}
        >
          {m(transferLabel)}
        </Button>
      )}
      {canPreview && canUnassign && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => openBotThreadAssignment(assignment, "bot-unassign")}
        >
          {m(unassignLabel)}
        </Button>
      )}
    </div>
  );
}

export function BotThreadAssignmentDialogHost() {
  const registry = useContext(RegistryContext);
  const request = useAtomValue(dialogAtom);
  if (!request) return null;
  const close = () => {
    if (registry.get(dialogAtom) === request) registry.set(dialogAtom, null);
  };
  return (
    <DialogWindow key={request.id} onWindowClosed={close}>
      <BotThreadAssignmentDialog
        threadRef={request.threadRef}
        mode={request.mode}
        onClose={close}
      />
    </DialogWindow>
  );
}

function BotThreadAssignmentDialog({
  threadRef,
  mode,
  onClose,
}: {
  threadRef: ScopedThreadRef;
  mode: AssignmentMode;
  onClose: () => void;
}) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const { environmentId, threadId } = threadRef;
  const canPreview = useAtomValue(y3Bots.listEligibleBotsPermissionAtom(environmentId));
  const command =
    mode === "bot-assign"
      ? y3Bots.assignThread
      : mode === "bot-transfer"
        ? y3Bots.transferThread
        : y3Bots.unassignThread;
  const permitted = useAtomValue(command.permissionAtom(environmentId));
  const previewAtom = y3Bots.previewThreadAssignment(
    canPreview && permitted ? { environmentId, input: { threadId } } : null,
  );
  const preview = useAtomValue(previewAtom);
  const authority = AsyncResult.getOrElse(preview, () => null);
  const canAuthorize = useAtomValue(y3Bots.authorizeProject.permissionAtom(environmentId));
  const assign = useAtomCommand(y3Bots.assignThread, { reportFailure: false });
  const transfer = useAtomCommand(y3Bots.transferThread, { reportFailure: false });
  const unassign = useAtomCommand(y3Bots.unassignThread, { reportFailure: false });
  const [selected, setSelection] = useState<AssignmentCandidate | null>(null);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<BotThreadBlockingReason | "update_failed" | null>(null);
  const [stale, setStale] = useState(false);
  const takingOver = mode === "bot-unassign";
  const blockingReason =
    authority?.busyReasonCode ?? (takingOver ? null : authority?.eligibilityReasonCode);
  const candidates = authority?.candidates ?? [];
  const canChoose = (candidate: AssignmentCandidate) =>
    !!candidate.preview &&
    (candidate.ineligibleReason === null ||
      (mode === "bot-assign" &&
        candidate.ineligibleReason === "project_not_authorized" &&
        candidate.canAuthorizeProject &&
        canAuthorize));
  const choice = candidates.find(
    (candidate) =>
      candidate.botId === selected?.botId &&
      candidate.preview?.confirmationVersion === selected.preview?.confirmationVersion &&
      candidate.ineligibleReason === selected.ineligibleReason &&
      canChoose(candidate),
  );
  const selection = choice?.preview;
  const mustAuthorize = choice?.ineligibleReason === "project_not_authorized";
  const projectName =
    readProjects().find(
      (project) => project.environmentId === environmentId && project.id === authority?.projectId,
    )?.title ?? authority?.projectId;
  const modeMatches =
    authority !== null &&
    (mode === "bot-assign" ? authority.assignment === null : authority.assignment !== null);
  const ready =
    permitted &&
    authority !== null &&
    !preview.waiting &&
    modeMatches &&
    !blockingReason &&
    (takingOver || selection !== undefined);
  const title = m(
    takingOver ? unassignLabel : mode === "bot-transfer" ? transferLabel : assignLabel,
  );
  if (!canPreview || !permitted) return null;
  return (
    <BotDialog
      title={title}
      onClose={onClose}
      description={
        takingOver ? (
          <T>You’ll take over this conversation and regain control of its model and runtime.</T>
        ) : (
          <T>
            The selected Bot will control this conversation with its frozen model and permission
            ceiling.
          </T>
        )
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!ready || pending) return;
        setPending(true);
        setFailure(null);
        setStale(false);
        const current = authority.assignment;
        const common = {
          threadId,
          clientRequestId: BotClientRequestId.make(randomUUID()),
          expectedAuthorityEpoch: authority.authorityEpoch,
        };
        const result =
          takingOver && current
            ? await unassign({
                environmentId,
                input: { ...common, expectedChatId: current.chatId },
              })
            : selection && mode === "bot-transfer" && current
              ? await transfer({
                  environmentId,
                  input: {
                    ...common,
                    expectedChatId: current.chatId,
                    targetBotId: selection.botId,
                    expectedConfirmationVersion: selection.confirmationVersion,
                  },
                })
              : selection && mode === "bot-assign"
                ? await assign({
                    environmentId,
                    input: {
                      ...common,
                      botId: selection.botId,
                      expectedConfirmationVersion: selection.confirmationVersion,
                      ...(mustAuthorize ? { authorizeProject: true } : {}),
                    },
                  })
                : null;
        setPending(false);
        if (result?._tag === "Success") {
          onClose();
          return;
        }
        if (result?._tag !== "Failure") return;
        const error = squashAtomCommandFailure(result);
        const reason = isY3BotsError(error) ? error.blockingReasonCode : undefined;
        const changed =
          reason === undefined &&
          isY3BotsError(error) &&
          (error.code === "confirmation_mismatch" ||
            error.code === "conflict" ||
            error.code === "forbidden");
        setStale(changed);
        if (!changed) setFailure(reason ?? "update_failed");
        setSelection(null);
        registry.refresh(previewAtom);
      }}
      footer={
        <Button size="sm" type="submit" disabled={!ready || pending}>
          {mustAuthorize ? <T>Authorize project &amp; assign</T> : <T>Confirm takeover</T>}
        </Button>
      }
    >
      <p className="text-sm text-muted-foreground">
        <T>
          The thread ID, message history, branch, worktree, and pull request links are preserved. A
          fresh provider session starts without carrying over prior approvals.
        </T>
      </p>
      {stale && (
        <p role="alert" className="text-sm text-destructive">
          <T>
            The Bot policy or thread assignment changed. Review the updated details and confirm
            again.
          </T>
        </p>
      )}
      {failure !== null && (
        <p role="alert" className="text-sm text-destructive">
          {m(
            failure === "update_failed"
              ? msg("Could not update Bot assignment.")
              : blockingMessages[failure],
          )}
        </p>
      )}
      {AsyncResult.isInitial(preview) && (
        <p className="text-sm text-muted-foreground">
          <T>Loading…</T>
        </p>
      )}
      {AsyncResult.isFailure(preview) && (
        <p role="alert" className="text-sm text-destructive">
          <T>Could not load Bot assignment options.</T>
        </p>
      )}
      {blockingReason && (
        <div role="alert" className="rounded-md border px-3 py-2 text-sm">
          <p>{m(blockingMessages[blockingReason])}</p>
          {authority?.busyReasonCode && (
            <p className="text-muted-foreground">
              <T>
                Wait for the work to finish, resolve any pending approval, or stop the active turn
                in the thread. This dialog won’t stop it for you.
              </T>
            </p>
          )}
        </div>
      )}
      {authority !== null && !modeMatches && (
        <p role="alert" className="text-sm text-destructive">
          <T>The assignment changed. Close this dialog and reopen the thread menu.</T>
        </p>
      )}
      {(authority !== null || AsyncResult.isFailure(preview)) && !preview.waiting && (
        <Button
          type="button"
          size="xs"
          variant="outline"
          onClick={() => {
            setSelection(null);
            registry.refresh(previewAtom);
          }}
        >
          <T>Refresh assignment options</T>
        </Button>
      )}
      {mustAuthorize && (
        <p role="status" className="text-sm">
          <T>
            Confirm to grant this Bot ongoing access to <Var>{projectName}</Var> and assign the
            thread. You can revoke access in Bot settings.
          </T>
        </p>
      )}
      {!takingOver &&
        modeMatches &&
        (candidates.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            <T>No eligible Bots for this project.</T>
          </p>
        ) : (
          <fieldset className="grid gap-2" disabled={pending || preview.waiting}>
            <legend className="mb-2 text-sm font-medium">
              <T>Choose a Bot</T>
            </legend>
            {candidates.map((candidate) => (
              <label
                key={candidate.botId}
                className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm"
              >
                <input
                  className="mt-1"
                  type="radio"
                  name="assignment-bot"
                  checked={choice?.botId === candidate.botId}
                  disabled={!canChoose(candidate) || !!blockingReason}
                  onChange={() => setSelection(candidate)}
                />
                <span className="grid gap-1">
                  <strong>{candidate.botName}</strong>
                  <span className="text-muted-foreground">
                    {candidate.role}
                    {candidate.preview ? ` · ${candidate.preview.providerDriver}` : null}
                  </span>
                  {candidate.ineligibleReason && (
                    <span className="text-muted-foreground">
                      {m(candidateMessages[candidate.ineligibleReason])}
                    </span>
                  )}
                  {candidate.preview && (
                    <span>
                      <BotModelDisplay
                        environmentId={environmentId}
                        selection={candidate.preview.frozenModelSelection}
                      />{" "}
                      · <BotPermissionLabel mode={candidate.preview.effectiveCeiling} />
                    </span>
                  )}
                </span>
              </label>
            ))}
          </fieldset>
        ))}
      {takingOver && modeMatches && authority.assignment && (
        <p className="text-sm">
          <T>
            Currently assigned to <Var>{authority.assignment.botName}</Var>.
          </T>
        </p>
      )}
    </BotDialog>
  );
}
