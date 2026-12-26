import { useAtomValue } from "@effect/atom-react";
import type { BotDeletionReport, EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { T, msg, useMessages } from "gt-react";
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
  detached_head: msg("This worktree has a detached HEAD."),
  operation_in_progress: msg("A Git operation is in progress in this worktree."),
};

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
  const result = useAtomValue(y3Bots.listDeletionReports({ environmentId, input: {} }));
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
  const m = useMessages();
  const live = useAtomValue(
    y3Bots.getDeletionReport(
      selection
        ? {
            environmentId: selection.environmentId,
            input: { jobId: selection.report.jobId },
          }
        : null,
    ),
  );
  if (!selection) return null;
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
        <ul className="grid gap-2">
          {report.preservedWorktrees.map((worktree) => (
            <li key={worktree.path} className="grid gap-1 rounded-md border p-2 text-sm">
              <code className="break-all">{worktree.path}</code>
              {worktree.branch && <code className="break-all">{worktree.branch}</code>}
              {worktree.reasons.map((reason) => (
                <p key={reason}>
                  {m(
                    Object.hasOwn(reasonLabels, reason)
                      ? reasonLabels[reason]!
                      : unconfirmedCleanup,
                  )}
                </p>
              ))}
              {worktree.prUrl && <span className="break-all">{worktree.prUrl}</span>}
            </li>
          ))}
        </ul>
      </BotDialog>
    </DialogWindow>
  );
}
