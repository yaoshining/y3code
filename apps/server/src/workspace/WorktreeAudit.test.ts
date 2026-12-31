import { describe, expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, EventId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { RemoveWorktreesInput } from "@t3tools/contracts/worktreeAudit";
import type { TerminalSummary } from "@t3tools/contracts/terminal";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as PendingSettleScripts from "../orchestration-v2/PendingSettleScripts.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { ProviderSessionManagerV2 } from "../orchestration-v2/ProviderSessionManager.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as Settings from "../serverSettings.ts";
import { TerminalManager } from "../terminal/Manager.ts";
import * as GitVcs from "../vcs/GitVcsDriver.ts";
import * as TaskFolderStore from "./TaskFolderStore.ts";
import * as WorktreeAudit from "./WorktreeAudit.ts";
import { withWorkspaceLease } from "./workspaceLease.ts";

const testLayer = Layer.mergeAll(
  GitVcs.layer,
  Settings.layerTest(),
  ProjectStore.layer,
  TaskFolderStore.layer,
  PendingSettleScripts.layer,
  Layer.mock(ProjectionStoreV2)({ getThreadShell: () => Effect.succeed(null) }),
  Layer.succeed(ServerEnvironmentIdentity, {
    getEnvironmentId: Effect.succeed(EnvironmentId.make("audit-test")),
  }),
).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "worktree-audit-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const isRemoveWorktreesInput = Schema.is(RemoveWorktreesInput);
const projectId = ProjectId.make("test-project");
const at = "2026-06-01T12:00:00.000Z";
const fixture = Effect.fn("WorktreeAudit.testFixture")(function* (
  readDirectory?: (
    fs: FileSystem.FileSystem,
    repo: string,
  ) => FileSystem.FileSystem["readDirectory"],
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const taskFolders = yield* TaskFolderStore.TaskFolderStore;
  const driver = yield* GitVcs.GitVcsDriver;
  const root = yield* fs.realPath(config.baseDir);
  const repo = path.join(root, "source");
  const managed = yield* fs
    .realPath(config.worktreesDir)
    .pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        fs
          .makeDirectory(config.worktreesDir, { recursive: true })
          .pipe(Effect.andThen(fs.realPath(config.worktreesDir))),
      ),
    );
  yield* fs.makeDirectory(repo);
  const git = (args: ReadonlyArray<string>, cwd = repo) =>
    driver
      .execute({
        operation: "WorktreeAudit.testGit",
        cwd,
        args,
        timeoutMs: 5_000,
      })
      .pipe(Effect.map(({ stdout }) => stdout.trim()));
  yield* git(["init", "-b", "main"]);
  yield* git(["config", "user.name", "Audit Test"]);
  yield* git(["config", "user.email", "audit@example.test"]);
  yield* fs.writeFileString(path.join(repo, "README"), "base\n");
  yield* fs.writeFileString(path.join(repo, ".gitignore"), "node_modules/\n");
  yield* fs.writeFileString(path.join(repo, ".gitattributes"), "README filter=audit\n");
  yield* git(["add", "--", "."]);
  yield* git(["commit", "-m", "base"]);
  const base = yield* git(["rev-parse", "HEAD"]);
  yield* git(["remote", "add", "origin", path.join(root, "not-a-remote")]);
  yield* git(["update-ref", "refs/remotes/origin/main", base]);
  yield* git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);
  yield* projects.apply({
    aggregateKind: "project",
    aggregateId: projectId,
    eventId: EventId.make("audit-project"),
    occurredAt: at,
    sequence: 1,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: "Source",
      workspaceRoot: repo,
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
  let openTerminals: ReadonlyArray<TerminalSummary> = [];
  let liveSession = false;
  const occupied = Layer.mergeAll(
    Layer.mock(TerminalManager)({ listMetadata: Effect.sync(() => openTerminals) }),
    Layer.mock(ProviderSessionManagerV2)({ isLive: () => Effect.sync(() => liveSession) }),
  );
  let beforeStrictRemoval: (target: string) => Effect.Effect<void> = () => Effect.void;
  const audit = yield* Effect.service(WorktreeAudit.WorktreeAudit).pipe(
    Effect.provide(WorktreeAudit.layer.pipe(Layer.provide(occupied))),
    Effect.provideService(
      FileSystem.FileSystem,
      readDirectory ? { ...fs, readDirectory: readDirectory(fs, repo) } : fs,
    ),
    Effect.provideService(GitVcs.GitVcsDriver, {
      ...driver,
      removeWorktreeStrict: (input) =>
        Effect.suspend(() => beforeStrictRemoval(input.path)).pipe(
          Effect.andThen(driver.removeWorktreeStrict(input)),
        ),
    }),
  );
  const add = Effect.fn("WorktreeAudit.testAdd")(function* (
    name: string,
    options: { detached?: boolean; outside?: boolean } = {},
  ) {
    const target = path.join(options.outside ? root : managed, name);
    yield* git([
      "worktree",
      "add",
      ...(options.detached ? ["--detach"] : ["-b", `audit-${name}`]),
      "--",
      target,
      base,
    ]);
    return target;
  });
  const row = Effect.fn("WorktreeAudit.testRow")(function* (target: string) {
    const report = yield* audit.list();
    const row = report.rows.find((row) => row.path === target);
    expect(row, JSON.stringify(report)).toBeDefined();
    return row!;
  });
  const preview = Effect.fn("WorktreeAudit.testPreview")(function* (target: string) {
    const shown = yield* row(target);
    expect(shown, JSON.stringify(shown)).toMatchObject({ state: "eligible", blockers: [] });
    const checked = yield* audit.inspect({ worktreeId: shown.worktreeId });
    expect(checked.row.confirmationToken).not.toBeNull();
    return { worktreeId: shown.worktreeId, confirmationToken: checked.row.confirmationToken! };
  });
  const bind = (target: string, id: string, archived: boolean, deleted = false) => sql`
    INSERT INTO orchestration_v2_projection_threads
      (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
       created_at, updated_at, archived_at, deleted_at, payload_json)
    VALUES (${id}, ${projectId}, ${id}, 'codex', 'default', 'default', ${at}, ${at},
      ${archived ? at : null}, ${deleted ? at : null}, ${JSON.stringify({ title: id, worktreePath: target })})
  `;
  const startSession = (cwd: string) =>
    sql`
    INSERT INTO orchestration_v2_projection_provider_sessions (provider_session_id, provider, status, updated_at, payload_json)
    VALUES ('live', 'codex', 'ready', ${at}, ${JSON.stringify({
      id: "live",
      driver: "codex",
      providerInstanceId: "codex",
      status: "ready",
      cwd,
      model: null,
      capabilities: CodexProviderCapabilities,
      createdAt: at,
      updatedAt: at,
      lastError: null,
    })})
  `.pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          liveSession = true;
        }),
      ),
    );
  return {
    fs,
    path,
    sql,
    repo,
    base,
    driver,
    audit,
    git,
    add,
    row,
    preview,
    bind,
    startSession,
    taskFolders,
    beforeStrictRemoval: (hook: typeof beforeStrictRemoval) => {
      beforeStrictRemoval = hook;
    },
    setTerminals: (value: typeof openTerminals) =>
      Effect.sync(() => {
        openTerminals = value;
      }),
  };
});

describe("WorktreeAudit", () => {
  it.effect("keeps every managed worktree eligible when main checkout size scans time out", () =>
    Effect.gen(function* () {
      const sizing = yield* Deferred.make<void>();
      const scanned = new Set<string>();
      const f = yield* fixture(
        (fs, repo) => (target, options) =>
          target === repo
            ? Deferred.succeed(sizing, undefined).pipe(Effect.andThen(Effect.never))
            : fs
                .readDirectory(target, options)
                .pipe(Effect.tap(() => Effect.sync(() => scanned.add(target)))),
      );
      const first = yield* f.add("first");
      const second = yield* f.add("second", { detached: true });
      const listing = yield* f.audit.list().pipe(Effect.forkScoped);
      yield* Deferred.await(sizing);
      expect(scanned.has(first)).toBe(true);
      expect(scanned.has(second)).toBe(true);
      yield* TestClock.adjust("1500 millis");
      const report = yield* Fiber.join(listing);
      expect(report.complete).toBe(false);
      expect(report.rows.map(({ path }) => path)).toEqual([first, second, f.repo]);
      expect(report.rows[2]).toMatchObject({ kind: "main", sizeBytes: null });
      const targets = report.rows.slice(0, 2).map((row) => {
        expect(row).toMatchObject({
          state: "eligible",
          merge: { state: "merged" },
          files: { tracked: 0, untracked: 0, ignored: 0 },
          sizeBytes: expect.any(Number),
          confirmationToken: expect.any(String),
        });
        return { worktreeId: row.worktreeId, confirmationToken: row.confirmationToken! };
      });
      expect((yield* f.audit.remove({ targets })).results.map(({ outcome }) => outcome)).toEqual([
        "removed",
        "removed",
      ]);
      expect(yield* f.fs.exists(first)).toBe(false);
      expect(yield* f.fs.exists(second)).toBe(false);
      expect(yield* f.fs.exists(f.repo)).toBe(true);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "keeps main, external, task-folder and archived or stopped thread checkouts read-only/in use",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture();
        const outside = yield* f.add("outside", { outside: true });
        const task = yield* f.add("task");
        const linked = yield* f.add("bound");
        yield* f.taskFolders.put({
          root: task,
          projectId,
          projectRoot: f.repo,
          anchor: f.repo,
          projectPath: task,
          projectIsWorktree: true,
          repositories: [],
        });
        yield* f.bind(linked, "deleted-old", false, true);
        yield* f.bind(linked, "stopped", false);
        yield* f.bind(linked, "archived", true);
        yield* f.fs.writeFileString(f.path.join(linked, "README"), "edited\n");
        yield* f.fs.writeFileString(f.path.join(linked, "untracked"), "local\n");
        yield* f.fs.makeDirectory(f.path.join(linked, "node_modules"));
        yield* f.fs.writeFileString(f.path.join(linked, "node_modules", "local"), "ignored\n");
        expect(yield* f.row(f.repo)).toMatchObject({
          kind: "main",
          state: "read_only",
          confirmationToken: null,
          sizeBytes: expect.any(Number),
        });
        expect(yield* f.row(outside)).toMatchObject({
          kind: "external",
          state: "read_only",
          blockers: ["outside_managed_root"],
          sizeBytes: expect.any(Number),
        });
        expect(yield* f.row(task)).toMatchObject({
          kind: "task_folder",
          state: "read_only",
          blockers: ["task_folder"],
        });
        const row = yield* f.row(linked);
        expect(row).toMatchObject({
          threadCount: 2,
          threads: [
            { threadId: "stopped", title: "stopped", state: "idle" },
            { threadId: "archived", title: "archived", state: "archived" },
          ],
          state: "in_use",
          blockers: ["linked_threads", "tracked_changes", "untracked_files", "ignored_files"],
          merge: { state: "merged", baseSha: f.base },
          files: { tracked: 1, untracked: 1, ignored: 1 },
          confirmationToken: null,
          sizeBytes: expect.any(Number),
        });
        expect((yield* f.audit.inspect({ worktreeId: row.worktreeId })).threads).toEqual([
          { threadId: "stopped", title: "stopped", state: "idle" },
          { threadId: "archived", title: "archived", state: "archived" },
          { threadId: "deleted-old", title: "deleted-old", state: "deleted" },
        ]);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "proves detached ancestry, withholds eligibility for unmerged, squash-only and unknown ancestry",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture();
        const linked = yield* f.add("detached", { detached: true });
        if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) {
          expect(yield* f.row(linked)).toMatchObject({
            state: "read_only",
            blockers: ["unsupported_git"],
          });
          return;
        }
        expect(yield* f.row(linked)).toMatchObject({
          state: "eligible",
          branch: null,
          createdAt: null,
          lastUsedAt: null,
          merge: { state: "merged", baseRef: "refs/remotes/origin/main", baseSha: f.base },
        });
        yield* f.fs.writeFileString(f.path.join(linked, "README"), "not merged\n");
        yield* f.git(["commit", "-am", "change"], linked);
        expect(yield* f.row(linked)).toMatchObject({
          state: "blocked",
          blockers: ["unmerged"],
          confirmationToken: null,
        });
        const head = yield* f.git(["rev-parse", "HEAD"], linked);
        yield* f.git(["merge", "--squash", head]);
        yield* f.git(["commit", "-m", "squash merge"]);
        yield* f.git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
        expect(yield* f.row(linked)).toMatchObject({ state: "blocked", blockers: ["unmerged"] });
        yield* f.git(["symbolic-ref", "--delete", "refs/remotes/origin/HEAD"]);
        expect(yield* f.row(linked)).toMatchObject({
          state: "blocked",
          blockers: ["unknown_merge"],
        });
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("protects tracked, untracked, ignored, hidden-index and nested repository data", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
      const target = yield* f.add("files");
      const confirmation = yield* f.preview(target);
      yield* f.fs.writeFileString(f.path.join(target, "README"), "tracked changes\n");
      yield* f.fs.writeFileString(f.path.join(target, "untracked"), "keep\n");
      const ignored = f.path.join(target, "node_modules");
      yield* f.fs.makeDirectory(ignored);
      yield* f.git(["init", "--bare"], ignored);
      expect((yield* f.audit.remove({ targets: [confirmation] })).results[0]).toMatchObject({
        outcome: "blocked",
        blockers: expect.arrayContaining([
          "tracked_changes",
          "untracked_files",
          "ignored_files",
          "nested_repository",
        ]),
      });
      yield* f.git(["update-index", "--assume-unchanged", "README"], target);
      expect((yield* f.row(target)).blockers).toContain("hidden_tracked_changes");
      expect(yield* f.fs.exists(f.path.join(ignored, "HEAD"))).toBe(true);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect(
    "revalidates terminal, live session and deletion outbox occupancy in a partial batch",
    () =>
      Effect.gen(function* () {
        const f = yield* fixture();
        if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
        const occupied = yield* f.add("occupied");
        const pending = yield* f.add("pending-deletion");
        const clean = yield* f.add("clean", { detached: true });
        const confirmations = [
          yield* f.preview(occupied),
          yield* f.preview(pending),
          yield* f.preview(clean),
        ];
        yield* f.bind(pending, "deleted-and-pending", false, true);
        yield* f.sql`
          INSERT INTO orchestration_v2_effect_outbox
            (effect_id, command_id, thread_id, effect_type, payload_json, status, available_at, created_at, updated_at)
          VALUES ('cleanup', 'delete', 'deleted-and-pending', 'thread-deletion.finalize', '{}', 'pending', ${at}, ${at}, ${at})
        `;
        yield* f.startSession(occupied);
        yield* f.setTerminals([
          {
            threadId: "terminal-owner",
            terminalId: "shell",
            cwd: occupied,
            worktreePath: null,
            status: "running",
            pid: 1,
            exitCode: null,
            exitSignal: null,
            hasRunningSubprocess: true,
            label: "Shell",
            updatedAt: at,
          },
        ]);
        const results = (yield* f.audit.remove({ targets: confirmations })).results;
        expect(results).toMatchObject([
          { outcome: "blocked", blockers: ["active_session", "open_terminal"] },
          { outcome: "blocked", blockers: ["deletion_pending"] },
          { outcome: "removed", blockers: [] },
        ]);
        expect(yield* f.fs.exists(occupied)).toBe(true);
        expect(yield* f.fs.exists(clean)).toBe(false);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("rejects expired, mutated HEAD and recreated registration confirmations", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
      const expired = yield* f.add("expired");
      const changed = yield* f.add("changed", { detached: true });
      const rebuilt = yield* f.add("rebuilt", { detached: true });
      const first = yield* f.preview(expired);
      yield* TestClock.adjust("5 minutes");
      const second = yield* f.preview(changed);
      const third = yield* f.preview(rebuilt);
      yield* f.git(["commit", "--allow-empty", "-m", "new head"], changed);
      yield* f.git(["worktree", "remove", "--", rebuilt]);
      yield* f.add("rebuilt", { detached: true });
      expect(
        (yield* f.audit.remove({ targets: [first, second, third] })).results.map(
          ({ outcome }) => outcome,
        ),
      ).toEqual(["stale", "stale", "stale"]);
      for (const target of [expired, changed, rebuilt])
        expect(yield* f.fs.exists(target)).toBe(true);
      const duplicate = { targets: [third, third] };
      expect(isRemoveWorktreesInput(duplicate)).toBe(false);
      expect(yield* Effect.flip(f.audit.remove(duplicate))).toMatchObject({
        code: "invalid_batch",
      });
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("disables required conversion for audit while preserving tracked edits", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
      const target = yield* f.add("required-filter");
      const confirmation = yield* f.preview(target);
      yield* f.git(["config", "filter.audit.required", "true"]);
      const edited = f.path.join(target, "README");
      yield* f.fs.writeFileString(edited, "tracked local edit\n");
      expect((yield* f.row(target)).blockers).toContain("tracked_changes");
      expect((yield* f.audit.inspect(confirmation)).row.blockers).toContain("tracked_changes");
      expect((yield* f.audit.remove({ targets: [confirmation] })).results[0]).toMatchObject({
        outcome: "blocked",
        blockers: ["tracked_changes"],
      });
      expect(yield* f.fs.readFileString(edited)).toBe("tracked local edit\n");
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect.each(["HEAD", "base SHA", "base ref", "expiry"] as const)(
    "reports stale when %s changes between the audit and strict Git removal",
    (change) =>
      Effect.gen(function* () {
        const f = yield* fixture();
        if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
        const target = yield* f.add("confirmed", { detached: true });
        yield* f.git(["commit", "--allow-empty", "-m", "new main"], f.repo);
        const advanced = yield* f.git(["rev-parse", "HEAD"]);
        const confirmation = yield* f.preview(target);
        const entered = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        f.beforeStrictRemoval(() =>
          Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(resume))),
        );
        const removing = yield* f.audit.remove({ targets: [confirmation] }).pipe(Effect.forkScoped);
        yield* Deferred.await(entered);
        if (change === "HEAD") yield* f.git(["update-ref", "HEAD", advanced], target);
        if (change === "base SHA")
          yield* f.git(["update-ref", "refs/remotes/origin/main", advanced]);
        if (change === "base ref") {
          yield* f.git(["update-ref", "refs/remotes/origin/other", f.base]);
          yield* f.git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/other"]);
        }
        if (change === "expiry") yield* TestClock.adjust("5 minutes");
        yield* Deferred.succeed(resume, undefined);
        expect((yield* Fiber.join(removing)).results[0]).toMatchObject({ outcome: "stale" });
        expect(yield* f.fs.exists(target)).toBe(true);
      }).pipe(Effect.provide(testLayer)),
  );

  it.effect("re-reads a thread published by a competing workspace lease before deleting", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
      const target = yield* f.add("contended");
      const confirmation = yield* f.preview(target);
      const acquired = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const binding = yield* withWorkspaceLease(
        target,
        Deferred.succeed(acquired, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(f.bind(target, "newly-bound", false)),
        ),
      ).pipe(Effect.forkScoped);
      yield* Deferred.await(acquired);
      const removing = yield* f.audit.remove({ targets: [confirmation] }).pipe(Effect.forkScoped);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(binding);
      expect((yield* Fiber.join(removing)).results[0]).toMatchObject({
        outcome: "blocked",
        blockers: ["linked_threads"],
      });
      expect(yield* f.fs.exists(target)).toBe(true);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("reports Windows junction risk as read-only on unsupported Git", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      const target = yield* f.add("windows");
      const platform = Effect.provideService(HostProcess.Platform, "win32");
      if (yield* f.driver.supportsStrictWorktreeRemoval(f.repo).pipe(platform)) return;
      const row = yield* f.row(target).pipe(platform);
      expect(row).toMatchObject({
        state: "read_only",
        blockers: ["unsupported_git"],
        confirmationToken: null,
      });
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("blocks removal while a per-worktree Git operation is paused", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
      const target = yield* f.add("paused-rebase", { detached: true });
      const confirmation = yield* f.preview(target);
      const worktreeGitDir = f.path.resolve(
        target,
        yield* f.git(["rev-parse", "--git-dir"], target),
      );
      yield* f.fs.makeDirectory(f.path.join(worktreeGitDir, "rebase-merge"), { recursive: true });
      expect(yield* f.row(target)).toMatchObject({
        state: "blocked",
        blockers: ["git_operation_in_progress"],
        confirmationToken: null,
      });
      expect((yield* f.audit.remove({ targets: [confirmation] })).results[0]).toMatchObject({
        outcome: "stale",
      });
      expect(
        (yield* Effect.exit(f.driver.removeWorktreeStrict({ cwd: f.repo, path: target })))._tag,
      ).toBe("Failure");
      expect(yield* f.fs.exists(target)).toBe(true);
    }).pipe(Effect.provide(testLayer)),
  );

  it.effect("preserves trailing non-breaking spaces in remote HEAD symbolic-ref names", () =>
    Effect.gen(function* () {
      const f = yield* fixture();
      if (!(yield* f.driver.supportsStrictWorktreeRemoval(f.repo))) return;
      const target = yield* f.add("nbsp-ref", { detached: true });
      yield* f.git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main\u00a0"]);
      expect(yield* f.row(target)).toMatchObject({
        state: "blocked",
        merge: { state: "unknown", baseRef: "refs/remotes/origin/main\u00a0", baseSha: null },
        blockers: ["unknown_merge"],
        confirmationToken: null,
      });
    }).pipe(Effect.provide(testLayer)),
  );
});
