import {
  BOT_BACKING_PROJECT_PREFIX,
  type BotDeletionReport,
  type BotPreservedWorktree,
  type BotRecord,
  Y3BotsError,
} from "@t3tools/contracts/y3Bots";
import { CommandId, type ProjectId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId } from "@t3tools/contracts/botIds";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
import * as GitManager from "../git/GitManager.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { threadPullRequestsOf } from "../sourceControl/threadPullRequests.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import {
  inspectStrictWorktreeFiles,
  strictWorktreeGitArgs,
  strictWorktreeGitEnv,
} from "../vcs/strictWorktreeFiles.ts";
import { makeWorktreeInspection } from "../workspace/WorktreeInspection.ts";
import {
  withWorktreeAuditRemovalReservation,
  withWorkspaceLease,
} from "../workspace/workspaceLease.ts";
import {
  childSegment,
  containsPath,
  directoryIdentity,
  hasNestedMount,
  removeBotPath,
} from "./BotDeletionPaths.ts";
import * as BotStore from "./BotStore.ts";
import * as BotMemory from "./BotMemory.ts";

const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
const ownedBackingProject = (bot: BotRecord) =>
  bot.backingProjectId === `${BOT_BACKING_PROJECT_PREFIX}${bot.id}` &&
  bot.backingProjectId !== bot.projectId
    ? bot.backingProjectId
    : undefined;
const overlaps = (left: string, right: string) =>
  containsPath(left, right) || containsPath(right, left);
const inspectIdentity = (path: string, anchor: string) =>
  Effect.try({
    try: () => directoryIdentity(path, anchor),
    catch: (cause) => new Y3BotsError({ code: "internal", detail: String(cause) }),
  });

const makeWorktreeReclaimer = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const gitManager = Option.getOrUndefined(yield* Effect.serviceOption(GitManager.GitManager));
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const terminals = yield* TerminalManager.TerminalManager;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const inspection = yield* makeWorktreeInspection;

  const references = Effect.fn("BotDeletionReclaimer.references")(function* (
    bot: BotRecord,
    ownedThreadIds: readonly ThreadId[],
    excludingWorktree?: string,
  ) {
    const owned = new Set(ownedThreadIds);
    const project = ownedBackingProject(bot);
    const projectRows = yield* sql<{
      id: ProjectId;
      path: string;
    }>`SELECT project_id AS id, workspace_root AS path FROM projection_projects`;
    const threadRows = yield* sql<{
      id: ThreadId;
      path: string;
    }>`SELECT t.thread_id AS id, j.value AS path
      FROM orchestration_v2_projection_threads t, json_tree(t.payload_json) j
      WHERE j.key IN ('worktreePath', 'cwd', 'workspaceRoot') AND j.type = 'text'
      UNION ALL
      SELECT thread_id AS id, worktree_path AS path FROM projection_threads WHERE worktree_path IS NOT NULL
      UNION ALL
      SELECT t.thread_id AS id, p.workspace_root AS path FROM orchestration_v2_projection_threads t
        JOIN projection_projects p ON p.project_id = t.project_id
      WHERE json_extract(t.payload_json, '$.worktreePath') IS NULL`;
    const sessionRows = yield* sql<{ path: string }>`SELECT j.value AS path
      FROM orchestration_v2_projection_provider_sessions s, json_tree(s.payload_json) j
      WHERE s.status <> 'stopped' AND j.key IN ('cwd', 'worktreePath', 'workspaceRoot') AND j.type = 'text'
        AND EXISTS (SELECT 1 FROM orchestration_v2_projection_provider_session_bindings b
          WHERE b.provider_session_id = s.provider_session_id)`;
    const outboxRows = yield* sql<{
      threadId: ThreadId;
      path: string | null;
      cleanup: number;
    }>`SELECT e.thread_id AS threadId, j.value AS path,
        e.effect_type IN ('scheduled-tasks.cleanup', 'terminal.cleanup', 'preview.cleanup',
          'attachment.cleanup', 'thread-content.purge', 'provider-session.detach', 'thread-title.generate') AS cleanup
      FROM orchestration_v2_effect_outbox e LEFT JOIN json_tree(e.payload_json) j ON j.type = 'text'
      WHERE e.status IN ('pending', 'running')`;
    const outboxCwds = outboxRows.filter(
      ({ threadId, cleanup }) => !owned.has(threadId) || cleanup === 0,
    );
    const registered = yield* sql<{
      botId: BotId;
      path: string;
    }>`SELECT bot_id AS botId, worktree_path AS path FROM y3_bot_owned_worktrees`;
    const locations = [
      ...projectRows.filter(({ id }) => id !== project).map((row) => row.path),
      ...threadRows.filter(({ id }) => !owned.has(id)).map((row) => row.path),
      ...sessionRows.map((row) => row.path),
      ...registered
        .filter((row) => row.botId !== bot.id || row.path !== excludingWorktree)
        .map((row) => row.path),
      ...(yield* terminals.listMetadata).flatMap(({ cwd, worktreePath }) => [
        cwd,
        ...(worktreePath === null ? [] : [worktreePath]),
      ]),
    ];
    const rootsByProject = new Map(projectRows.map(({ id, path }) => [id, path]));
    for (const id of new Set(outboxCwds.map((row) => row.threadId))) {
      const shell = yield* orchestrator.getThreadShell(id);
      if (shell !== null) {
        const cwd = shell.worktreePath ?? rootsByProject.get(shell.projectId);
        if (cwd !== undefined) locations.push(cwd);
      }
    }
    for (const row of outboxCwds)
      if (row.path !== null && path.isAbsolute(row.path)) locations.push(row.path);
    return yield* Effect.forEach(
      [...new Set(locations)],
      (target) =>
        inspection.location(target).pipe(Effect.map((real) => [path.resolve(target), real])),
      { concurrency: 8 },
    ).pipe(Effect.map((locations) => locations.flat()));
  });

  const reclaim = Effect.fn("BotDeletionReclaimer.reclaimWorktree")(function* (
    snapshot: Pick<BotStore.DeletionSnapshot, "bot" | "ownedThreads">,
    candidate: BotStore.OwnedWorktree,
    mode: "delete" | "inspect" | "temporary_worker" = "delete",
  ) {
    const inspectOnly = mode === "inspect";
    const { bot, ownedThreads } = snapshot;
    const target = candidate.path;
    let branch: string | null = null;
    let prUrl: string | null = null;
    const reasons = new Set<string>();
    const preserve = (reason?: string): BotPreservedWorktree => {
      if (reason !== undefined) reasons.add(reason);
      return { path: target, reasons: [...reasons], branch, prUrl };
    };
    const safeRemove = Effect.gen(function* () {
      const shell =
        candidate.threadId === null ? null : yield* orchestrator.getThreadShell(candidate.threadId);
      const linked = shell === null ? [] : threadPullRequestsOf(shell);
      branch = shell?.branch ?? null;
      prUrl = linked[0]?.url ?? shell?.branchPullRequest?.url ?? null;
      const outstanding = linked.find(
        ({ snapshot, stack }) =>
          (snapshot !== null && snapshot.state !== "merged") ||
          stack?.layers.some(({ state }) => state !== "merged"),
      );
      if (outstanding !== undefined) {
        prUrl = outstanding.url;
        reasons.add(
          outstanding.snapshot?.state === "open" ? "open_pull_request" : "unmerged_pull_request",
        );
      }
      if (
        candidate.threadId === null ||
        !ownedThreads.includes(candidate.threadId) ||
        shell?.projectId !== candidate.projectId
      )
        return preserve("ownership_unverified");
      const roots = yield* inspection.roots();
      const managed = roots.find((root) => root !== target && containsPath(root, target));
      if (managed === undefined || !path.isAbsolute(target) || path.normalize(target) !== target)
        return preserve("outside_managed_root");
      const [repo] = yield* sql<{
        path: string;
      }>`SELECT workspace_root AS path FROM projection_projects
        WHERE project_id = ${candidate.projectId}`;
      if (repo === undefined || containsPath(target, repo.path))
        return preserve("repository_unverified");
      const registration = yield* git.listWorktreeRegistrations(repo.path);
      if (registration === null || !registration.nulDelimited)
        return preserve("repository_unverified");
      const entry = registration.entries.find((entry) => path.relative(entry.path, target) === "");
      const actualIdentity = yield* inspectIdentity(target, managed);
      if (entry === undefined && actualIdentity === null) return null;
      if (
        actualIdentity === null ||
        actualIdentity !== candidate.identity ||
        shell.worktreePath !== target ||
        entry === undefined ||
        entry.main ||
        entry.bare ||
        entry.prunable
      )
        return preserve("registration_unverified");
      const mounted = Effect.try({
        try: () => hasNestedMount(target),
        catch: (cause) => new Y3BotsError({ code: "internal", detail: String(cause) }),
      });
      if (yield* mounted) return preserve("mounted_path");
      branch = entry.branch;
      if (entry.locked) reasons.add("locked");
      if (entry.detached || branch === null || entry.headSha === null) reasons.add("detached_head");
      const run = Effect.fnUntraced(function* (args: readonly string[], cwd = repo.path) {
        const result = yield* git.execute({
          operation: "BotDeletionReclaimer.inspectWorktree",
          cwd,
          args: [...strictWorktreeGitArgs, ...args],
          timeoutMs: 8_000,
          env: strictWorktreeGitEnv,
        });
        if (result.stdoutTruncated || result.exitCode !== 0)
          return yield* Effect.fail("Git inspection did not complete");
        return result.stdout.trim();
      });
      const top = yield* run(["rev-parse", "--show-toplevel"], target);
      const common = yield* run(
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
        target,
      );
      if (
        top !== target ||
        common !== registration.commonDir ||
        registration.entries.some(({ path }) => path !== target && containsPath(target, path))
      )
        return preserve("repository_unverified");
      const admin = yield* run(["rev-parse", "--path-format=absolute", "--git-dir"], target);
      for (const name of [
        "MERGE_HEAD",
        "REBASE_HEAD",
        "rebase-merge",
        "rebase-apply",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_START",
        "BISECT_LOG",
        "sequencer",
        "index.lock",
      ]) {
        const present = yield* fs.lstat(path.join(admin, name)).pipe(
          Effect.as(true),
          Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
        );
        if (present) reasons.add("operation_in_progress");
      }
      const isShared = references(bot, ownedThreads, target).pipe(
        Effect.map((refs) => refs.some((ref) => overlaps(target, ref))),
      );
      const files = yield* inspectStrictWorktreeFiles(git.execute, target).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
      );
      if (files.blockers.some((blocker) => blocker !== "git_operation_in_progress"))
        reasons.add("dirty");
      if (yield* isShared) reasons.add("shared_reference");
      if (entry.detached || branch === null || entry.headSha === null) return preserve();
      const head = entry.headSha;
      const readRef = (args: readonly string[]) => run(["--git-dir", admin, ...args]);
      const remove = Effect.fnUntraced(function* (baseStillMatches: Effect.Effect<boolean>) {
        if (reasons.size > 0) return preserve();
        const identity = yield* git.readWorktreeRegistrationIdentity({
          commonDir: common,
          path: target,
        });
        if ((yield* inspectIdentity(target, managed)) !== candidate.identity)
          return preserve("registration_unverified");
        if (inspectOnly) return null;
        const result = yield* git.removeWorktreeStrict({
          cwd: repo.path,
          path: target,
          confirmation: {
            commonDir: common,
            identity,
            headSha: head,
            branch,
            detached: false,
            expiresAtMs: (yield* Clock.currentTimeMillis) + 30_000,
            baseStillMatches,
          },
        });
        if (result === "removed") return null;
        if (result === "dirty") reasons.add("dirty");
        return preserve(reasons.size === 0 ? "inspection_changed" : undefined);
      });
      if (mode === "temporary_worker" && linked.length === 0 && shell.branchPullRequest == null) {
        // The branch stays; a clean checkout can go if its HEAD is reachable from the root checkout.
        const rootContainsHead = Effect.gen(function* () {
          const root = yield* run(["rev-parse", "--verify", "HEAD^{commit}"]);
          yield* run(["merge-base", "--is-ancestor", head, root]);
          return true;
        }).pipe(Effect.orElseSucceed(() => false));
        if (yield* rootContainsHead)
          return yield* remove(
            Effect.gen(function* () {
              if (yield* isShared) reasons.add("shared_reference");
              return reasons.size === 0 && (yield* rootContainsHead);
            }).pipe(Effect.orElseSucceed(() => false)),
          );
      }
      const remote = yield* readRef(["remote"]);
      if (remote === "" || remote.includes("\n") || remote.startsWith("-"))
        return preserve("remote_unverified");
      const readUpstream = readRef([
        "for-each-ref",
        "--format=%(upstream:remotename)%00%(upstream:remoteref)%00%(upstream)",
        "--",
        `refs/heads/${branch}`,
      ]);
      const configuredUpstream = yield* readUpstream;
      const prefix = `refs/remotes/${remote}/`;
      const [upstreamRemote, upstreamRef, trackingRef] = configuredUpstream.split("\0");
      if (
        upstreamRemote !== remote ||
        upstreamRef !== `refs/heads/${branch}` ||
        trackingRef !== `${prefix}${branch}`
      )
        return preserve("upstream_unverified");
      const tracked = Effect.fnUntraced(function* () {
        const baseRef = yield* readRef([
          "symbolic-ref",
          "--quiet",
          "--no-recurse",
          `${prefix}HEAD`,
        ]);
        if (!baseRef.startsWith(prefix) || baseRef === `${prefix}HEAD`)
          return yield* Effect.fail("Remote default branch is unknown");
        const resolve = Effect.fnUntraced(function* (ref: string) {
          const [name, oid, type, symref] = (yield* readRef([
            "for-each-ref",
            "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(symref)",
            "--",
            ref,
          ])).split("\0");
          if (
            name !== ref ||
            type !== "commit" ||
            symref !== "" ||
            oid === undefined ||
            !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(oid)
          )
            return yield* Effect.fail("Remote-tracking ref is not a direct commit ref");
          return oid;
        });
        const [base, pushed] = yield* Effect.all([resolve(baseRef), resolve(trackingRef)]);
        return { baseRef, base, pushed };
      });
      const remoteStateOption = yield* tracked().pipe(Effect.option);
      if (Option.isNone(remoteStateOption)) return preserve("upstream_unverified");
      const remoteState = remoteStateOption.value;
      const ancestor = (tip: string) =>
        readRef(["merge-base", "--is-ancestor", head, tip]).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
      if (!(yield* ancestor(remoteState.pushed))) reasons.add("unpushed_commits");
      if (!(yield* ancestor(remoteState.base))) reasons.add("unmerged_or_unverified");
      const readUrl = readRef(["remote", "get-url", "--all", "--", remote]);
      const url = yield* readUrl;
      if (url.includes("\n")) return preserve("remote_unverified");
      const local = path.isAbsolute(url)
        ? url
        : /^(\.\.?(?:[\\/]|$))/.test(url)
          ? path.resolve(repo.path, url)
          : null;
      const bare =
        local !== null &&
        !local.includes("\n") &&
        (yield* run(["--git-dir", local, "rev-parse", "--is-bare-repository"]).pipe(
          Effect.orElseSucceed(() => ""),
        )) === "true";
      if (outstanding === undefined && !bare) {
        if (gitManager === undefined) return preserve("pull_request_unverified");
        const checked = yield* gitManager
          .branchPullRequest(
            { cwd: target, branch },
            {
              refresh: true,
              strictForRemoval: true,
            },
          )
          .pipe(Effect.option);
        if (Option.isNone(checked)) return preserve("pull_request_unverified");
        const pr = checked.value;
        if (pr !== null) {
          prUrl = pr.url;
          if (pr.state !== "merged")
            return preserve(pr.state === "open" ? "open_pull_request" : "unmerged_pull_request");
        }
        if (
          linked.some(({ url }) => url !== pr?.url) ||
          (shell.branchPullRequest != null && shell.branchPullRequest.url !== pr?.url)
        )
          return preserve("pull_request_unverified");
      } else if (
        outstanding === undefined &&
        (linked.length > 0 || shell.branchPullRequest != null)
      ) {
        return preserve("pull_request_unverified");
      }
      return yield* remove(
        Effect.gen(function* () {
          if (yield* isShared) reasons.add("shared_reference");
          const latest = yield* tracked().pipe(Effect.option);
          if (Option.isNone(latest) || (yield* readUpstream) !== configuredUpstream) {
            reasons.add("upstream_unverified");
          } else {
            if (!(yield* ancestor(latest.value.pushed))) reasons.add("unpushed_commits");
            if (!(yield* ancestor(latest.value.base))) reasons.add("unmerged_or_unverified");
            if (
              reasons.size === 0 &&
              (latest.value.baseRef !== remoteState.baseRef ||
                latest.value.base !== remoteState.base ||
                latest.value.pushed !== remoteState.pushed)
            )
              reasons.add("inspection_changed");
          }
          if ((yield* readUrl) !== url) reasons.add("remote_unverified");
          return reasons.size === 0;
        }).pipe(
          Effect.orElseSucceed(() => {
            reasons.add("inspection_incomplete");
            return false;
          }),
        ),
      );
    });
    if (!path.isAbsolute(target) || path.normalize(target) !== target)
      return preserve("invalid_path");
    return yield* (
      inspectOnly
        ? safeRemove
        : withWorktreeAuditRemovalReservation(
            fs,
            path,
            target,
            withWorkspaceLease(target, safeRemove),
          )
    ).pipe(
      Effect.timeout("90 seconds"),
      Effect.catch((cause) =>
        Effect.logWarning("Preserving a Bot worktree after an incomplete inspection", {
          path: target,
          cause,
        }).pipe(Effect.as(preserve("inspection_incomplete"))),
      ),
    );
  });
  return { references, reclaim };
});

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const store = yield* BotStore.BotStore;
  const memory = yield* BotMemory.BotMemory;
  const projects = yield* ProjectService.ProjectService;
  const random = yield* SecureRandom.SecureRandom;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const worktrees = yield* makeWorktreeReclaimer;
  // The OS can spell its temp directory through an alias (macOS /var); pin only the configured root.
  const baseDir = yield* fs.lstat(config.baseDir).pipe(
    Effect.flatMap(({ type }) =>
      type === "Directory" ? fs.realPath(config.baseDir) : Effect.succeed(config.baseDir),
    ),
    Effect.orElseSucceed(() => config.baseDir),
  );
  const homePath = (id: BotId) => path.join(baseDir, "bots", childSegment(id));
  const avatarDirectory = path.join(baseDir, "bots", "_assets");
  const fault = (botId: BotId, cause: unknown) =>
    new Y3BotsError({
      code: "internal",
      botId,
      detail: cause instanceof Error ? cause.message : String(cause),
    });

  const start = Effect.fn("BotDeletionReclaimer.fence")(function* (bot: BotRecord) {
    const home = yield* Effect.try({
      try: () => homePath(bot.id),
      catch: (cause) => fault(bot.id, cause),
    });
    const report = {
      jobId: yield* random.uuidV4(),
      botId: bot.id,
      status: "running",
      preservedWorktrees: [],
      completedSteps: ["fenced"],
      lastError: null,
      updatedAt: yield* now,
    } satisfies BotDeletionReport;
    yield* store.transaction(
      Effect.gen(function* () {
        const snapshot = {
          bot,
          home: {
            path: home,
            identity: yield* inspectIdentity(home, baseDir).pipe(Effect.orElseSucceed(() => null)),
          },
          ownedThreads: yield* store.deletionThreads(bot.id),
          assignedThreads: (yield* store.listChats(bot.id))
            .filter(({ kind, detachedAt }) => kind === "assigned" && detachedAt === undefined)
            .map(({ threadId }) => threadId),
          avatarAssets: yield* store.deletionAvatars(bot.id),
          avatarDirectoryIdentity: yield* inspectIdentity(avatarDirectory, baseDir).pipe(
            Effect.orElseSucceed(() => null),
          ),
          privateSkillPaths: (yield* store.skillPins(bot.id))
            .filter(({ path }) => containsPath(home, path))
            .map(({ path }) => path),
          ownedWorktrees: yield* store.deletionWorktrees(bot.id),
        } satisfies BotStore.DeletionSnapshot;
        yield* store.createDeletionReport(report, snapshot);
        yield* store.fenceDeletion({
          ...bot,
          authVersion: bot.authVersion + 1,
          updatedAt: BotStore.nextBotUpdatedAt(bot.updatedAt, report.updatedAt),
        });
      }),
    );
    return report;
  });

  const resume = Effect.fn("BotDeletionReclaimer.resume")(function* (
    initial: BotDeletionReport,
    stop: (snapshot: BotStore.DeletionSnapshot) => Effect.Effect<void, Y3BotsError>,
    reclaimThreads: (snapshot: BotStore.DeletionSnapshot) => Effect.Effect<void, Y3BotsError>,
    removed: (botId: BotId, projectId: ProjectId | undefined) => Effect.Effect<void>,
  ) {
    if (initial.status === "completed") return initial;
    let report: BotDeletionReport = {
      ...initial,
      status: "running",
      lastError: null,
      updatedAt: yield* now,
    };
    const step = Effect.fn("BotDeletionReclaimer.step")(function* (
      name: string,
      effect: Effect.Effect<void, Y3BotsError>,
    ) {
      if (report.completedSteps.includes(name)) return;
      yield* effect;
      const next = {
        ...report,
        completedSteps: [...report.completedSteps, name],
        updatedAt: yield* now,
      };
      yield* store.updateDeletionReport(next);
      report = next;
    });
    return yield* Effect.gen(function* () {
      yield* store.updateDeletionReport(report);
      const snapshot = yield* store.deletionSnapshot(report.jobId);
      const { bot, home, ownedThreads } = snapshot;
      if (bot.id !== report.botId || home.path !== homePath(bot.id))
        return yield* fault(report.botId, "Invalid deletion snapshot");
      yield* step("execution_detached", stop(snapshot));
      yield* step(
        "worktrees_inspected",
        Effect.gen(function* () {
          const remaining = new Set(
            (yield* store.deletionWorktrees(bot.id)).map(({ path }) => path),
          );
          for (const candidate of snapshot.ownedWorktrees) {
            if (
              !remaining.has(candidate.path) ||
              report.preservedWorktrees.some(({ path }) => path === candidate.path)
            )
              continue;
            const preserved = yield* worktrees.reclaim(snapshot, candidate);
            if (preserved === null) yield* store.forgetOwnedWorktree(bot.id, candidate.path);
            else {
              const next = {
                ...report,
                preservedWorktrees: [...report.preservedWorktrees, preserved],
                updatedAt: yield* now,
              };
              yield* store.updateDeletionReport(next);
              report = next;
            }
          }
        }),
      );
      yield* step("avatar_rows_reclaimed", store.reclaimAvatarRows(bot.id));
      yield* step(
        "bot_files_reclaimed",
        Effect.gen(function* () {
          yield* withWorktreeAuditRemovalReservation(
            fs,
            path,
            home.path,
            Effect.gen(function* () {
              const external = yield* worktrees
                .references(bot, ownedThreads)
                .pipe(Effect.mapError((cause) => fault(bot.id, cause)));
              const excluded = [...external, ...report.preservedWorktrees.map(({ path }) => path)];
              yield* memory.withMutations(() =>
                Effect.try({
                  try: () =>
                    removeBotPath({
                      base: baseDir,
                      botId: bot.id,
                      jobId: report.jobId,
                      kind: "home",
                      expectedIdentity: home.identity,
                      excluded,
                    }),
                  catch: (cause) => fault(bot.id, cause),
                }),
              );
            }),
          );
          for (const { assetId, mimeType } of snapshot.avatarAssets) {
            if (yield* store.hasAvatar(assetId)) continue;
            yield* Effect.try({
              try: () =>
                removeBotPath({
                  base: baseDir,
                  assetId,
                  extension: mimeType === "image/webp" ? "webp" : "png",
                  kind: "asset",
                  expectedIdentity: snapshot.avatarDirectoryIdentity,
                }),
              catch: (cause) => fault(bot.id, cause),
            });
          }
        }),
      );
      yield* step("private_threads_reclaimed", reclaimThreads(snapshot));
      const backing = ownedBackingProject(bot);
      if (backing !== undefined) {
        const project = yield* projects
          .getById(backing)
          .pipe(Effect.mapError((cause) => fault(bot.id, cause)));
        if (Option.isSome(project) && project.value.archivedAt === null) {
          if (path.relative(project.value.workspaceRoot, path.join(home.path, "workspace")) !== "")
            return yield* fault(
              bot.id,
              "The Bot backing project no longer points at its owned workspace",
            );
          yield* projects
            .update({
              projectId: backing,
              commandId: CommandId.make(`y3-bot-delete-project:${report.jobId}`),
              archived: true,
            })
            .pipe(Effect.mapError((cause) => fault(bot.id, cause)));
        }
      }
      const completed = {
        ...report,
        status: "completed",
        completedSteps: [...report.completedSteps, "bot_deleted"],
        updatedAt: yield* now,
      } satisfies BotDeletionReport;
      const deletedProject = yield* store.transaction(
        Effect.gen(function* () {
          const project = yield* store.permanentlyDelete(bot, completed.updatedAt);
          yield* store.updateDeletionReport(completed);
          return project;
        }),
      );
      yield* removed(bot.id, deletedProject);
      return completed;
    }).pipe(
      Effect.catch((cause) =>
        Effect.gen(function* () {
          const failed = {
            ...report,
            status: "failed",
            lastError: cause.detail ?? cause.blockingReasonCode ?? cause.message,
            updatedAt: yield* now,
          } satisfies BotDeletionReport;
          yield* store.updateDeletionReport(failed);
          yield* Effect.logWarning("Bot permanent deletion has not finished", {
            botId: report.botId,
            jobId: report.jobId,
            cause,
          });
          return failed;
        }),
      ),
    );
  });
  const inspectJobWorktree = Effect.fn("BotDeletionReclaimer.inspectJobWorktree")(function* (
    snapshot: Pick<BotStore.DeletionSnapshot, "bot" | "ownedThreads">,
    candidate: BotStore.OwnedWorktree,
  ) {
    const result = yield* worktrees.reclaim(snapshot, candidate, "inspect");
    if (result === null)
      return { path: candidate.path, reasons: [], disposition: "reclaimable" as const };
    return {
      ...result,
      disposition: result.reasons.some(
        (reason) => reason.includes("unverified") || reason === "inspection_incomplete",
      )
        ? ("unverified" as const)
        : ("preserve" as const),
    };
  });
  const removeJobAsset = Effect.fn("BotDeletionReclaimer.removeJobAsset")(function* (
    botId: BotId,
    { assetId, mimeType }: BotStore.OwnedAvatarAsset,
    expectedIdentity: string | null,
  ) {
    if (yield* store.hasAvatar(assetId)) return;
    yield* Effect.try({
      try: () =>
        removeBotPath({
          base: baseDir,
          assetId,
          extension: mimeType === "image/webp" ? "webp" : "png",
          kind: "asset",
          expectedIdentity,
        }),
      catch: (cause) => fault(botId, cause),
    });
  });
  return {
    start,
    resume,
    inspectJobWorktree,
    removeJobAsset,
    reclaimJobWorktree: worktrees.reclaim,
    avatarDirectoryIdentity: inspectIdentity(avatarDirectory, baseDir).pipe(
      Effect.orElseSucceed(() => null),
    ),
  };
});
