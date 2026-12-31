import * as NodeOS from "node:os";

import { GitCommandError } from "@t3tools/contracts/git";
import type { WorktreeAuditBlockerCode } from "@t3tools/contracts/worktreeAudit";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type { GitVcsDriver } from "./GitVcsDriver.ts";

export const strictWorktreeGitEnv = {
  GIT_CONFIG: undefined,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: NodeOS.devNull,
  GIT_OPTIONAL_LOCKS: "0",
  GIT_NO_LAZY_FETCH: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_GRAFT_FILE: NodeOS.devNull,
  GIT_EXTERNAL_DIFF: undefined,
  GIT_TERMINAL_PROMPT: "0",
  GIT_ALLOW_PROTOCOL: "",
};

export const strictWorktreeGitArgs = [
  "-c",
  "core.fsmonitor=false",
  "-c",
  `core.hooksPath=${NodeOS.devNull}`,
  "-c",
  "core.untrackedCache=false",
  "-c",
  "core.trustctime=true",
  "-c",
  "core.checkStat=default",
  "-c",
  "diff.external=",
  "-c",
  "core.sshCommand=",
  "-c",
  "core.askPass=",
  "-c",
  "credential.helper=",
  "-c",
  "protocol.allow=never",
];

const read = Effect.fn("GitVcsDriver.readStrictWorktreeGitState")(function* (
  execute: GitVcsDriver["Service"]["execute"],
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const operation = "GitVcsDriver.inspectStrictWorktreeFiles";
  const result = yield* execute({
    operation,
    cwd,
    args: [...strictWorktreeGitArgs, ...args],
    env: strictWorktreeGitEnv,
    maxOutputBytes: 16 * 1024 * 1024,
    timeoutMs: 8_000,
  });
  if (result.stdoutTruncated || result.exitCode !== 0) {
    return yield* new GitCommandError({
      operation,
      command: "git config / status / ls-files",
      cwd,
      detail: "The worktree Git state could not be fully inspected.",
    });
  }
  return result.stdout;
});

export const readStrictWorktreeFilterOverrides = Effect.fn(
  "GitVcsDriver.readStrictWorktreeFilterOverrides",
)(function* (
  execute: GitVcsDriver["Service"]["execute"],
  cwd: string,
  gitArgs: ReadonlyArray<string> = [],
) {
  const config = yield* read(execute, cwd, [
    ...gitArgs,
    "config",
    "--null",
    "--list",
    "--name-only",
    "--includes",
  ]);
  const names = new Set<string>();
  for (const key of config.split("\0")) {
    const match = /^filter\.([\s\S]*)\.(?:clean|process|smudge|required)$/i.exec(key);
    if (!match) continue;
    const name = match[1]!;
    if (!name || /[^a-z0-9_.-]/i.test(name)) {
      return yield* new GitCommandError({
        operation: "GitVcsDriver.readStrictWorktreeFilterOverrides",
        command: "git config",
        cwd,
        detail: "A configured worktree filter cannot be safely disabled.",
      });
    }
    names.add(name);
  }
  return [...names].flatMap((name) => [
    "-c",
    `filter.${name}.clean=`,
    "-c",
    `filter.${name}.process=`,
    "-c",
    `filter.${name}.smudge=`,
    "-c",
    `filter.${name}.required=false`,
  ]);
});

export const walkStrictWorktree = Effect.fn("GitVcsDriver.walkStrictWorktree")(function* (
  cwd: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const incomplete = new GitCommandError({
    operation: "GitVcsDriver.walkStrictWorktree",
    command: "scan worktree directory",
    cwd,
    detail: "The worktree files could not be fully inspected.",
  });
  const root = yield* fs.lstat(cwd);
  if (root.type !== "Directory") return yield* incomplete;
  let bytes = 0n;
  let visited = 0;
  let nestedRepository = false;
  const pending = [cwd];
  while (pending.length > 0) {
    const dir = pending.pop()!;
    const entries = yield* fs.readDirectory(dir);
    visited += entries.length;
    if (visited > 200_000) return yield* incomplete;
    if (dir !== cwd && !nestedRepository) {
      const names = new Set(entries.map((name) => name.toLowerCase()));
      nestedRepository =
        names.has(".git") ||
        (names.has("head") &&
          names.has("objects") &&
          (names.has("refs") || names.has("reftable") || names.has("packed-refs")));
    }
    for (const name of entries) {
      if (dir === cwd && name === ".git") continue;
      const child = path.join(dir, name);
      const info = yield* fs.lstat(child);
      if (info.dev !== root.dev) return yield* incomplete;
      if (info.type === "Directory") pending.push(child);
      else if (info.type === "File" && Option.getOrUndefined(info.nlink) === 1n) {
        bytes += Option.match(info.blocks, {
          onNone: () => info.size,
          onSome: (blocks) => blocks * 512n,
        });
      } else if (info.type !== "File" && info.type !== "SymbolicLink") return yield* incomplete;
    }
  }
  return {
    nestedRepository,
    sizeBytes: bytes > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(bytes),
  };
});

const pausedGitOperationMarkers = [
  "rebase-merge",
  "rebase-apply",
  "MERGE_HEAD",
  "CHERRY_PICK_HEAD",
  "REVERT_HEAD",
  "BISECT_LOG",
  "sequencer",
] as const;

export const inspectStrictWorktreeFiles = Effect.fn("GitVcsDriver.inspectStrictWorktreeFiles")(
  function* (execute: GitVcsDriver["Service"]["execute"], cwd: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const readIndex = (overrides: ReadonlyArray<string>) =>
      read(execute, cwd, [...overrides, "ls-files", "-v", "--stage", "-z"]).pipe(
        Effect.map((output) => output.split("\0").slice(0, -1)),
      );
    const gitlinks = (index: ReadonlyArray<string>) =>
      index.filter((entry) => /^\S 160000 /.test(entry));
    const initialOverrides = yield* readStrictWorktreeFilterOverrides(execute, cwd);
    const submodules = gitlinks(yield* readIndex(initialOverrides));
    const blockers: WorktreeAuditBlockerCode[] = [];
    const incomplete = new GitCommandError({
      operation: "GitVcsDriver.inspectStrictWorktreeFiles",
      command: "git status / ls-files",
      cwd,
      detail: "The worktree index could not be verified.",
    });
    for (const entry of submodules) {
      const submodule = path.resolve(cwd, entry.slice(entry.indexOf("\t") + 1));
      const relative = path.relative(cwd, submodule);
      if (
        !relative ||
        path.isAbsolute(relative) ||
        relative === ".." ||
        relative.startsWith(`..${path.sep}`)
      )
        return yield* incomplete;
      const info = yield* fs
        .lstat(submodule)
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)));
      if (
        info !== null &&
        (info.type !== "Directory" || (yield* fs.readDirectory(submodule)).length > 0)
      ) {
        blockers.push("submodules");
        break;
      }
    }

    const worktreeGitDir = path.resolve(
      cwd,
      (yield* read(execute, cwd, ["rev-parse", "--git-dir"])).replace(/\r?\n$/, ""),
    );
    const hasPausedOperation = (yield* Effect.forEach(
      pausedGitOperationMarkers,
      (marker) =>
        fs.lstat(path.join(worktreeGitDir, marker)).pipe(
          Effect.as(true),
          Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(false)),
        ),
      { concurrency: 4 },
    )).some(Boolean);
    if (hasPausedOperation) blockers.push("git_operation_in_progress");

    const overrides =
      submodules.length === 0
        ? initialOverrides
        : yield* readStrictWorktreeFilterOverrides(execute, cwd);
    const finalIndex = yield* readIndex(overrides);
    if (gitlinks(finalIndex).join("\0") !== submodules.join("\0")) return yield* incomplete;
    const status = (yield* read(execute, cwd, [
      ...overrides,
      "status",
      "--porcelain=v1",
      "-z",
      "--no-renames",
      "--untracked-files=all",
      "--ignored=traditional",
      "--ignore-submodules=dirty",
    ]))
      .split("\0")
      .slice(0, -1);
    const files = { tracked: 0, untracked: 0, ignored: 0 };
    for (const entry of status) {
      if (entry.startsWith("?? ")) files.untracked++;
      else if (entry.startsWith("!! ")) files.ignored++;
      else files.tracked++;
    }
    if (files.tracked > 0) blockers.push("tracked_changes");
    if (files.untracked > 0) blockers.push("untracked_files");
    if (files.ignored > 0) blockers.push("ignored_files");
    // Git status and native removal trust these index flags, even when the file changed.
    if (finalIndex.some((entry) => /^[a-zS] /.test(entry))) blockers.push("hidden_tracked_changes");
    return { blockers, files, overrides };
  },
  (effect) => effect.pipe(Effect.timeout("15 seconds")),
);
