import { useAtomValue } from "@effect/atom-react";
import type { BotDeletionReport, BotPreservedWorktree } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, msg, useMessages } from "gt-react";
import { useEffect } from "react";
import { DialogWindow } from "../components/DialogWindow";
import { Button } from "../components/ui/button";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { BotDialog } from "./BotControls";
import { y3Bots } from "./state";

const selectedReport = Atom.make<{
  environmentId: EnvironmentId;
  report: BotDeletionReport;
} | null>(null).pipe(Atom.keepAlive);
const unverifiedOwnership = msg("Bot ownership could not be verified.");
const unverifiedRepository = msg("The worktree or its repository could not be verified.");
const unverifiedRemote = msg("The upstream Git state could not be verified.");
const unconfirmedCleanup = msg("Cleanup could not be confirmed.");
const reasonLabels: Readonly<Record<string, string>> = {
  ownership_unverified: unverifiedOwnership,
  outside_managed_root: unverifiedOwnership,
  invalid_path: unverifiedOwnership,
  repository_unverified: unverifiedRepository,
  registration_unverified: unverifiedRepository,
  upstream_unverified: unverifiedRemote,
  remote_unverified: unverifiedRemote,
  cleanup_deferred: unconfirmedCleanup,
  inspection_changed: unconfirmedCleanup,
  inspection_incomplete: unconfirmedCleanup,
  shared_reference: msg("This worktree is shared."),
  dirty: msg("This worktree has uncommitted changes."),
  unpushed_commits: msg("This worktree has unpushed commits."),
  unmerged_or_unverified: msg("The worktree’s commits are unmerged or could not be verified."),
  open_pull_request: msg("This worktree has an open pull request."),
  unmerged_pull_request: msg("This worktree’s pull request has not been merged."),
  pull_request_unverified: msg("The pull request state could not be verified."),
  locked: msg("This worktree is locked."),
  mounted_path: msg("This worktree is a mounted path."),
  detached_head: msg("This worktree has a detached HEAD."),
  operation_in_progress: msg("A Git operation is in progress in this worktree."),
};

export function BotDeletionWorktrees({
  worktrees,
}: {
  worktrees: readonly (BotPreservedWorktree & {
    disposition?: "reclaimable" | "preserve" | "unverified";
  })[];
}) {
  const m = useMessages();
  if (!worktrees.length) return null;
  return (
    <ul className="grid gap-2">
      {worktrees.map((worktree) => (
        <li key={worktree.path} className="grid gap-1 rounded-md border p-2 text-sm">
          {worktree.disposition === "reclaimable" ? (
            <strong>
              <T>Clean worktree · eligible for cleanup</T>
            </strong>
          ) : worktree.disposition === "unverified" ? (
            <strong>
              <T>Unverified worktree · will be kept</T>
            </strong>
          ) : worktree.disposition === "preserve" ? (
            <strong>
              <T>Protected worktree · will be kept</T>
            </strong>
          ) : null}
          <code className="break-all">{worktree.path}</code>
          {worktree.branch && <code className="break-all">{worktree.branch}</code>}
          {worktree.reasons.map((reason) => (
            <p key={reason}>
              {m(Object.hasOwn(reasonLabels, reason) ? reasonLabels[reason]! : unconfirmedCleanup)}
            </p>
          ))}
          {worktree.prUrl && <span className="break-all">{worktree.prUrl}</span>}
        </li>
      ))}
    </ul>
  );
}

export function openBotDeletionReport(environmentId: EnvironmentId, report: BotDeletionReport) {
  appAtomRegistry.set(selectedReport, { environmentId, report });
}

export function BotDeletionReportsButton({
  environmentId,
  onOpen,
}: {
  environmentId: EnvironmentId;
  onOpen?: () => void;
}) {
  const allowed = useAtomValue(y3Bots.listDeletionReportsPermissionAtom(environmentId));
  const result = useAtomValue(
    y3Bots.listDeletionReports(allowed ? { environmentId, input: {} } : null),
  );
  const reports = AsyncResult.getOrElse(result, () => []).filter(
    (report) => report.preservedWorktrees.length > 0,
  );
  if (reports.length === 0) return null;
  return (
    <section className="grid justify-items-start gap-2">
      <h3 className="text-sm font-semibold">
        <T>Bot deletion reports</T>
      </h3>
      {reports.map((report) => (
        <Button
          key={report.jobId}
          size="sm"
          variant="outline"
          onClick={() => {
            onOpen?.();
            openBotDeletionReport(environmentId, report);
          }}
        >
          <T>Review preserved worktrees</T> · {report.botId}
        </Button>
      ))}
    </section>
  );
}

export function BotDeletionReportHost() {
  const selection = useAtomValue(selectedReport);
  return selection && <SelectedBotDeletionReport selection={selection} />;
}

function SelectedBotDeletionReport({
  selection,
}: {
  selection: NonNullable<Atom.Type<typeof selectedReport>>;
}) {
  const allowed = useAtomValue(y3Bots.listDeletionReportsPermissionAtom(selection.environmentId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- discard the global report snapshot if its authorization is revoked
  useEffect(() => {
    if (!allowed && appAtomRegistry.get(selectedReport) === selection)
      appAtomRegistry.set(selectedReport, null);
  }, [allowed, selection]);
  const live = useAtomValue(
    y3Bots.getDeletionReport(
      allowed
        ? {
            environmentId: selection.environmentId,
            input: { jobId: selection.report.jobId },
          }
        : null,
    ),
  );
  if (!allowed) return null;
  const report = AsyncResult.getOrElse(live, () => selection.report);
  const close = () => appAtomRegistry.set(selectedReport, null);
  return (
    <DialogWindow onWindowClosed={close}>
      <BotDialog
        title={<T>Preserved worktrees</T>}
        onClose={close}
        footer={
          <Button size="sm" variant="outline" onClick={close}>
            <T>Close</T>
          </Button>
        }
        description={
          <T>
            These worktrees were left in place to protect existing work. Review them before removing
            them manually.
          </T>
        }
      >
        {report.status === "running" && (
          <p role="status">
            <T>Deletion cleanup is still running.</T>
          </p>
        )}
        {report.status === "failed" && (
          <p role="status">
            <T>Deletion cleanup did not finish.</T>
          </p>
        )}
        {report.status === "completed" && report.preservedWorktrees.length === 0 && (
          <p>
            <T>No worktrees were preserved.</T>
          </p>
        )}
        <BotDeletionWorktrees worktrees={report.preservedWorktrees} />
      </BotDialog>
    </DialogWindow>
  );
}
