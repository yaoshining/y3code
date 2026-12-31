import { createFileRoute } from "@tanstack/react-router";
import { WorktreeAuditId } from "@t3tools/contracts/worktreeAudit";
import * as Schema from "effect/Schema";

import { WorktreeAuditSettings } from "../components/settings/WorktreeAuditSettings";

const isWorktreeAuditId = Schema.is(WorktreeAuditId);

export const Route = createFileRoute("/_chat/settings/worktree-audit")({
  validateSearch: (raw: Record<string, unknown>): { focusWorktree?: WorktreeAuditId | undefined } =>
    isWorktreeAuditId(raw.focusWorktree) ? { focusWorktree: raw.focusWorktree } : {},
  component: WorktreeAuditRoute,
});

function WorktreeAuditRoute() {
  const { focusWorktree } = Route.useSearch();
  return <WorktreeAuditSettings focusWorktree={focusWorktree} />;
}
