import { OrchestrationV2ProviderSessionJson } from "@t3tools/contracts/orchestrationV2";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  WorktreeAuditError,
  type InspectWorktreeInput,
  type InspectWorktreeResult,
  type ListWorktreeAuditResult,
  type RemoveWorktreesInput,
  type RemoveWorktreesResult,
  type RemoveWorktreeResult,
  type WorktreeAuditBlockerCode,
  WorktreeAuditRow,
} from "@t3tools/contracts/worktreeAudit";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import { PendingSettleScripts } from "../orchestration-v2/PendingSettleScripts.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import { TerminalManager } from "../terminal/Manager.ts";
import {
  GitVcsDriver,
  RepositoryHooks,
  type GitWorktreeRegistration,
  type GitWorktreeRegistrations,
} from "../vcs/GitVcsDriver.ts";
import { inspectStrictWorktreeFiles, walkStrictWorktree } from "../vcs/strictWorktreeFiles.ts";
import { TaskFolderStore } from "./TaskFolderStore.ts";
import { makeWorktreeInspection } from "./WorktreeInspection.ts";
import { withWorkspaceLease, withWorktreeAuditRemovalReservation } from "./workspaceLease.ts";

const LIST_LIMIT = 200;
const RESPONSE_BYTES = 512 * 1024;
const DISCOVERY_LIMIT = 512;
const CONCURRENCY = 6;
const TOKEN_TTL_MS = 5 * 60_000;
const isWorktreeAuditError = Schema.is(WorktreeAuditError);
const encodeRow = Schema.encodeEffect(Schema.fromJsonString(WorktreeAuditRow));
const utf8 = (value: string) => new TextEncoder().encode(value);
const tokenPayload = (fields: ReadonlyArray<string | number | null>) =>
  utf8(JSON.stringify(fields));
const decodeSession = Schema.decodeUnknownEffect(
  Schema.fromJsonString(OrchestrationV2ProviderSessionJson),
);

type AuditThread = InspectWorktreeResult["threads"][number];
const auditThreadOrder: Record<AuditThread["state"], number> = {
  active: 0,
  idle: 1,
  settled: 2,
  archived: 3,
  deleted: 4,
};
type ThreadBinding = {
  readonly threadId: string;
  readonly title: string;
  readonly worktreePath: string;
  readonly deletedAt: string | null;
  readonly archivedAt: string | null;
  readonly updatedAt: string;
  readonly pendingOutbox: number;
  readonly pendingWork: number;
};

type Candidate = {
  readonly id: string;
  readonly entry: GitWorktreeRegistration;
  readonly nulDelimited: boolean;
  readonly commonDir: string;
  readonly repositoryPath: string;
  readonly checkout: string;
  readonly exists: boolean;
  readonly project: WorktreeAuditRow["project"];
};

export class WorktreeAudit extends Context.Service<
  WorktreeAudit,
  {
    readonly list: () => Effect.Effect<ListWorktreeAuditResult, WorktreeAuditError>;
    readonly inspect: (
      input: InspectWorktreeInput,
    ) => Effect.Effect<InspectWorktreeResult, WorktreeAuditError>;
    readonly remove: (
      input: RemoveWorktreesInput,
    ) => Effect.Effect<RemoveWorktreesResult, WorktreeAuditError>;
  }
>()("t3/workspace/WorktreeAudit") {}

const unavailable = new WorktreeAuditError({ code: "unavailable" });
const notFound = new WorktreeAuditError({ code: "not_found" });

const withinBudget = Effect.fn("WorktreeAudit.withinBudget")(function* <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  deadline: number,
  maxMs = Infinity,
) {
  const remaining = Math.min(maxMs, deadline - (yield* Clock.currentTimeMillis));
  return remaining > 0
    ? yield* effect.pipe(Effect.timeout(remaining), Effect.option)
    : Option.none<A>();
});

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver;
  const projects = yield* ProjectStoreV2;
  const projections = yield* ProjectionStoreV2;
  const taskFolders = yield* TaskFolderStore;
  const terminals = yield* TerminalManager;
  const providerSessions = yield* ProviderSessionManagerV2;
  const settle = yield* PendingSettleScripts;
  const sql = yield* SqlClient.SqlClient;
  const environmentId = yield* (yield* ServerEnvironmentIdentity).getEnvironmentId;
  const random = yield* SecureRandom.SecureRandom;
  const mac = yield* Mac.Mac;
  const secret = yield* random.randomBytes(32).pipe(Effect.orDie);
  const signingKey = yield* Mac.key(Mac.hmacSha256, secret).pipe(Effect.orDie);
  const inspection = yield* makeWorktreeInspection;

  const readThreads = sql<ThreadBinding>`
    SELECT t.thread_id AS "threadId", t.title,
      json_extract(t.payload_json, '$.worktreePath') AS "worktreePath", t.deleted_at AS "deletedAt",
      t.archived_at AS "archivedAt", t.updated_at AS "updatedAt",
      EXISTS (SELECT 1 FROM orchestration_v2_effect_outbox o
        WHERE o.thread_id = t.thread_id AND o.status NOT IN ('succeeded', 'cancelled')) AS "pendingOutbox",
      (EXISTS (SELECT 1 FROM pending_settle_scripts s WHERE s.thread_id = t.thread_id)
        OR EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests r
          WHERE r.thread_id = t.thread_id AND r.resolved_at IS NULL)
        OR EXISTS (SELECT 1 FROM scheduled_tasks s WHERE s.thread_id = t.thread_id AND s.enabled = 1)) AS "pendingWork"
    FROM orchestration_v2_projection_threads t
    WHERE json_extract(t.payload_json, '$.worktreePath') IS NOT NULL
    ORDER BY (t.deleted_at IS NOT NULL) ASC, (t.archived_at IS NOT NULL) ASC, t.updated_at DESC, t.thread_id ASC
  `.pipe(NodeSqliteClient.readOnly);

  const locations = Effect.fn("WorktreeAudit.locations")(function* (target: string) {
    const resolved = path.resolve(target);
    const location = yield* inspection.location(resolved);
    return [resolved, location];
  });

  const snapshot = Effect.fn("WorktreeAudit.snapshot")(function* () {
    const { roots, projectRows, folders, bindings } = yield* Effect.all(
      {
        roots: inspection.roots(),
        projectRows: projects.listShells(),
        folders: taskFolders.list,
        bindings: readThreads,
      },
      { concurrency: 4 },
    );
    const projectPaths = projectRows.flatMap((project) => [
      project.workspaceRoot,
      ...(project.trackedFolders ?? []).map(({ path }) => path),
    ]);
    const taskPaths = folders.flatMap((folder) => [
      folder.root,
      folder.projectPath,
      ...folder.repositories.map(({ worktreePath }) => worktreePath),
    ]);
    const projectLocations = (yield* Effect.forEach(projectPaths, locations, {
      concurrency: 16,
    })).flat();
    const taskLocations = (yield* Effect.forEach(taskPaths, locations, { concurrency: 16 })).flat();
    const resolvedBindings = yield* Effect.forEach(
      bindings,
      (binding) =>
        locations(binding.worktreePath).pipe(Effect.map((paths) => ({ ...binding, paths }))),
      { concurrency: 16 },
    );
    return {
      roots,
      projectRows,
      projectLocations,
      folders,
      taskLocations,
      bindings: resolvedBindings,
    };
  });

  const readOccupancy = Effect.fn("WorktreeAudit.readOccupancy")(function* () {
    const terminalMetadata = yield* terminals.listMetadata;
    const sessionRows = yield* sql<{ payload: string }>`
      SELECT payload_json AS payload FROM orchestration_v2_projection_provider_sessions WHERE status != 'stopped'
    `.pipe(NodeSqliteClient.readOnly);
    const terminalPaths = yield* Effect.forEach(
      terminalMetadata.filter(({ status }) => status === "starting" || status === "running"),
      (terminal) =>
        Effect.forEach(
          terminal.worktreePath === null ? [terminal.cwd] : [terminal.cwd, terminal.worktreePath],
          locations,
        ).pipe(Effect.map((entries) => entries.flat())),
      { concurrency: 16 },
    );
    const livePaths = yield* Effect.forEach(
      sessionRows,
      ({ payload }) =>
        Effect.gen(function* () {
          const session = yield* decodeSession(payload);
          return (yield* providerSessions.isLive(session.id)) ? yield* locations(session.cwd) : [];
        }),
      { concurrency: 16 },
    );
    return { terminalPaths, livePaths };
  });

  const discover = Effect.fn("WorktreeAudit.discover")(function* (
    state: Effect.Success<ReturnType<typeof snapshot>>,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const deadline = now + 8_000;
    const known = new Map<string, OrchestrationProjectShell | null>();
    const add = (cwd: string, project: OrchestrationProjectShell | null) => {
      if (!path.isAbsolute(cwd) || known.size >= DISCOVERY_LIMIT) return;
      const target = path.resolve(cwd);
      if (!known.has(target)) known.set(target, project);
    };
    for (const project of state.projectRows) {
      add(project.workspaceRoot, project);
      for (const folder of project.trackedFolders ?? []) add(folder.path, project);
    }
    for (const folder of state.folders) {
      add(folder.projectPath, null);
      for (const checkout of folder.repositories) add(checkout.worktreePath, null);
    }
    for (const binding of state.bindings) add(binding.worktreePath, null);

    let complete = true;
    let limited = known.size >= DISCOVERY_LIMIT;
    let visited = 0;
    const scan = Effect.fn("WorktreeAudit.scanManagedLayout")(function* (
      directory: string,
      depth: number,
    ): Effect.fn.Return<void, PlatformError.PlatformError> {
      if (limited) return;
      if (++visited > DISCOVERY_LIMIT || (yield* Clock.currentTimeMillis) >= deadline) {
        limited = true;
        return;
      }
      const gitFile = yield* fs
        .lstat(path.join(directory, ".git"))
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));
      if (gitFile !== null) {
        if (gitFile.type === "File" || gitFile.type === "Directory") add(directory, null);
        if (known.size >= DISCOVERY_LIMIT) limited = true;
        return;
      }
      if (
        depth === 0 ||
        directory !== path.resolve(directory) ||
        state.projectLocations.includes(directory)
      )
        return;
      for (const name of yield* fs.readDirectory(directory)) {
        if (limited) break;
        if (name.startsWith(".") || name === "node_modules") continue;
        const child = path.join(directory, name);
        yield* fs.lstat(child).pipe(
          Effect.flatMap((info) =>
            info.type === "Directory" ? scan(child, depth - 1) : Effect.void,
          ),
          Effect.catch(() =>
            Effect.sync(() => {
              complete = false;
            }),
          ),
        );
      }
    });
    for (const root of state.roots) {
      if (Option.isNone(yield* withinBudget(scan(root, 4), deadline))) complete = false;
    }

    const repositories = new Map<
      string,
      GitWorktreeRegistrations & { project: OrchestrationProjectShell | null }
    >();
    const registeredPaths = new Set<string>();
    // A project's registration list already covers its linked checkouts found on disk.
    const sources = [...known];
    for (const group of [
      sources.filter(([, project]) => project !== null),
      sources.filter(([, project]) => project === null),
    ]) {
      const pending = group.filter(([cwd]) => !registeredPaths.has(inspection.key(cwd)));
      const found = yield* Effect.forEach(
        pending,
        ([cwd]) =>
          withinBudget(
            inspection
              .realIfPresent(cwd)
              .pipe(
                Effect.flatMap((present) =>
                  present === null ? Effect.succeed(null) : git.listWorktreeRegistrations(cwd),
                ),
              ),
            deadline,
            2_000,
          ),
        { concurrency: CONCURRENCY },
      );
      for (const [index, result] of found.entries()) {
        const project = pending[index]![1];
        if (Option.isNone(result)) {
          complete = false;
          continue;
        }
        if (result.value === null) continue;
        const repoKey = inspection.key(result.value.commonDir);
        const existing = repositories.get(repoKey);
        if (existing === undefined) {
          repositories.set(repoKey, { ...result.value, project });
          for (const entry of result.value.entries) registeredPaths.add(inspection.key(entry.path));
        } else if (project && existing.project?.id !== project.id) {
          existing.project = null;
        }
      }
    }
    const registrations: Omit<Candidate, "id" | "checkout" | "exists">[] = [];
    for (const [commonDir, { project, entries, nulDelimited }] of repositories) {
      const repositoryPath = entries[0]!.path;
      const room = DISCOVERY_LIMIT - registrations.length;
      if (entries.length > room) limited = true;
      for (const entry of entries.slice(0, room))
        registrations.push({ entry, commonDir, project, nulDelimited, repositoryPath });
      if (entries.length > room) break;
    }
    const candidates = yield* Effect.forEach(
      registrations,
      (registration) =>
        Effect.gen(function* () {
          const { entry, commonDir } = registration;
          const real = yield* withinBudget(inspection.realIfPresent(entry.path), deadline + 1_000);
          if (Option.isNone(real)) complete = false;
          const present = Option.getOrNull(real);
          const checkout = present ?? entry.path;
          const id = yield* inspection.worktreeId(commonDir, inspection.key(checkout));
          return { ...registration, checkout, id, exists: present !== null };
        }),
      { concurrency: CONCURRENCY },
    );
    return { candidates, complete: complete && !limited };
  });

  const token = Effect.fn("WorktreeAudit.signConfirmation")(function* (
    row: WorktreeAuditRow,
    identity: string,
    expires: number,
  ) {
    const signature = yield* mac.sign(
      signingKey,
      tokenPayload([
        environmentId,
        row.worktreeId,
        identity,
        row.headSha,
        row.branch,
        row.merge.baseRef,
        row.merge.baseSha,
        expires,
      ]),
    );
    return `${expires}.${Hex.encode(signature)}`;
  });

  const occupancy = (
    candidate: Candidate,
    state: Effect.Success<ReturnType<typeof snapshot>>,
    activity: Effect.Success<ReturnType<typeof readOccupancy>>,
  ) => {
    const occupies = (targets: ReadonlyArray<string>) =>
      targets.some(
        (target) =>
          inspection.contains(candidate.checkout, target) ||
          inspection.contains(candidate.entry.path, target),
      );
    const threads = state.bindings.filter((binding) => occupies(binding.paths));
    const threadCount = threads.filter(({ deletedAt }) => deletedAt === null).length;
    const liveSessionCount = activity.livePaths.filter(occupies).length;
    const openTerminalCount = activity.terminalPaths.filter(occupies).length;
    const blockers: WorktreeAuditBlockerCode[] = [];
    if (threadCount > 0) blockers.push("linked_threads");
    if (liveSessionCount > 0) blockers.push("active_session");
    if (openTerminalCount > 0) blockers.push("open_terminal");
    if (
      threads.some(
        (t) =>
          t.pendingWork ||
          settle.has(ThreadId.make(t.threadId)) ||
          (t.deletedAt === null && t.pendingOutbox),
      )
    )
      blockers.push("pending_work");
    if (threads.some((t) => t.deletedAt !== null && t.pendingOutbox))
      blockers.push("deletion_pending");
    return { threads, threadCount, openTerminalCount, liveSessionCount, blockers };
  };

  const overlaps = (checkout: string, other: string) =>
    inspection.contains(checkout, other) || inspection.contains(other, checkout);

  const classify = (candidate: Candidate, state: Effect.Success<ReturnType<typeof snapshot>>) => {
    const { entry, checkout, exists } = candidate;
    const managed = state.roots.some(
      (root) =>
        inspection.key(root) !== inspection.key(checkout) && inspection.contains(root, checkout),
    );
    const taskFolder = state.taskLocations.some((other) => overlaps(checkout, other));
    const kind: WorktreeAuditRow["kind"] = entry.main
      ? "main"
      : entry.prunable || !exists
        ? "stale"
        : taskFolder
          ? "task_folder"
          : managed
            ? "managed"
            : "external";
    return { managed, taskFolder, kind };
  };

  const walkCheckout = (checkout: string) =>
    walkStrictWorktree(checkout).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );

  const fallbackAuditThread = (binding: ThreadBinding): AuditThread => ({
    threadId: ThreadId.make(binding.threadId),
    title: binding.title.slice(0, 16_384),
    state:
      binding.deletedAt !== null ? "deleted" : binding.archivedAt !== null ? "archived" : "idle",
  });

  const resolveAuditThreads = Effect.fn("WorktreeAudit.resolveAuditThreads")(function* (
    bindings: ReadonlyArray<ThreadBinding>,
    limit: number,
  ) {
    const resolved = yield* Effect.forEach(
      bindings.slice(0, limit),
      (binding) =>
        Effect.gen(function* () {
          const threadId = ThreadId.make(binding.threadId);
          const shell =
            binding.deletedAt === null ? yield* projections.getThreadShell(threadId) : null;
          const state: AuditThread["state"] =
            binding.deletedAt !== null
              ? "deleted"
              : shell?.activeRunId
                ? "active"
                : shell?.archivedAt || binding.archivedAt
                  ? "archived"
                  : shell?.settledAt
                    ? "settled"
                    : "idle";
          return {
            thread: {
              threadId,
              title: (shell?.title ?? binding.title).slice(0, 16_384),
              state,
            } satisfies AuditThread,
            updatedAt: binding.updatedAt,
          };
        }),
      { concurrency: 8 },
    );
    return resolved
      .toSorted(
        (left, right) =>
          auditThreadOrder[left.thread.state] - auditThreadOrder[right.thread.state] ||
          right.updatedAt.localeCompare(left.updatedAt) ||
          left.thread.threadId.localeCompare(right.thread.threadId),
      )
      .map(({ thread }) => thread);
  });

  const examine = Effect.fn("WorktreeAudit.examine")(function* (
    candidate: Candidate,
    state: Effect.Success<ReturnType<typeof snapshot>>,
    activity: Effect.Success<ReturnType<typeof readOccupancy>>,
    mode: { readonly deadline: number } | "inspect" | "remove",
  ) {
    const { entry, checkout, repositoryPath, commonDir } = candidate;
    const usage = occupancy(candidate, state, activity);
    const blockers = [...usage.blockers];
    const { managed, taskFolder, kind } = classify(candidate, state);
    const projectCheckout = state.projectLocations.some((root) =>
      inspection.contains(checkout, root),
    );
    if (entry.main) blockers.push("main_checkout");
    if (kind === "stale") blockers.push("not_registered");
    if (taskFolder) blockers.push("task_folder");
    if (!managed && !entry.main) blockers.push("outside_managed_root");
    if (projectCheckout && !entry.main) blockers.push("project_checkout");
    if (entry.locked) blockers.push("locked");
    let readOnly = kind !== "managed" || projectCheckout || entry.bare;
    let identity: string | null = null;
    let merge: WorktreeAuditRow["merge"] = {
      state: "not_applicable",
      baseRef: null,
      baseSha: null,
    };
    let files: WorktreeAuditRow["files"] = null;
    const audit = <A, E>(effect: Effect.Effect<A, E>) =>
      typeof mode === "object"
        ? withinBudget(effect, mode.deadline, 2_000)
        : effect.pipe(Effect.option);
    if (!readOnly && blockers.length === 0) {
      if (
        inspection.key(entry.path) !== inspection.key(checkout) ||
        overlaps(checkout, repositoryPath) ||
        inspection.contains(checkout, commonDir)
      ) {
        blockers.push("unsafe_path");
        readOnly = true;
      } else {
        const verified = yield* audit(
          Effect.gen(function* () {
            if (
              !candidate.nulDelimited ||
              !(yield* git
                .supportsStrictWorktreeRemoval(repositoryPath)
                .pipe(Effect.orElseSucceed(() => false)))
            )
              return { blocker: "unsupported_git" } as const;
            return yield* git
              .readWorktreeRegistrationIdentity({ commonDir, path: entry.path })
              .pipe(
                Effect.map((identity) => ({ identity })),
                Effect.orElseSucceed(() => ({ blocker: "unsafe_path" }) as const),
              );
          }),
        );
        if (Option.isNone(verified)) {
          blockers.push("inspection_incomplete");
        } else if ("blocker" in verified.value) {
          blockers.push(verified.value.blocker);
          readOnly = true;
        } else {
          identity = verified.value.identity;
        }
      }
    }
    if (
      identity !== null ||
      (mode !== "remove" && managed && kind !== "main" && kind !== "stale")
    ) {
      const probedMerge = yield* audit(
        inspection.probeMerge({
          cwd: repositoryPath,
          commonDir,
          headSha: entry.branch !== null || entry.detached ? entry.headSha : null,
        }),
      );
      merge = Option.getOrElse(probedMerge, () => ({
        state: "unknown" as const,
        baseRef: null,
        baseSha: null,
      }));
      if (merge.state === "unmerged") blockers.push("unmerged");
      if (merge.state === "unknown") blockers.push("unknown_merge");
      const probedFiles = yield* audit(
        inspectStrictWorktreeFiles(git.execute, checkout).pipe(
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        ),
      );
      if (Option.isSome(probedFiles)) {
        files = probedFiles.value.files;
        blockers.push(...probedFiles.value.blockers);
      } else if (!blockers.includes("inspection_incomplete")) {
        blockers.push("inspection_incomplete");
      }
    }
    let sizeBytes: number | null = null;
    const needsSafetyWalk = identity !== null && (blockers.length === 0 || mode === "remove");
    if (needsSafetyWalk || (mode === "inspect" && candidate.exists)) {
      const walk =
        typeof mode === "object"
          ? yield* withinBudget(walkCheckout(checkout), mode.deadline, 3_000)
          : yield* walkCheckout(checkout).pipe(
              Effect.timeout(mode === "inspect" ? 5_000 : 3_000),
              Effect.option,
            );
      if (Option.isSome(walk)) {
        sizeBytes = walk.value.sizeBytes;
        if (kind === "managed" && walk.value.nestedRepository) blockers.push("nested_repository");
      } else if (needsSafetyWalk && !blockers.includes("inspection_incomplete")) {
        blockers.push("inspection_incomplete");
      }
    }
    const activeBindings = usage.threads.filter(({ deletedAt }) => deletedAt === null);
    const previewThreads =
      mode === "remove" || activeBindings.length === 0
        ? []
        : Option.getOrElse(yield* audit(resolveAuditThreads(activeBindings, 3)), () =>
            activeBindings.slice(0, 3).map(fallbackAuditThread),
          );
    const row: WorktreeAuditRow = {
      worktreeId: candidate.id,
      project: candidate.project
        ? {
            id: candidate.project.id,
            title: candidate.project.title.slice(0, 16_384),
            workspaceRoot: candidate.project.workspaceRoot,
          }
        : null,
      repositoryPath,
      path: checkout,
      name: path.basename(checkout) || checkout,
      kind,
      branch: entry.branch,
      headSha: entry.headSha,
      locked: entry.locked,
      createdAt: null,
      lastUsedAt: null,
      sizeBytes,
      merge,
      files,
      threadCount: usage.threadCount,
      threads: previewThreads,
      liveSessionCount: usage.liveSessionCount,
      openTerminalCount: usage.openTerminalCount,
      state:
        usage.threadCount > 0
          ? "in_use"
          : readOnly
            ? "read_only"
            : usage.blockers.length > 0
              ? "in_use"
              : blockers.length > 0
                ? "blocked"
                : "eligible",
      blockers,
      confirmationToken: null,
    };
    return { row, identity, exists: candidate.exists, threads: usage.threads };
  });

  const withConfirmation = (row: WorktreeAuditRow, identity: string | null, now: number) =>
    row.state === "eligible" && identity !== null
      ? token(row, identity, now + TOKEN_TTL_MS).pipe(
          Effect.map((confirmationToken) => ({ ...row, confirmationToken })),
        )
      : Effect.succeed(row);

  const list = Effect.fn("WorktreeAudit.list")(
    function* () {
      const start = yield* Clock.currentTimeMillis;
      const state = yield* snapshot();
      const { candidates, complete } = yield* discover(state);
      const activity = yield* readOccupancy();
      const selected = candidates
        .map((candidate) => {
          const { kind } = classify(candidate, state);
          return { candidate, priority: kind === "managed" ? 0 : kind === "main" ? 2 : 1 };
        })
        .sort((a, b) => a.priority - b.priority)
        .slice(0, LIST_LIMIT);
      const auditDeadline = Math.min(start + 14_000, (yield* Clock.currentTimeMillis) + 6_000);
      const checked = yield* Effect.forEach(
        selected,
        ({ candidate }) =>
          examine(candidate, state, activity, {
            deadline: auditDeadline,
          }),
        { concurrency: CONCURRENCY },
      );
      // Sizing can fill in a row, but it cannot affect its removal eligibility.
      const sizeDeadline = Math.min(start + 19_000, (yield* Clock.currentTimeMillis) + 3_000);
      const sized = yield* Effect.forEach(
        checked,
        ({ row, identity, exists }) =>
          Effect.gen(function* () {
            if (row.sizeBytes === null && exists) {
              const estimate = yield* withinBudget(walkCheckout(row.path), sizeDeadline, 1_500);
              if (Option.isSome(estimate)) row = { ...row, sizeBytes: estimate.value.sizeBytes };
            }
            return { row, identity, exists };
          }),
        { concurrency: CONCURRENCY },
      );
      const rows: WorktreeAuditRow[] = [];
      const now = yield* Clock.currentTimeMillis;
      let bytes = 0;
      let sizesComplete = true;
      for (const { row: sizedRow, identity, exists } of sized) {
        const row = yield* withConfirmation(sizedRow, identity, now);
        bytes += Buffer.byteLength(yield* encodeRow(row));
        if (bytes > RESPONSE_BYTES) break;
        rows.push(row);
        if (exists && row.sizeBytes === null) sizesComplete = false;
      }
      return {
        scannedAt: DateTime.formatIso(DateTime.makeUnsafe(start)),
        rows,
        complete:
          complete &&
          sizesComplete &&
          rows.length === candidates.length &&
          rows.every(({ blockers }) => !blockers.includes("inspection_incomplete")),
      };
    },
    (effect) =>
      effect.pipe(
        Effect.timeout("20 seconds"),
        Effect.mapError(() => unavailable),
        Effect.provideService(RepositoryHooks, { _tag: "none" }),
      ),
  );

  const inspect = Effect.fn("WorktreeAudit.inspect")(
    function* (input: InspectWorktreeInput) {
      const state = yield* snapshot();
      const { candidates, complete } = yield* discover(state);
      const candidate = candidates.find(({ id }) => id === input.worktreeId);
      if (!candidate) return yield* complete ? notFound : unavailable;
      const checked = yield* examine(candidate, state, yield* readOccupancy(), "inspect");
      const threads = yield* resolveAuditThreads(checked.threads, 50);
      return {
        row: yield* withConfirmation(checked.row, checked.identity, yield* Clock.currentTimeMillis),
        threads,
        omittedThreads: checked.threads.length - threads.length,
      };
    },
    (effect) =>
      effect.pipe(
        Effect.timeout("32 seconds"),
        Effect.mapError((error) => (isWorktreeAuditError(error) ? error : unavailable)),
        Effect.provideService(RepositoryHooks, { _tag: "none" }),
      ),
  );

  const removeOne = Effect.fn("WorktreeAudit.removeOne")(function* (
    target: RemoveWorktreesInput["targets"][number],
    candidate: Candidate | undefined,
    complete: boolean,
  ) {
    const result = (
      outcome: RemoveWorktreeResult["outcome"],
      blockers: ReadonlyArray<WorktreeAuditBlockerCode> = [],
      estimatedReclaimedBytes: number | null = null,
    ): RemoveWorktreeResult => ({
      worktreeId: target.worktreeId,
      outcome,
      blockers,
      estimatedReclaimedBytes,
    });
    const stale = result("stale");
    const expiry = Number(target.confirmationToken.split(".", 1)[0]);
    if (!Number.isSafeInteger(expiry) || expiry <= (yield* Clock.currentTimeMillis)) return stale;
    if (candidate === undefined)
      return complete ? stale : result("failed", ["inspection_incomplete"]);
    const recheck = Effect.gen(function* () {
      if (expiry <= (yield* Clock.currentTimeMillis)) return stale;
      const current = yield* git.listWorktreeRegistrations(candidate.repositoryPath);
      const entry = current?.entries.find(
        (entry) => inspection.key(entry.path) === inspection.key(candidate.entry.path),
      );
      if (!entry || !current || inspection.key(current.commonDir) !== candidate.commonDir)
        return stale;
      const checkout = yield* inspection.realIfPresent(entry.path);
      if (
        checkout === null ||
        (yield* inspection.worktreeId(candidate.commonDir, inspection.key(checkout))) !==
          target.worktreeId
      )
        return stale;
      const updated = {
        ...candidate,
        entry,
        checkout,
        exists: true,
        nulDelimited: current.nulDelimited,
      };
      const checked = yield* examine(updated, yield* snapshot(), yield* readOccupancy(), "remove");
      if (checked.identity !== null) {
        const expected = yield* token(checked.row, checked.identity, expiry);
        if (!Mac.timingSafeEqual(utf8(target.confirmationToken), utf8(expected))) return stale;
      }
      if (checked.row.state !== "eligible" || checked.identity === null)
        return result("blocked", checked.row.blockers);
      // Re-read mutable app state after the audit scan; the driver checks Git again before removal.
      const latestState = yield* snapshot();
      const latest = occupancy(updated, latestState, yield* readOccupancy());
      if (latest.blockers.length > 0) return result("blocked", latest.blockers);
      if (
        !latestState.roots.some(
          (root) =>
            inspection.key(root) !== inspection.key(checkout) &&
            inspection.contains(root, checkout),
        )
      )
        return result("blocked", ["outside_managed_root"]);
      if (latestState.projectLocations.some((root) => inspection.contains(checkout, root)))
        return result("blocked", ["project_checkout"]);
      if (
        latestState.taskLocations.some(
          (root) => inspection.contains(root, checkout) || inspection.contains(checkout, root),
        )
      )
        return result("blocked", ["task_folder"]);
      const removed = yield* git
        .removeWorktreeStrict({
          cwd: candidate.repositoryPath,
          path: entry.path,
          confirmation: {
            commonDir: current.commonDir,
            identity: checked.identity,
            headSha: entry.headSha,
            branch: entry.branch,
            detached: entry.detached,
            expiresAtMs: expiry,
            baseStillMatches: inspection
              .probeMerge({
                cwd: candidate.repositoryPath,
                commonDir: current.commonDir,
                headSha: entry.headSha,
              })
              .pipe(
                Effect.map(
                  (merge) =>
                    merge.state === "merged" &&
                    merge.baseRef === checked.row.merge.baseRef &&
                    merge.baseSha === checked.row.merge.baseSha,
                ),
              ),
          },
        })
        .pipe(Effect.option);
      if (removed._tag === "None" || removed.value === "dirty")
        return result("failed", ["inspection_incomplete"]);
      return removed.value === "stale" ? stale : result("removed", [], checked.row.sizeBytes);
    });
    return yield* withWorktreeAuditRemovalReservation(
      fs,
      path,
      candidate.checkout,
      withWorkspaceLease(path.resolve(candidate.entry.path), recheck),
    ).pipe(Effect.orElseSucceed(() => result("failed", ["inspection_incomplete"])));
  });

  const remove = Effect.fn("WorktreeAudit.remove")(
    function* (input: RemoveWorktreesInput) {
      if (
        input.targets.length < 1 ||
        input.targets.length > 20 ||
        new Set(input.targets.map(({ worktreeId }) => worktreeId)).size !== input.targets.length
      )
        return yield* new WorktreeAuditError({ code: "invalid_batch" });
      const { candidates, complete } = yield* snapshot().pipe(
        Effect.flatMap(discover),
        Effect.timeout("14 seconds"),
        Effect.mapError(() => unavailable),
      );
      const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
      const results = yield* Effect.forEach(input.targets, (target) =>
        removeOne(target, byId.get(target.worktreeId), complete),
      );
      return { results };
    },
    (effect) => Effect.provideService(effect, RepositoryHooks, { _tag: "none" }),
  );
  return WorktreeAudit.of({ list, inspect, remove });
});

export const layer = Layer.effect(WorktreeAudit, make);
