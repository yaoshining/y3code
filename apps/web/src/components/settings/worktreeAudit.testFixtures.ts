import type { WorktreeAuditRow } from "@t3tools/contracts/worktreeAudit";

export function auditFixture(
  index: number,
  overrides: Partial<WorktreeAuditRow> = {},
): WorktreeAuditRow {
  const worktreeId = index.toString(16).padStart(64, "0");
  return {
    worktreeId,
    project: null,
    repositoryPath: "/src/code",
    path: `/worktrees/fix-${index}`,
    name: `fix-${index}`,
    kind: "managed",
    branch: `fix/${index}`,
    headSha: null,
    locked: false,
    createdAt: null,
    lastUsedAt: null,
    sizeBytes: index * 1024,
    merge: { state: "merged", baseRef: "origin/main", baseSha: null },
    files: { tracked: 0, untracked: 0, ignored: 0 },
    threadCount: 0,
    liveSessionCount: 0,
    openTerminalCount: 0,
    state: "eligible",
    blockers: [],
    confirmationToken: `1.${worktreeId}`,
    ...overrides,
  };
}

export const auditFixtureTime = "2026-05-01T00:00:00.000Z";
