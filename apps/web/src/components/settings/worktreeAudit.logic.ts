import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ListWorktreeAuditResult,
  RemoveWorktreeResult,
  RemoveWorktreesInput,
  RemoveWorktreesResult,
  WorktreeAuditRow,
} from "@t3tools/contracts/worktreeAudit";

export const worktreeAuditStates = ["eligible", "blocked", "in_use", "read_only"] as const;
export type WorktreeAuditFilter = "all" | WorktreeAuditRow["state"];
export type WorktreeAuditSort = "size" | "idle" | "name";

export interface AuditRow {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly row: WorktreeAuditRow;
}

function worktreeAuditKey(environmentId: EnvironmentId, worktreeId: string) {
  return JSON.stringify([environmentId, worktreeId]);
}

export function mergeWorktreeAudits(
  audits: readonly {
    environmentId: EnvironmentId;
    environmentLabel: string;
    audit: ListWorktreeAuditResult;
  }[],
): AuditRow[] {
  const rows = new Map<string, AuditRow>();
  for (const { environmentId, environmentLabel, audit } of audits) {
    for (const row of audit.rows) {
      const key = worktreeAuditKey(environmentId, row.worktreeId);
      rows.set(key, { key, environmentId, environmentLabel, row });
    }
  }
  return [...rows.values()];
}

export function summarizeWorktreeAudit(rows: readonly AuditRow[], complete: boolean) {
  const fact = () => ({ count: 0, bytes: 0, unknown: 0 });
  const totals = {
    all: fact(),
    eligible: fact(),
    blocked: fact(),
    in_use: fact(),
    read_only: fact(),
  };
  for (const { row } of rows) {
    for (const total of [totals.all, totals[row.state]]) {
      total.count++;
      total.bytes += row.sizeBytes ?? 0;
      total.unknown += Number(row.sizeBytes === null);
    }
  }
  return { totals, complete };
}

export function filterWorktreeAudit(
  rows: readonly AuditRow[],
  filters: { state: WorktreeAuditFilter; environmentId: EnvironmentId | null; search: string },
) {
  const words = filters.search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(({ row, environmentId, environmentLabel }) => {
    if (filters.state !== "all" && filters.state !== row.state) return false;
    if (filters.environmentId !== null && filters.environmentId !== environmentId) return false;
    const haystack = [
      row.name,
      row.path,
      row.branch,
      row.headSha,
      row.repositoryPath,
      row.project?.title,
      environmentLabel,
      ...(row.threads ?? []).map((thread) => thread.title),
    ]
      .join(" ")
      .toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

function compareKnown(a: number | null, b: number | null, direction: number) {
  if (a === null) return b === null ? 0 : 1;
  if (b === null) return -1;
  return direction * (a - b);
}

export function groupWorktreeAudit(rows: readonly AuditRow[], sort: WorktreeAuditSort) {
  const groups = new Map<string, AuditRow[]>();
  for (const entry of rows) {
    const { environmentId, row } = entry;
    const key = JSON.stringify([
      environmentId,
      row.project?.id ?? null,
      row.project ? null : row.repositoryPath,
    ]);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  const nameOrder = (a: AuditRow, b: AuditRow) =>
    a.row.name.localeCompare(b.row.name) || a.row.path.localeCompare(b.row.path);
  return [...groups].flatMap(([key, group]) => {
    const first = group[0];
    if (!first) return [];
    const sorted = group.toSorted((a, b) => {
      const primary =
        sort === "size"
          ? compareKnown(a.row.sizeBytes, b.row.sizeBytes, -1)
          : sort === "idle"
            ? compareKnown(
                a.row.lastUsedAt ? Date.parse(a.row.lastUsedAt) : null,
                b.row.lastUsedAt ? Date.parse(b.row.lastUsedAt) : null,
                1,
              )
            : 0;
      return primary || nameOrder(a, b);
    });
    return [
      {
        key,
        environmentLabel: first.environmentLabel,
        project: first.row.project?.title || first.row.repositoryPath,
        rows: sorted,
      },
    ];
  });
}

type Target = RemoveWorktreesInput["targets"][number];
export interface AuditRemoval extends AuditRow {
  readonly target: Target;
}

export function worktreeRemoval(entry: AuditRow): AuditRemoval | null {
  const { row } = entry;
  return row.state === "eligible" && row.confirmationToken !== null
    ? { ...entry, target: { worktreeId: row.worktreeId, confirmationToken: row.confirmationToken } }
    : null;
}

export function isWorktreeConfirmationCurrent(
  snapshot: readonly AuditRemoval[],
  current: ReadonlyMap<string, AuditRemoval>,
) {
  return snapshot.every(
    (entry) => current.get(entry.key)?.target.confirmationToken === entry.target.confirmationToken,
  );
}

export function planWorktreeRemoval(entries: readonly AuditRemoval[]) {
  const environments = new Map<EnvironmentId, AuditRemoval[]>();
  const seen = new Set<string>();
  for (const entry of entries) {
    if (seen.has(entry.key)) continue;
    seen.add(entry.key);
    const group = environments.get(entry.environmentId) ?? [];
    group.push(entry);
    environments.set(entry.environmentId, group);
  }
  return [...environments].map(([environmentId, group]) => {
    const batches: AuditRemoval[][] = [];
    for (let start = 0; start < group.length; start += 20)
      batches.push(group.slice(start, start + 20));
    return { environmentId, batches };
  });
}

export interface AuditRemovalResult {
  readonly entry: AuditRemoval;
  readonly outcome: RemoveWorktreeResult["outcome"] | "unconfirmed" | "not_attempted";
  readonly blockers: RemoveWorktreeResult["blockers"];
  readonly estimatedReclaimedBytes: number | null;
}

export function reconcileWorktreeRemoval(
  entries: readonly AuditRemoval[],
  response: RemoveWorktreesResult | "not_attempted" | null,
): AuditRemovalResult[] {
  const results = new Map(
    typeof response === "object" && response !== null
      ? response.results.map((result) => [result.worktreeId, result])
      : [],
  );
  return entries.map((entry) => {
    const result = results.get(entry.target.worktreeId);
    return {
      entry,
      outcome: result?.outcome ?? (response === "not_attempted" ? response : "unconfirmed"),
      blockers: result?.blockers ?? [],
      estimatedReclaimedBytes:
        result?.outcome === "removed" ? result.estimatedReclaimedBytes : null,
    };
  });
}

export function summarizeWorktreeRemoval(results: readonly AuditRemovalResult[]) {
  const removed = results.filter((result) => result.outcome === "removed");
  return {
    removed: removed.length,
    remaining: results.length - removed.length,
    reclaimed: removed.reduce((total, result) => total + (result.estimatedReclaimedBytes ?? 0), 0),
    unknown: removed.some((result) => result.estimatedReclaimedBytes === null),
  };
}
