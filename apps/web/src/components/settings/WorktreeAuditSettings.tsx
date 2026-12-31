import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { WorktreeAuditId } from "@t3tools/contracts/worktreeAudit";
import { Link } from "@tanstack/react-router";
import * as Atom from "effect/reactivity/Atom";
import { T, Var, useGT, useMessages } from "gt-react";
import { FolderTreeIcon, RefreshCwIcon } from "lucide-react";
import { useContext, useRef, useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadActions } from "../../hooks/useThreadActions";
import { formatBytes } from "../../lib/formatBytes";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { SettingsGroup } from "./SettingsGroup";
import { useSettingsScope } from "./SettingsScopeContext";
import { settingsScopeEnvironmentLabel } from "./settingsScopeAxis";
import { SettingsPageContainer } from "./settingsLayout";
import { WorktreeAuditInspector } from "./WorktreeAuditInspector";
import { WorktreeAuditRemoveDialog } from "./WorktreeAuditRemoveDialog";
import { WorktreeAuditTable } from "./WorktreeAuditTable";
import {
  auditBlockerLabels,
  auditOutcomeLabels,
  auditSortLabels,
  auditStateLabels,
} from "./worktreeAuditCopy";
import {
  type AuditRemoval,
  type AuditRemovalResult,
  type WorktreeAuditFilter,
  type WorktreeAuditSort,
  filterWorktreeAudit,
  isWorktreeConfirmationCurrent,
  mergeWorktreeAudits,
  planWorktreeRemoval,
  reconcileWorktreeRemoval,
  summarizeWorktreeAudit,
  summarizeWorktreeRemoval,
  worktreeAuditStates,
  worktreeRemoval,
} from "./worktreeAudit.logic";

const auditListsAtom = environmentAtomList("web-worktree-audits", (environmentId) =>
  serverEnvironment.serverListWorktreeAudit({ environmentId, input: {} }),
);
const canRemoveAtom = environmentAtomList(
  "web-worktree-audit-removal-permissions",
  serverEnvironment.serverRemoveWorktrees.permissionAtom,
);
const noInspectionAtom = Atom.make(null);
const states = ["all", ...worktreeAuditStates] as const;
const sorts = ["size", "idle", "name"] as const;
const ALL_ENVIRONMENTS = "__all__";
const stateColors = {
  eligible: "bg-success",
  blocked: "bg-warning",
  in_use: "bg-info",
  read_only: "bg-muted-foreground/55",
};

function AuditOverview({ summary }: { summary: ReturnType<typeof summarizeWorktreeAudit> }) {
  const gt = useGT();
  const { totals } = summary;
  const facts = [
    {
      key: "all",
      label: gt`Total estimated size`,
      dotClass: "bg-muted-foreground/60",
      valueClass: "",
      ...totals.all,
    },
    {
      key: "eligible",
      label: gt`Eligible for removal`,
      dotClass: "bg-success",
      valueClass: totals.eligible.bytes > 0 ? "text-success-foreground" : "",
      ...totals.eligible,
    },
    {
      key: "blocked",
      label: gt`Blocked`,
      dotClass: "bg-warning",
      valueClass: "",
      ...totals.blocked,
    },
    {
      key: "protected",
      label: gt`In use or protected`,
      dotClass: "bg-info",
      valueClass: "",
      count: totals.in_use.count + totals.read_only.count,
      bytes: totals.in_use.bytes + totals.read_only.bytes,
      unknown: totals.in_use.unknown + totals.read_only.unknown,
    },
  ] as const;
  return (
    <SettingsGroup divided={false}>
      <div className="grid grid-cols-2 gap-px rounded-t-xl bg-border/50 @xl:grid-cols-4">
        {facts.map(({ key, label, dotClass, valueClass, bytes, count, unknown }) => (
          <div
            key={key}
            className="min-w-0 bg-card/85 px-3.5 py-2.5 first:rounded-ss-xl last:@xl:rounded-se-xl"
          >
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={`size-1.5 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
              <span className="truncate">{label}</span>
            </p>
            <p className={`my-1 font-mono text-lg font-semibold tabular-nums ${valueClass}`}>
              {count > 0 && count === unknown ? gt`Unknown` : formatBytes(bytes)}
            </p>
            <p className="text-xs text-muted-foreground">
              {summary.complete ? gt`Worktrees: ${{ count }}` : gt`Scanned worktrees: ${{ count }}`}
              {unknown > 0 && ` · ${gt`Unknown sizes: ${{ count: unknown }}`}`}
            </p>
          </div>
        ))}
      </div>
      <div className="px-3.5 py-2">
        <div className="flex h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
          {totals.all.bytes > 0 &&
            worktreeAuditStates.map((state) => (
              <div
                key={state}
                className={stateColors[state]}
                style={{ width: `${(100 * totals[state].bytes) / totals.all.bytes}%` }}
              />
            ))}
        </div>
        {!summary.complete && (
          <p className="mt-1.5 text-xs text-muted-foreground">
            <T>Partial overview: only scanned worktrees are included.</T>
          </p>
        )}
      </div>
    </SettingsGroup>
  );
}

function RemovalReport({
  results,
  onDismiss,
}: {
  results: readonly AuditRemovalResult[];
  onDismiss: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { removed, remaining, reclaimed, unknown } = summarizeWorktreeRemoval(results);
  return (
    <section className="rounded-xl border border-border/60 bg-muted/40 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          role="status"
          className="font-semibold"
        >{gt`Removed: ${{ removed }} · Other outcomes: ${{ remaining }}`}</h2>
        <Button size="xs" variant="ghost" onClick={onDismiss}>
          <T>Dismiss</T>
        </Button>
      </div>
      {removed > 0 && (!unknown || reclaimed > 0) && (
        <p className="text-xs text-muted-foreground">{gt`Known estimated space reclaimed: ${{ size: formatBytes(reclaimed) }}`}</p>
      )}
      <details open={remaining > 0}>
        <summary className="cursor-pointer text-xs">
          <T>Per-worktree results</T>
        </summary>
        <ul className="mt-2 max-h-60 space-y-2 overflow-auto text-xs">
          {results.map(({ entry, outcome, blockers }) => (
            <li key={entry.key} className="wrap-anywhere">
              <span className="font-medium">
                {entry.environmentLabel} · {entry.row.name}
              </span>{" "}
              : {m(auditOutcomeLabels[outcome])}
              <code className="block text-muted-foreground">{entry.row.path}</code>
              {blockers.length > 0 && (
                <p className="text-muted-foreground">
                  {blockers.map((blocker) => m(auditBlockerLabels[blocker])).join(" ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export function WorktreeAuditSettings({
  focusWorktree,
}: {
  focusWorktree: WorktreeAuditId | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const nowMs = Date.parse(`${useNowMinute()}:00.000Z`);
  const registry = useContext(RegistryContext);
  const run = useAtomCommand(serverEnvironment.serverRemoveWorktrees, { reportFailure: false });
  const { unarchiveThread } = useThreadActions();
  const { environments } = useEnvironments();
  const { search, selectScope } = useSettingsScope();
  const [filter, setFilter] = useState<WorktreeAuditFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [sort, setSort] = useState<WorktreeAuditSort>("size");
  const [checked, setChecked] = useState<ReadonlyMap<string, string>>(new Map());
  const [inspection, setInspection] = useState<{ key: string; focus: string | undefined } | null>(
    null,
  );
  const [snapshot, setSnapshot] = useState<{
    readonly source: "list" | "inspect";
    readonly items: readonly AuditRemoval[];
  } | null>(null);
  const [results, setResults] = useState<readonly AuditRemovalResult[]>([]);
  const [pending, setPending] = useState(false);
  const [openingThreadKey, setOpeningThreadKey] = useState<string | null>(null);
  const running = useRef(false);
  const openingThread = useRef<string | null>(null);
  const scoped = environments.filter(
    ({ environmentId }) => !search.machine || search.machine === environmentId,
  );
  const supported = scoped.filter(
    ({ connection, serverConfig }) =>
      connection.phase === "connected" &&
      serverConfig?.environment.capabilities.worktreeAudit === true,
  );
  const readable = useEnvironmentsWithScope(supported, AuthOrchestrationReadScope);
  const operable = useEnvironmentsWithScope(supported, AuthOrchestrationOperateScope);
  const queried = supported.filter(({ environmentId }) => readable.has(environmentId));
  const key = environmentIdsKey(queried.map(({ environmentId }) => environmentId));
  const scans = useAtomValue(auditListsAtom(key));
  const permissions = useAtomValue(canRemoveAtom(key));

  const environmentStates = scoped.map((environment) => {
    const { environmentId, serverConfig, connection } = environment;
    const environmentLabel = settingsScopeEnvironmentLabel(environment, environments);
    const index = queried.findIndex((candidate) => candidate.environmentId === environmentId);
    const scan = scans[index];
    const audit = scan?._tag === "Success" ? scan.value : null;
    const status =
      connection.phase !== "connected"
        ? gt`Offline`
        : serverConfig === null
          ? gt`Waiting for environment details…`
          : serverConfig.environment.capabilities.worktreeAudit !== true
            ? gt`Worktree audit is not supported by this environment.`
            : !readable.has(environmentId)
              ? gt`Worktree read access is unavailable.`
              : scan?._tag === "Failure" && !scan.waiting
                ? gt`Could not scan this environment.`
                : audit === null || scan?.waiting
                  ? gt`Scanning worktrees…`
                  : !audit.complete
                    ? gt`The scan is incomplete.`
                    : null;
    return {
      environmentId,
      environmentLabel,
      audit,
      status,
      canRemove:
        !pending && permissions[index] === true && scan?._tag === "Success" && !scan.waiting,
    };
  });
  const rows = mergeWorktreeAudits(
    environmentStates.flatMap(({ audit, environmentId, environmentLabel }) =>
      audit ? [{ audit, environmentId, environmentLabel }] : [],
    ),
  );
  const summary = summarizeWorktreeAudit(
    rows,
    environmentStates.every(({ status }) => status === null),
  );
  const visible = filterWorktreeAudit(rows, {
    state: filter,
    environmentId: null,
    search: keyword,
  });
  const writable = new Set(
    environmentStates
      .filter(({ canRemove }) => canRemove)
      .map(({ environmentId }) => environmentId),
  );
  const removable = new Map(
    visible.flatMap((entry) => {
      const item = writable.has(entry.environmentId) ? worktreeRemoval(entry) : null;
      return item ? [[entry.key, item] as const] : [];
    }),
  );
  const selected = new Set(
    [...removable]
      .filter(([key, item]) => checked.get(key) === item.target.confirmationToken)
      .map(([key]) => key),
  );
  const focused = focusWorktree
    ? rows.find(({ row }) => row.worktreeId === focusWorktree)
    : undefined;
  const inspectedKey =
    inspection && inspection.focus === focusWorktree ? inspection.key : focused?.key;
  const inspected = rows.find(({ key }) => key === inspectedKey) ?? visible[0] ?? rows[0] ?? null;
  const inspectedDetails = useAtomValue(
    inspected
      ? serverEnvironment.serverInspectWorktree({
          environmentId: inspected.environmentId,
          input: { worktreeId: inspected.row.worktreeId },
        })
      : noInspectionAtom,
  );
  const inspectedRemoval =
    inspected !== null &&
    writable.has(inspected.environmentId) &&
    inspectedDetails !== null &&
    inspectedDetails._tag === "Success" &&
    !inspectedDetails.waiting
      ? worktreeRemoval({ ...inspected, row: inspectedDetails.value.row })
      : null;
  const dialogCurrent =
    snapshot !== null &&
    isWorktreeConfirmationCurrent(
      snapshot.items,
      snapshot.source === "inspect"
        ? new Map(inspectedRemoval ? [[inspectedRemoval.key, inspectedRemoval] as const] : [])
        : removable,
    );

  const handleFilter = useStableCallback((next: WorktreeAuditFilter) => {
    setFilter(next);
    setChecked(new Map());
  });
  const handleSort = useStableCallback(setSort);
  const handleSelect = useStableCallback((key: string, next: boolean) => {
    const item = removable.get(key);
    setChecked((previous) => {
      const selection = new Map(previous);
      if (next && item) selection.set(key, item.target.confirmationToken);
      else selection.delete(key);
      return selection;
    });
  });
  const handleSelectAll = useStableCallback((next: boolean) =>
    setChecked(
      next
        ? new Map([...removable].map(([key, { target }]) => [key, target.confirmationToken]))
        : new Map(),
    ),
  );
  const handleInspect = useStableCallback((key: string) =>
    setInspection({ key, focus: focusWorktree }),
  );
  const handleInspectThreads = useStableCallback((key: string) => {
    setInspection({ key, focus: focusWorktree });
    requestAnimationFrame(() => {
      document
        .getElementById("worktree-audit-inspector-threads")
        ?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  });
  const handleOpenArchivedThread = useStableCallback(
    (environmentId: EnvironmentId, threadId: ThreadId) => {
      const target = scopeThreadRef(environmentId, threadId);
      const threadKey = scopedThreadKey(target);
      if (openingThread.current !== null) return;
      openingThread.current = threadKey;
      setOpeningThreadKey(threadKey);
      void settlePromise(() => unarchiveThread(target, { navigate: true }))
        .finally(() => {
          if (openingThread.current === threadKey) {
            openingThread.current = null;
            setOpeningThreadKey(null);
          }
        })
        .then((result) => {
          const failure = result._tag === "Failure" ? result : result.value;
          if (failure._tag === "Failure" && !isAtomCommandInterrupted(failure)) {
            const error = squashAtomCommandFailure(failure);
            toastManager.add(
              stackedThreadToast({
                type: "error",
                title: gt`Failed to open archived thread`,
                description:
                  error instanceof Error
                    ? (thrownErrorMessage(error, m) ?? error.message)
                    : gt`An error occurred.`,
              }),
            );
          }
        });
    },
  );
  const handleRemove = useStableCallback(() =>
    setSnapshot({
      source: "list",
      items: [...removable.values()].filter(({ key }) => selected.has(key)),
    }),
  );
  const handleRemoveOne = useStableCallback((key: string) => {
    if (inspectedRemoval?.key === key) {
      setSnapshot({ source: "inspect", items: [inspectedRemoval] });
    }
  });
  const handleClose = useStableCallback(() => setSnapshot(null));
  const handleDismiss = useStableCallback(() => setResults([]));
  const handleConfirm = useStableCallback(async () => {
    if (!snapshot?.items.length || !dialogCurrent || running.current) return;
    running.current = true;
    setPending(true);
    setSnapshot(null);
    setChecked(new Map());
    const outcomes = await Promise.all(
      planWorktreeRemoval(snapshot.items).map(async ({ environmentId, batches }) => {
        const outcomes: AuditRemovalResult[] = [];
        let stopped = false;
        for (const batch of batches) {
          if (
            stopped ||
            !registry.get(serverEnvironment.serverRemoveWorktrees.permissionAtom(environmentId))
          ) {
            outcomes.push(...reconcileWorktreeRemoval(batch, "not_attempted"));
            stopped = true;
            continue;
          }
          const result = await run({
            environmentId,
            input: { targets: batch.map(({ target }) => target) },
          });
          outcomes.push(
            ...reconcileWorktreeRemoval(batch, result._tag === "Success" ? result.value : null),
          );
          stopped = result._tag !== "Success";
        }
        return outcomes;
      }),
    );
    setResults(outcomes.flat());
    setPending(false);
    running.current = false;
  });

  return (
    <SettingsPageContainer width="expanded" showScope={false}>
      <div className="@container min-w-0 space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="rounded-xl border border-border/60 bg-accent p-2.5 text-accent-foreground">
              <FolderTreeIcon className="size-5" />
            </span>
            <div className="min-w-0 space-y-1">
              <h1 className="text-xl font-semibold tracking-tight">
                <T>Worktree management</T>
              </h1>
              <p className="text-sm text-muted-foreground">
                <T>
                  Review worktrees and explicitly remove eligible worktrees with non-forced Git
                  removal.
                </T>
              </p>
              <p className="text-xs text-muted-foreground">
                <T>
                  Automatic cleanup rules stay unchanged and are configured under{" "}
                  <Var>
                    <Link
                      to="/settings/worktrees"
                      className="underline underline-offset-2"
                    >{gt`Code → Worktrees`}</Link>
                  </Var>
                  .
                </T>
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outline"
            render={<Link to="/settings/maintenance" hash="storage-cleanup-last-run" />}
          >
            <T>Cleanup report</T>
          </Button>
        </header>
        <AuditOverview summary={summary} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label={gt`Filter by worktree status`}
            className="flex max-w-full flex-wrap gap-1 rounded-lg border border-border/60 bg-muted/35 p-1"
          >
            {states.map((state) => (
              <Button
                key={state}
                variant={state === filter ? "secondary" : "ghost"}
                size="xs"
                aria-pressed={state === filter}
                onClick={() => handleFilter(state)}
              >
                {m(auditStateLabels[state])}{" "}
                <span className="tabular-nums text-muted-foreground">
                  {summary.totals[state].count}
                </span>
              </Button>
            ))}
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
            <div className="w-40 shrink-0">
              <Select<string>
                value={search.machine ?? ALL_ENVIRONMENTS}
                disabled={pending}
                onValueChange={(value) =>
                  selectScope({
                    machine: value && value !== ALL_ENVIRONMENTS ? value : undefined,
                    project: undefined,
                    checkout: undefined,
                  })
                }
                items={[
                  { value: ALL_ENVIRONMENTS, label: gt`All environments` },
                  ...environments.map((environment) => ({
                    value: environment.environmentId,
                    label: settingsScopeEnvironmentLabel(environment, environments),
                  })),
                ]}
              >
                <SelectTrigger size="sm" aria-label={gt`Filter by environment`}>
                  <SelectValue placeholder={gt`All environments`} />
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={ALL_ENVIRONMENTS}>
                    <T>All environments</T>
                  </SelectItem>
                  {environments.map((environment) => (
                    <SelectItem key={environment.environmentId} value={environment.environmentId}>
                      {settingsScopeEnvironmentLabel(environment, environments)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <div className="min-w-44 flex-1">
              <Input
                type="search"
                size="sm"
                value={keyword}
                aria-label={gt`Search worktrees`}
                placeholder={gt`Search path, branch, or project…`}
                onChange={(event) => {
                  setKeyword(event.currentTarget.value);
                  setChecked(new Map());
                }}
              />
            </div>
            <div className="w-36 shrink-0">
              <Select<WorktreeAuditSort>
                value={sort}
                items={sorts.map((value) => ({ value, label: m(auditSortLabels[value]) }))}
                onValueChange={(value) => {
                  if (value) setSort(value);
                }}
              >
                <SelectTrigger size="sm" aria-label={gt`Sort worktrees`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {sorts.map((value) => (
                    <SelectItem key={value} value={value}>
                      {m(auditSortLabels[value])}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={pending || queried.length === 0}
              onClick={() => {
                setChecked(new Map());
                for (const { environmentId } of queried)
                  registry.refresh(
                    serverEnvironment.serverListWorktreeAudit({ environmentId, input: {} }),
                  );
                if (inspected)
                  registry.refresh(
                    serverEnvironment.serverInspectWorktree({
                      environmentId: inspected.environmentId,
                      input: { worktreeId: inspected.row.worktreeId },
                    }),
                  );
              }}
            >
              <RefreshCwIcon />
              <T>Refresh</T>
            </Button>
          </div>
        </div>
        <div role="status" className="space-y-1 text-xs text-muted-foreground empty:hidden">
          {scoped.length === 0 && (
            <p>
              {search.machine
                ? gt`This environment is no longer available.`
                : gt`No environments are available.`}
            </p>
          )}
          {environmentStates.map(
            ({ environmentId, environmentLabel, status }) =>
              status && (
                <p key={environmentId}>
                  <span className="font-medium text-foreground">{environmentLabel}</span>: {status}
                </p>
              ),
          )}
          {focusWorktree &&
            !focused &&
            (environmentStates.some(({ audit }) => audit !== null) || scoped.length === 0) && (
              <p>
                <T>The worktree from the cleanup report is not in the current scan.</T>
              </p>
            )}
          {pending && (
            <p>
              <T>Checking and removing confirmed worktrees…</T>
            </p>
          )}
        </div>
        {results.length > 0 && <RemovalReport results={results} onDismiss={handleDismiss} />}
        <div className="grid min-w-0 items-start gap-4 @min-[780px]:grid-cols-[minmax(0,1fr)_minmax(280px,35%)]">
          <WorktreeAuditTable
            rows={visible}
            removable={removable}
            operableEnvironments={operable}
            openingThreadKey={openingThreadKey}
            selected={selected}
            inspected={inspected?.key ?? null}
            sort={sort}
            nowMs={nowMs}
            onSelect={handleSelect}
            onSelectAll={handleSelectAll}
            onInspect={handleInspect}
            onInspectThreads={handleInspectThreads}
            onOpenArchivedThread={handleOpenArchivedThread}
            onSort={handleSort}
            onRemove={handleRemove}
          />
          <div className="min-w-0 @min-[780px]:sticky @min-[780px]:top-4 @min-[780px]:max-h-[calc(100dvh-10rem)] @min-[780px]:overflow-y-auto">
            <WorktreeAuditInspector
              entry={inspected}
              nowMs={nowMs}
              canRemove={inspectedRemoval !== null}
              canOperate={inspected !== null && operable.has(inspected.environmentId)}
              openingThreadKey={openingThreadKey}
              onOpenArchivedThread={handleOpenArchivedThread}
              onRemove={handleRemoveOne}
            />
          </div>
        </div>
      </div>
      <WorktreeAuditRemoveDialog
        snapshot={snapshot?.items ?? null}
        current={dialogCurrent}
        onClose={handleClose}
        onConfirm={handleConfirm}
      />
    </SettingsPageContainer>
  );
}
