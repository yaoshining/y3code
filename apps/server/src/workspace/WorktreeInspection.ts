import * as NodeOS from "node:os";

import type { WorktreeAuditRow } from "@t3tools/contracts/worktreeAudit";
import { resolveWorktreeT3Home } from "@t3tools/shared/devHome";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import { ServerConfig } from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { GitVcsDriver } from "../vcs/GitVcsDriver.ts";
import { isFilesystemRoot, managedWorktreesDirectories } from "../worktreesDirectory.ts";

export const makeWorktreeId = Effect.map(
  Digest.Digest,
  (digest) => (commonDir: string, checkout: string) =>
    digest
      .digest(Digest.sha256, new TextEncoder().encode(`${commonDir}\0${checkout}`))
      .pipe(Effect.map(Hex.encode)),
);

export const makeWorktreeInspection = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig;
  const settings = yield* ServerSettingsService;
  const git = yield* GitVcsDriver;
  const worktreeId = yield* makeWorktreeId;
  const home = yield* HostProcess.HomeDirectory;
  const windows = yield* HostProcess.isWindows;
  const devHome = (yield* resolveWorktreeT3Home(config.baseDir)) === path.resolve(config.baseDir);

  const key = (target: string) =>
    windows ? path.resolve(target).toLowerCase() : path.resolve(target);
  const contains = (root: string, target: string) => {
    const relative = path.relative(key(root), key(target));
    return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
  };
  const location = (target: string): Effect.Effect<string, PlatformError.PlatformError> =>
    fs.realPath(target).pipe(
      Effect.catchReason("PlatformError", "NotFound", () => {
        const parent = path.dirname(target);
        return parent === target
          ? Effect.succeed(target)
          : location(parent).pipe(Effect.map((real) => path.join(real, path.basename(target))));
      }),
    );
  const realIfPresent = (target: string) =>
    fs
      .realPath(target)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));
  const roots = Effect.fn("WorktreeAudit.resolveManagedRoots")(function* () {
    // Dev state may be seeded from production; it never makes those worktrees managed here.
    const configured = devHome
      ? [config.worktreesDir]
      : managedWorktreesDirectories(yield* settings.getSettings, config.worktreesDir, path, home);
    const resolved = yield* Effect.forEach(configured, realIfPresent, { concurrency: 8 });
    return [
      ...new Set(
        resolved.filter((root): root is string => root !== null && !isFilesystemRoot(root, path)),
      ),
    ];
  });

  const probeMerge = Effect.fn("WorktreeAudit.probeMerge")(function* (input: {
    cwd: string;
    commonDir: string;
    headSha: string | null;
  }): Effect.fn.Return<WorktreeAuditRow["merge"]> {
    const unknown = { state: "unknown", baseRef: null, baseSha: null } as const;
    if (input.headSha === null) return unknown;
    const read = (args: ReadonlyArray<string>) =>
      git
        .execute({
          operation: "WorktreeAudit.probeMerge",
          cwd: input.cwd,
          args: ["--git-dir", input.commonDir, ...args],
          allowNonZeroExit: true,
          env: {
            GIT_NO_REPLACE_OBJECTS: "1",
            GIT_GRAFT_FILE: NodeOS.devNull,
            GIT_NO_LAZY_FETCH: "1",
            GIT_ALLOW_PROTOCOL: "",
          },
          timeoutMs: 5_000,
          maxOutputBytes: 64 * 1024,
        })
        .pipe(Effect.option);
    const remotesResult = yield* read(["remote"]);
    if (
      remotesResult._tag === "None" ||
      remotesResult.value.exitCode !== 0 ||
      remotesResult.value.stdoutTruncated
    )
      return unknown;
    const remotes = remotesResult.value.stdout.split(/\r?\n/).filter((name) => name.length > 0);
    const remote = remotes.includes("origin")
      ? "origin"
      : remotes.length === 1
        ? remotes[0]
        : undefined;
    if (!remote) return unknown;
    const prefix = `refs/remotes/${remote}/`;
    const symbolic = yield* read(["symbolic-ref", "--no-recurse", "--quiet", `${prefix}HEAD`]);
    if (symbolic._tag === "None" || symbolic.value.exitCode !== 0 || symbolic.value.stdoutTruncated)
      return unknown;
    const baseRef = symbolic.value.stdout.replace(/\r?\n$/, "");
    if (
      !baseRef.startsWith(prefix) ||
      baseRef === `${prefix}HEAD` ||
      baseRef.includes("\n") ||
      baseRef.includes("\r")
    )
      return unknown;
    const direct = yield* read(["symbolic-ref", "--quiet", baseRef]);
    if (direct._tag === "None" || direct.value.exitCode !== 1) return { ...unknown, baseRef };
    const resolved = yield* read([
      "rev-parse",
      "--verify",
      "--end-of-options",
      `${baseRef}^{commit}`,
    ]);
    if (resolved._tag === "None" || resolved.value.exitCode !== 0 || resolved.value.stdoutTruncated)
      return { ...unknown, baseRef };
    const baseSha = resolved.value.stdout.trim();
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(baseSha)) return { ...unknown, baseRef };
    const merged = yield* read(["merge-base", "--is-ancestor", input.headSha, baseSha]);
    if (merged._tag === "Some" && merged.value.exitCode === 0)
      return { state: "merged", baseRef, baseSha };
    if (merged._tag === "Some" && merged.value.exitCode === 1) {
      const shallow = yield* read(["rev-parse", "--is-shallow-repository"]);
      if (
        shallow._tag === "Some" &&
        shallow.value.exitCode === 0 &&
        shallow.value.stdout.trim() === "false"
      )
        return { state: "unmerged", baseRef, baseSha };
    }
    return { state: "unknown", baseRef, baseSha };
  });

  return { key, contains, location, realIfPresent, roots, probeMerge, worktreeId };
});
