import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArchiveRestoreIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  LockKeyholeIcon,
  MessageSquareTextIcon,
  Trash2Icon,
} from "lucide-react";

import { formatBytes } from "../../lib/formatBytes";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Spinner } from "../ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui/table";
import { SettingsGroup } from "./SettingsGroup";
import {
  auditBadgeVariants,
  auditBlockerLabels,
  auditKindLabels,
  auditMergeLabels,
  auditStateLabels,
} from "./worktreeAuditCopy";
import {
  type AuditRemoval,
  type AuditRow,
  type WorktreeAuditSort,
  groupWorktreeAudit,
} from "./worktreeAudit.logic";

export function WorktreeAuditBranch({ row }: { row: AuditRow["row"] }) {
  const gt = useGT();
  return (
    row.branch ??
    (row.headSha ? gt`Detached at ${{ commit: row.headSha.slice(0, 8) }}` : gt`Unknown`)
  );
}

export function WorktreeAuditBadge({ row }: { row: AuditRow["row"] }) {
  const m = useMessages();
  return (
    <Badge size="sm" variant={auditBadgeVariants[row.state]}>
      {m(
        row.state === "read_only" && row.kind !== "managed"
          ? auditKindLabels[row.kind]
          : auditStateLabels[row.state],
      )}
    </Badge>
  );
}

function SortHeading({
  sort,
  current,
  onSort,
  children,
}: {
  sort: WorktreeAuditSort;
  current: WorktreeAuditSort;
  onSort: (sort: WorktreeAuditSort) => void;
  children: React.ReactNode;
}) {
  const Arrow = sort === "size" ? ArrowDownIcon : ArrowUpIcon;
  return (
    <Button variant="ghost" size="xs" onClick={() => onSort(sort)}>
      {children}
      {current === sort && <Arrow aria-hidden="true" />}
    </Button>
  );
}

export function WorktreeAuditTable({
  rows,
  removable,
  operableEnvironments,
  openingThreadKey,
  selected,
  inspected,
  sort,
  nowMs,
  onSelect,
  onSelectAll,
  onInspect,
  onInspectThreads,
  onOpenArchivedThread,
  onSort,
  onRemove,
}: {
  rows: readonly AuditRow[];
  removable: ReadonlyMap<string, AuditRemoval>;
  operableEnvironments: ReadonlySet<EnvironmentId>;
  openingThreadKey: string | null;
  selected: ReadonlySet<string>;
  inspected: string | null;
  sort: WorktreeAuditSort;
  nowMs: number;
  onSelect: (key: string, checked: boolean) => void;
  onSelectAll: (checked: boolean) => void;
  onInspect: (key: string) => void;
  onInspectThreads: (key: string) => void;
  onOpenArchivedThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  onSort: (sort: WorktreeAuditSort) => void;
  onRemove: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const groups = groupWorktreeAudit(rows, sort);
  const selectableCount = rows.filter(({ key }) => removable.has(key)).length;
  const selectedCount = selected.size;
  return (
    <div className="min-w-0">
      <SettingsGroup divided={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <h2 className="text-sm font-semibold">
            <T>Worktree inventory</T>
          </h2>
          <Button
            variant="destructive-outline"
            size="sm"
            disabled={selectedCount === 0}
            onClick={onRemove}
          >
            <Trash2Icon />
            {selectedCount > 0
              ? gt`Remove selected (${{ count: selectedCount }})`
              : gt`Remove selected`}
          </Button>
        </div>
        {groups.length > 0 ? (
          <div className="w-full overflow-x-auto">
            <Table aria-label={gt`Worktree inventory`}>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    <Checkbox
                      checked={selectedCount > 0 && selectedCount === selectableCount}
                      indeterminate={selectedCount > 0 && selectedCount < selectableCount}
                      disabled={selectableCount === 0}
                      aria-label={gt`Select all eligible worktrees in these results`}
                      onCheckedChange={onSelectAll}
                    />
                  </TableHead>
                  <TableHead aria-sort={sort === "name" ? "ascending" : "none"}>
                    <SortHeading sort="name" current={sort} onSort={onSort}>
                      <T>Worktree and branch</T>
                    </SortHeading>
                  </TableHead>
                  <TableHead>
                    <T>Threads and activity</T>
                  </TableHead>
                  <TableHead>
                    <T>Merge and changes</T>
                  </TableHead>
                  <TableHead
                    aria-sort={
                      sort === "size" ? "descending" : sort === "idle" ? "ascending" : "none"
                    }
                  >
                    <div className="flex flex-wrap justify-end">
                      <SortHeading sort="size" current={sort} onSort={onSort}>
                        <T>Size</T>
                      </SortHeading>
                      <SortHeading sort="idle" current={sort} onSort={onSort}>
                        <T>Last used</T>
                      </SortHeading>
                    </div>
                  </TableHead>
                </TableRow>
              </TableHeader>
              {groups.map((group) => (
                <TableBody key={group.key}>
                  <TableRow>
                    <th
                      scope="rowgroup"
                      colSpan={5}
                      className="bg-muted/50 px-3 py-1.5 text-start font-medium"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="wrap-anywhere">
                          {group.environmentLabel} · {group.project}
                        </span>
                        <span className="tabular-nums text-muted-foreground">
                          {group.rows.length}
                        </span>
                      </div>
                    </th>
                  </TableRow>
                  {group.rows.map(({ key, environmentId, row }) => {
                    const canRemove = removable.has(key);
                    const canOperate = operableEnvironments.has(environmentId);
                    const primaryThread = row.threads?.find((thread) => thread.state !== "deleted");
                    const primaryThreadRef = primaryThread
                      ? scopeThreadRef(environmentId, primaryThread.threadId)
                      : null;
                    const primaryThreadKey = primaryThreadRef
                      ? scopedThreadKey(primaryThreadRef)
                      : null;
                    const primaryThreadTitle = primaryThread?.title.trim() || gt`Untitled thread`;
                    const isOpeningPrimary =
                      primaryThreadKey !== null && openingThreadKey === primaryThreadKey;
                    const reason =
                      row.blockers.length > 0
                        ? row.blockers.map((blocker) => m(auditBlockerLabels[blocker])).join(" ")
                        : row.state === "eligible"
                          ? gt`Removal is not available with the current permissions or scan.`
                          : gt`This worktree cannot be removed.`;
                    return (
                      <TableRow
                        key={key}
                        data-state={key === inspected ? "selected" : undefined}
                        className="cursor-pointer"
                        onClick={(event) => {
                          const target = event.target;
                          if (
                            target instanceof Element &&
                            target.closest("button, input, [role='checkbox'], a")
                          )
                            return;
                          onInspect(key);
                        }}
                      >
                        <TableCell>
                          {canRemove ? (
                            <Checkbox
                              checked={selected.has(key)}
                              aria-label={gt`Select ${{ worktree: row.name }}`}
                              onCheckedChange={(checked) => onSelect(key, checked)}
                            />
                          ) : (
                            <Tooltip>
                              <TooltipTrigger
                                render={
                                  <span
                                    tabIndex={0}
                                    className="inline-flex cursor-help text-muted-foreground"
                                  />
                                }
                                aria-label={reason}
                              >
                                <LockKeyholeIcon className="size-3.5" aria-hidden="true" />
                              </TooltipTrigger>
                              <TooltipPopup>{reason}</TooltipPopup>
                            </Tooltip>
                          )}
                        </TableCell>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="xs"
                            aria-pressed={key === inspected}
                            onClick={() => onInspect(key)}
                          >
                            <span className="max-w-36 truncate font-semibold">{row.name}</span>
                          </Button>
                          <div className="max-w-40 truncate px-1 font-mono text-muted-foreground">
                            <WorktreeAuditBranch row={row} />
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span>{gt`Threads: ${{ count: row.threadCount }}`}</span>
                            {row.threadCount === 1 && primaryThread && primaryThreadRef ? (
                              primaryThread.state === "archived" ? (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span className="inline-flex">
                                        <Button
                                          size="xs"
                                          variant="outline"
                                          disabled={!canOperate || isOpeningPrimary}
                                          onClick={() =>
                                            onOpenArchivedThread(
                                              environmentId,
                                              primaryThread.threadId,
                                            )
                                          }
                                        >
                                          {isOpeningPrimary ? <Spinner /> : <ArchiveRestoreIcon />}
                                          <T>Unarchive & open</T>
                                        </Button>
                                      </span>
                                    }
                                  />
                                  <TooltipPopup>
                                    {canOperate
                                      ? gt`Unarchive and open "${{ title: primaryThreadTitle }}"`
                                      : gt`Thread operate access is required to unarchive "${{ title: primaryThreadTitle }}".`}
                                  </TooltipPopup>
                                </Tooltip>
                              ) : (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <Button
                                        size="xs"
                                        variant="outline"
                                        render={
                                          <Link
                                            to="/$environmentId/$threadId"
                                            params={buildThreadRouteParams(primaryThreadRef)}
                                          />
                                        }
                                      >
                                        <ArrowUpRightIcon />
                                        <T>Open thread</T>
                                      </Button>
                                    }
                                  />
                                  <TooltipPopup>
                                    {gt`Open "${{ title: primaryThreadTitle }}"`}
                                  </TooltipPopup>
                                </Tooltip>
                              )
                            ) : row.threadCount > 0 ? (
                              <Button
                                size="xs"
                                variant="outline"
                                onClick={() => onInspectThreads(key)}
                              >
                                <MessageSquareTextIcon />
                                <T>View threads</T>
                              </Button>
                            ) : null}
                          </div>
                          <div className="whitespace-normal text-muted-foreground">
                            {gt`${{ sessions: row.liveSessionCount }} active · ${{ terminals: row.openTerminalCount }} terminals`}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="whitespace-normal">
                            {m(auditMergeLabels[row.merge.state])}
                          </div>
                          <div className="whitespace-normal text-muted-foreground">
                            {row.files === null
                              ? gt`Unknown`
                              : row.files.tracked + row.files.untracked + row.files.ignored === 0
                                ? gt`Clean`
                                : gt`${{ tracked: row.files.tracked }} changed · ${{ untracked: row.files.untracked }} untracked · ${{ ignored: row.files.ignored }} ignored`}
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-end gap-0.5 text-end">
                            <div className="font-mono tabular-nums">
                              {row.sizeBytes === null ? gt`Unknown` : formatBytes(row.sizeBytes)}
                            </div>
                            <div className="text-muted-foreground">
                              {row.lastUsedAt === null
                                ? gt`Unknown`
                                : formatRelativeTimeLabel(row.lastUsedAt, m, nowMs)}
                            </div>
                            <div className="pt-0.5">
                              <WorktreeAuditBadge row={row} />
                            </div>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              ))}
            </Table>
          </div>
        ) : (
          <p className="p-4 text-sm text-muted-foreground">
            <T>No worktrees match the current view.</T>
          </p>
        )}
        <p className="border-t border-border/60 px-3 py-2 text-xs text-muted-foreground">
          <T>Only eligible worktrees can be selected for removal.</T>
        </p>
      </SettingsGroup>
    </div>
  );
}
