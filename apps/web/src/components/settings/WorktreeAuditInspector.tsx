import { formatRelativeTimeLabel } from "@t3tools/client-runtime/relative-time";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ArchiveRestoreIcon,
  ArrowUpRightIcon,
  ClipboardIcon,
  PanelRightIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { formatBytes } from "../../lib/formatBytes";
import { serverEnvironment } from "../../state/server";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatFullTimestamp } from "../../timestampFormat";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { SettingsGroup } from "./SettingsGroup";
import { WorktreeAuditBadge, WorktreeAuditBranch } from "./WorktreeAuditTable";
import {
  auditBlockerLabels,
  auditMergeLabels,
  auditThreadBadgeVariants,
  auditThreadLabels,
} from "./worktreeAuditCopy";
import type { AuditRow } from "./worktreeAudit.logic";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 p-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="wrap-anywhere text-xs font-medium">{children}</dd>
    </div>
  );
}

function InspectorDetail({
  entry,
  nowMs,
  canRemove,
  canOperate,
  openingThreadKey,
  onOpenArchivedThread,
  onRemove,
}: {
  entry: AuditRow;
  nowMs: number;
  canRemove: boolean;
  canOperate: boolean;
  openingThreadKey: string | null;
  onOpenArchivedThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  onRemove: (key: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);
  const details = useAtomValue(
    serverEnvironment.serverInspectWorktree({
      environmentId: entry.environmentId,
      input: { worktreeId: entry.row.worktreeId },
    }),
  );
  const inspection = details._tag === "Success" && !details.waiting ? details.value : null;
  const row = inspection?.row ?? entry.row;
  const threads = inspection?.threads ?? row.threads ?? [];
  const hasArchivedThreads = threads.some((thread) => thread.state === "archived");
  const loadingMoreThreads =
    !inspection &&
    !(details._tag === "Failure" && !details.waiting) &&
    row.threadCount > threads.length;
  const handleCopy = async () => {
    const result = await writeTextToClipboard(row.path).then(
      (ok) => (ok ? ("copied" as const) : ("failed" as const)),
      () => "failed" as const,
    );
    setCopy(result);
  };
  return (
    <div className="space-y-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="wrap-anywhere text-lg font-semibold">{row.name}</h3>
        <WorktreeAuditBadge row={row} />
      </div>
      <p className="wrap-anywhere text-xs text-muted-foreground">
        {entry.environmentLabel} · {row.project?.title ?? row.repositoryPath}
      </p>
      <div className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/40 p-2">
        <code className="min-w-0 wrap-anywhere text-xs select-text">{row.path}</code>
        <Button size="xs" variant="outline" onClick={() => void handleCopy()}>
          <ClipboardIcon />
          <T>Copy path</T>
        </Button>
      </div>
      {copy && (
        <p role="status" className="text-xs text-muted-foreground">
          {copy === "copied" ? gt`Path copied.` : gt`Could not copy the path.`}
        </p>
      )}
      <dl className="grid grid-cols-2 rounded-lg border border-border/60 bg-background/30">
        <Fact label={gt`Local branch`}>
          <WorktreeAuditBranch row={row} />
        </Fact>
        <Fact label={gt`Estimated size`}>
          {row.sizeBytes === null ? gt`Unknown` : formatBytes(row.sizeBytes)}
        </Fact>
        <Fact label={gt`Created`}>
          {row.createdAt === null
            ? gt`Unknown`
            : formatFullTimestamp(row.createdAt, timestampFormat)}
        </Fact>
        <Fact label={gt`Last used`}>
          {row.lastUsedAt === null
            ? gt`Unknown`
            : formatRelativeTimeLabel(row.lastUsedAt, m, nowMs)}
        </Fact>
      </dl>
      <section
        id="worktree-audit-inspector-threads"
        className="space-y-2 border-t border-border/60 pt-3"
      >
        <h4 className="text-sm font-semibold">
          <T>Associated threads</T>
        </h4>
        <p className="text-xs text-muted-foreground">
          <T>
            Identified by actual working directory, not branch name. Open a thread to review its
            conversation before deleting it or its worktree.
          </T>
        </p>
        {threads.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {loadingMoreThreads ? (
              <T>Loading associated threads…</T>
            ) : (
              <T>No associated threads.</T>
            )}
          </p>
        ) : (
          <ul className="space-y-2">
            {threads.map((thread) => {
              const threadRef = scopeThreadRef(entry.environmentId, thread.threadId);
              const threadKey = scopedThreadKey(threadRef);
              const threadTitle = thread.title.trim() || gt`Untitled thread`;
              const isOpening = openingThreadKey === threadKey;
              return (
                <li
                  key={thread.threadId}
                  className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-background/40 p-2"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    {thread.state === "deleted" ? (
                      <span className="block wrap-anywhere text-xs text-muted-foreground">
                        {threadTitle}
                      </span>
                    ) : thread.state === "archived" ? (
                      <span className="block wrap-anywhere text-xs font-medium">{threadTitle}</span>
                    ) : (
                      <Link
                        to="/$environmentId/$threadId"
                        params={buildThreadRouteParams(threadRef)}
                        className="block wrap-anywhere text-xs font-medium underline-offset-2 hover:underline"
                      >
                        {threadTitle}
                      </Link>
                    )}
                    <div>
                      <Badge size="sm" variant={auditThreadBadgeVariants[thread.state]}>
                        {m(auditThreadLabels[thread.state])}
                      </Badge>
                    </div>
                  </div>
                  {thread.state === "deleted" ? null : thread.state === "archived" ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!canOperate || isOpening}
                      onClick={() => onOpenArchivedThread(entry.environmentId, thread.threadId)}
                    >
                      {isOpening ? <Spinner /> : <ArchiveRestoreIcon />}
                      <T>Unarchive & open</T>
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      variant="outline"
                      render={
                        <Link
                          to="/$environmentId/$threadId"
                          params={buildThreadRouteParams(threadRef)}
                        />
                      }
                    >
                      <ArrowUpRightIcon />
                      <T>Open thread</T>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {loadingMoreThreads && threads.length > 0 && (
          <p className="text-xs text-muted-foreground">
            <T>Loading remaining associated threads…</T>
          </p>
        )}
        {hasArchivedThreads && !canOperate && (
          <p className="text-xs text-muted-foreground">
            <T>Thread operate access is required to unarchive and open archived threads.</T>
          </p>
        )}
        {inspection && inspection.omittedThreads > 0 && (
          <p className="text-xs text-muted-foreground">{gt`Additional threads not shown: ${{ count: inspection.omittedThreads }}`}</p>
        )}
      </section>
      {!inspection ? (
        <p role="status" className="border-t border-border/60 pt-3 text-sm text-muted-foreground">
          {details._tag === "Failure" && !details.waiting
            ? gt`Could not inspect this worktree. Refresh the audit to check whether it is still available.`
            : gt`Checking worktree details…`}
        </p>
      ) : (
        <>
          <section className="space-y-1.5 border-t border-border/60 pt-3">
            <h4 className="text-sm font-semibold">
              <T>Runtime activity</T>
            </h4>
            <p className="text-xs">{gt`Active sessions: ${{ sessions: row.liveSessionCount }} · Open terminals: ${{ terminals: row.openTerminalCount }}`}</p>
          </section>
          <section className="space-y-2 border-t border-border/60 pt-3">
            <h4 className="text-sm font-semibold">
              <T>Git safety checks</T>
            </h4>
            <p className="text-xs">{m(auditMergeLabels[row.merge.state])}</p>
            {row.merge.baseRef && (
              <p className="wrap-anywhere text-xs text-muted-foreground">
                <T>
                  Checked against the locally recorded{" "}
                  <Var>
                    <code>{row.merge.baseRef}</code>
                  </Var>
                  .
                </T>
              </p>
            )}
            {(row.merge.state === "unknown" || row.merge.state === "unmerged") && (
              <p className="text-xs text-muted-foreground">
                <T>A squash merge may leave no ancestry proof.</T>
              </p>
            )}
            <dl className="grid grid-cols-3 rounded-lg border border-border/60 bg-background/30">
              <Fact label={gt`Uncommitted`}>{row.files?.tracked ?? gt`Unknown`}</Fact>
              <Fact label={gt`Untracked`}>{row.files?.untracked ?? gt`Unknown`}</Fact>
              <Fact label={gt`Ignored`}>{row.files?.ignored ?? gt`Unknown`}</Fact>
            </dl>
            {row.blockers.length > 0 && (
              <ul className="list-disc space-y-1 ps-4 text-xs text-muted-foreground">
                {row.blockers.map((blocker) => (
                  <li key={blocker}>{m(auditBlockerLabels[blocker])}</li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
      <div className="space-y-2 border-t border-border/60 pt-3">
        <p className="text-xs text-muted-foreground">
          <T>Removal uses Git without force and preserves the local branch and main checkout.</T>
        </p>
        <Button
          variant="destructive-outline"
          size="sm"
          disabled={
            !canRemove ||
            inspection?.row.state !== "eligible" ||
            inspection.row.confirmationToken === null
          }
          onClick={() => onRemove(entry.key)}
        >
          <Trash2Icon /> <T>Remove this worktree</T>
        </Button>
      </div>
    </div>
  );
}

export function WorktreeAuditInspector({
  entry,
  nowMs,
  canRemove,
  canOperate,
  openingThreadKey,
  onOpenArchivedThread,
  onRemove,
}: {
  entry: AuditRow | null;
  nowMs: number;
  canRemove: boolean;
  canOperate: boolean;
  openingThreadKey: string | null;
  onOpenArchivedThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  onRemove: (key: string) => void;
}) {
  return (
    <SettingsGroup divided={false}>
      <h2 className="flex items-center gap-2 border-b border-border/60 px-3 py-2 text-sm font-semibold">
        <PanelRightIcon className="size-4 text-muted-foreground" /> <T>Worktree inspector</T>
      </h2>
      {entry ? (
        <InspectorDetail
          key={entry.key}
          entry={entry}
          nowMs={nowMs}
          canRemove={canRemove}
          canOperate={canOperate}
          openingThreadKey={openingThreadKey}
          onOpenArchivedThread={onOpenArchivedThread}
          onRemove={onRemove}
        />
      ) : (
        <p className="p-3 text-sm text-muted-foreground">
          <T>Select a worktree to inspect its path, activity, and safety checks.</T>
        </p>
      )}
    </SettingsGroup>
  );
}
