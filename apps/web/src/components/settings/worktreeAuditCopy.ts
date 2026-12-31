import type {
  WorktreeAuditBlockerCode,
  WorktreeAuditRow,
  WorktreeAuditThread,
} from "@t3tools/contracts/worktreeAudit";
import { msg, type Msg } from "gt-react";
import type { ComponentProps } from "react";
import type { Badge } from "../ui/badge";
import type { WorktreeAuditFilter, WorktreeAuditSort } from "./worktreeAudit.logic";

export const auditStateLabels = {
  all: msg("All worktrees"),
  eligible: msg("Eligible"),
  blocked: msg("Blocked"),
  in_use: msg("In use"),
  read_only: msg("Read only"),
} satisfies Record<WorktreeAuditFilter, string | Msg>;

export const auditSortLabels = {
  size: msg("Largest first"),
  idle: msg("Longest idle first"),
  name: msg("Name"),
} satisfies Record<WorktreeAuditSort, string | Msg>;

export const auditBadgeVariants = {
  eligible: "success",
  blocked: "warning",
  in_use: "info",
  read_only: "secondary",
} satisfies Record<WorktreeAuditRow["state"], ComponentProps<typeof Badge>["variant"]>;

export const auditKindLabels = {
  main: msg("Main checkout"),
  managed: msg("Managed worktree"),
  external: msg("External worktree"),
  task_folder: msg("Task folder"),
  stale: msg("Stale registration"),
} satisfies Record<WorktreeAuditRow["kind"], string | Msg>;

export const auditMergeLabels = {
  merged: msg("Merge confirmed"),
  unmerged: msg("Not merged"),
  unknown: msg("Merge could not be confirmed"),
  not_applicable: msg("Not applicable"),
} satisfies Record<WorktreeAuditRow["merge"]["state"], string | Msg>;

export const auditBlockerLabels = {
  main_checkout: msg("This is the main checkout."),
  outside_managed_root: msg("Outside the managed worktree directory."),
  task_folder: msg("Task folders cannot be removed as worktrees."),
  not_registered: msg("Git could not verify the worktree registration."),
  project_checkout: msg("Used as a project checkout."),
  unsafe_path: msg("The worktree path could not be verified as safe."),
  locked: msg("Locked in Git."),
  linked_threads: msg("Protected by associated threads."),
  pending_work: msg("Work is pending in this directory."),
  deletion_pending: msg("A deletion is already pending."),
  active_session: msg("A session is active in this directory."),
  open_terminal: msg("A terminal is open in this directory."),
  unmerged: msg("Git did not confirm that this commit is an ancestor of the base."),
  unknown_merge: msg("Git could not verify the merge base or commit history."),
  tracked_changes: msg("Tracked files have uncommitted changes."),
  untracked_files: msg("Contains untracked files."),
  ignored_files: msg("Contains ignored files."),
  hidden_tracked_changes: msg("Contains tracked files Git may omit from status."),
  submodules: msg("Contains initialized submodules."),
  nested_repository: msg("Contains a nested repository."),
  git_operation_in_progress: msg(
    "A Git operation (such as rebase, merge, or bisect) is in progress.",
  ),
  inspection_incomplete: msg("Safety checks did not finish."),
  unsupported_git: msg("This Git version cannot safely perform the removal."),
} satisfies Record<WorktreeAuditBlockerCode, string | Msg>;

export const auditThreadLabels = {
  active: msg("Active"),
  archived: msg("Archived"),
  settled: msg("Settled"),
  idle: msg("Idle"),
  deleted: msg("Deleted"),
};

export const auditThreadBadgeVariants = {
  active: "info",
  archived: "warning",
  settled: "outline",
  idle: "secondary",
  deleted: "outline",
} satisfies Record<WorktreeAuditThread["state"], ComponentProps<typeof Badge>["variant"]>;

export const auditOutcomeLabels = {
  removed: msg("Removed"),
  blocked: msg("Kept by safety checks"),
  stale: msg("Changed since confirmation"),
  failed: msg("Git removal failed"),
  unconfirmed: msg("Outcome could not be confirmed"),
  not_attempted: msg("Not attempted"),
};
