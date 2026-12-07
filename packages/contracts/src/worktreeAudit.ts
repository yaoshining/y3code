import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ProjectId, ThreadId } from "./baseSchemas.ts";

export const WorktreeAuditId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/));
export type WorktreeAuditId = typeof WorktreeAuditId.Type;

export const WorktreeAuditBlockerCode = Schema.Literals([
  "main_checkout",
  "outside_managed_root",
  "task_folder",
  "not_registered",
  "project_checkout",
  "unsafe_path",
  "locked",
  "linked_threads",
  "pending_work",
  "deletion_pending",
  "active_session",
  "open_terminal",
  "unmerged",
  "unknown_merge",
  "tracked_changes",
  "untracked_files",
  "ignored_files",
  "hidden_tracked_changes",
  "submodules",
  "nested_repository",
  "git_operation_in_progress",
  "inspection_incomplete",
  "unsupported_git",
]);
export type WorktreeAuditBlockerCode = typeof WorktreeAuditBlockerCode.Type;

const Text = Schema.String.check(Schema.isMaxLength(16_384));
const ConfirmationToken = Schema.String.check(Schema.isPattern(/^\d{1,16}\.[a-f0-9]{64}$/));

export const WorktreeAuditThread = Schema.Struct({
  threadId: ThreadId,
  title: Text,
  state: Schema.Literals(["active", "archived", "settled", "idle", "deleted"]),
});
export type WorktreeAuditThread = typeof WorktreeAuditThread.Type;

export const WorktreeAuditRow = Schema.Struct({
  worktreeId: WorktreeAuditId,
  project: Schema.NullOr(Schema.Struct({ id: ProjectId, title: Text, workspaceRoot: Text })),
  repositoryPath: Text,
  path: Text,
  name: Text,
  kind: Schema.Literals(["main", "managed", "external", "task_folder", "stale"]),
  branch: Schema.NullOr(Text),
  headSha: Schema.NullOr(Text),
  locked: Schema.NullOr(Schema.Boolean),
  createdAt: Schema.NullOr(IsoDateTime),
  lastUsedAt: Schema.NullOr(IsoDateTime),
  sizeBytes: Schema.NullOr(NonNegativeInt),
  merge: Schema.Struct({
    state: Schema.Literals(["merged", "unmerged", "unknown", "not_applicable"]),
    baseRef: Schema.NullOr(Text),
    baseSha: Schema.NullOr(Text),
  }),
  files: Schema.NullOr(
    Schema.Struct({
      tracked: NonNegativeInt,
      untracked: NonNegativeInt,
      ignored: NonNegativeInt,
    }),
  ),
  threadCount: NonNegativeInt,
  threads: Schema.optionalKey(Schema.Array(WorktreeAuditThread).check(Schema.isMaxLength(3))),
  liveSessionCount: NonNegativeInt,
  openTerminalCount: NonNegativeInt,
  state: Schema.Literals(["eligible", "blocked", "in_use", "read_only"]),
  blockers: Schema.Array(WorktreeAuditBlockerCode),
  confirmationToken: Schema.NullOr(ConfirmationToken),
});
export type WorktreeAuditRow = typeof WorktreeAuditRow.Type;

export const ListWorktreeAuditInput = Schema.Struct({});
export type ListWorktreeAuditInput = typeof ListWorktreeAuditInput.Type;
export const ListWorktreeAuditResult = Schema.Struct({
  scannedAt: IsoDateTime,
  rows: Schema.Array(WorktreeAuditRow).check(Schema.isMaxLength(200)),
  complete: Schema.Boolean,
});
export type ListWorktreeAuditResult = typeof ListWorktreeAuditResult.Type;

export const InspectWorktreeInput = Schema.Struct({ worktreeId: WorktreeAuditId });
export type InspectWorktreeInput = typeof InspectWorktreeInput.Type;
export const InspectWorktreeResult = Schema.Struct({
  row: WorktreeAuditRow,
  threads: Schema.Array(WorktreeAuditThread).check(Schema.isMaxLength(50)),
  omittedThreads: NonNegativeInt,
});
export type InspectWorktreeResult = typeof InspectWorktreeResult.Type;

export const RemoveWorktreesInput = Schema.Struct({
  targets: Schema.Array(
    Schema.Struct({ worktreeId: WorktreeAuditId, confirmationToken: ConfirmationToken }),
  ).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(20),
    Schema.makeFilter(
      (targets) =>
        new Set(targets.map((target) => target.worktreeId)).size === targets.length ||
        "Worktree IDs must be unique.",
    ),
  ),
});
export type RemoveWorktreesInput = typeof RemoveWorktreesInput.Type;
export const RemoveWorktreeResult = Schema.Struct({
  worktreeId: WorktreeAuditId,
  outcome: Schema.Literals(["removed", "blocked", "stale", "failed"]),
  blockers: Schema.Array(WorktreeAuditBlockerCode),
  estimatedReclaimedBytes: Schema.NullOr(NonNegativeInt),
});
export type RemoveWorktreeResult = typeof RemoveWorktreeResult.Type;
export const RemoveWorktreesResult = Schema.Struct({
  results: Schema.Array(RemoveWorktreeResult).check(Schema.isMaxLength(20)),
});
export type RemoveWorktreesResult = typeof RemoveWorktreesResult.Type;

export class WorktreeAuditError extends Schema.TaggedError<
  WorktreeAuditError,
  { readonly brand: unique symbol }
>()("WorktreeAuditError", {
  code: Schema.Literals(["unavailable", "not_found", "invalid_batch"]),
}) {
  override get message() {
    switch (this.code) {
      case "unavailable":
        return "Worktree audit is unavailable.";
      case "not_found":
        return "Worktree was not found.";
      case "invalid_batch":
        return "Expected 1 to 20 distinct worktrees.";
    }
  }
}
