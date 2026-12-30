// oxlint-disable effecttsgo/node-builtin-import -- directory identity and no-follow opens are needed before unlinking.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  makeDarwinDeletionCalls,
  makeLinuxDeletionCalls,
  makeWindowsDirectoryLock,
} from "./BotDeletionNative.ts";

// oxlint-disable-next-line t3code/no-global-process-runtime -- these filesystem primitives depend on the actual kernel, not the configured platform.
const platform = NodeOS.platform();

export function childSegment(value: string): string {
  if (!/^[a-z\d][a-z\d._-]*$/i.test(value) || value.endsWith(".")) {
    throw new Error("Invalid Bot resource identifier");
  }
  return value;
}

const key = (path: string) =>
  platform === "win32" || platform === "darwin"
    ? NodePath.resolve(path).toLowerCase()
    : NodePath.resolve(path);

export function containsPath(parent: string, child: string): boolean {
  const relative = NodePath.relative(key(parent), key(child));
  return (
    !NodePath.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${NodePath.sep}`)
  );
}

function stat(path: string) {
  return NodeFS.lstatSync(path, { bigint: true, throwIfNoEntry: false });
}

type Entry = Pick<NonNullable<ReturnType<typeof stat>>, "dev" | "ino" | "mode">;
const type = (entry: Entry) => entry.mode & 0o170000n;
const isDirectory = (entry: Entry) => type(entry) === 0o040000n;
const identity = (entry: Entry) => `${entry.dev}:${entry.ino}`;
const unsafe = (path: string) => new Error(`Unsafe Bot deletion path: ${path}`);

function directoryChain(target: string, sameDeviceFrom: string) {
  if (!NodePath.isAbsolute(target) || NodePath.normalize(target) !== target) throw unsafe(target);
  const chain: Array<{ path: string; entry: Entry }> = [];
  let current = target;
  const segments = [current];
  while (NodePath.dirname(current) !== current) {
    current = NodePath.dirname(current);
    segments.push(current);
  }
  let device: bigint | undefined;
  for (const path of segments.reverse()) {
    const entry = stat(path);
    if (entry === undefined) return null;
    if (!entry.isDirectory() || entry.ino === 0n || (device !== undefined && entry.dev !== device))
      throw unsafe(path);
    if (path === sameDeviceFrom) device = entry.dev;
    if (NodePath.relative(NodeFS.realpathSync.native(path), path) !== "") throw unsafe(path);
    chain.push({ path, entry });
  }
  return chain;
}

export function directoryIdentity(path: string, anchor: string): string | null {
  if (!containsPath(anchor, path)) throw unsafe(path);
  const chain = directoryChain(path, anchor);
  return chain === null ? null : identity(chain[chain.length - 1]!.entry);
}

const linuxMounts = () =>
  NodeFS.readFileSync("/proc/self/mountinfo", "utf8")
    .split("\n")
    .flatMap((line) => {
      const mount = line.split(" ", 6)[4];
      return mount === undefined
        ? []
        : [
            mount.replace(/\\([0-7]{3})/g, (_, code: string) =>
              String.fromCharCode(Number.parseInt(code, 8)),
            ),
          ];
    });

export function hasNestedMount(path: string): boolean {
  return platform === "linux" && linuxMounts().some((mount) => containsPath(path, mount));
}

let darwinCalls: ReturnType<typeof makeDarwinDeletionCalls> | undefined;
let linuxCalls: ReturnType<typeof makeLinuxDeletionCalls> | undefined;
let windowsLock: ReturnType<typeof makeWindowsDirectoryLock> | undefined;

export function removeBotPath(
  input: { base: string; expectedIdentity: string | null } & (
    | { kind: "home"; botId: string; jobId: string; excluded: readonly string[] }
    | { kind: "asset"; assetId: string; extension: "png" | "webp" }
    | { kind: "quarantinedWorktree" | "worktreeRegistration"; path: string }
  ),
): void {
  const { base, kind } = input;
  const target =
    kind === "home"
      ? NodePath.join(base, "bots", childSegment(input.botId))
      : kind === "asset"
        ? NodePath.join(
            base,
            "bots",
            "_assets",
            `${childSegment(input.assetId)}.${input.extension}`,
          )
        : input.path;
  const parentPath = NodePath.dirname(target);
  if (
    !containsPath(base, target) ||
    target === base ||
    (kind === "worktreeRegistration" && parentPath !== NodePath.join(base, "worktrees")) ||
    (platform !== "linux" && platform !== "darwin" && platform !== "win32")
  )
    throw unsafe(target);
  const chain = directoryChain(parentPath, base);
  if (chain === null) return;
  const parentEntry = chain[chain.length - 1]!.entry;
  if (
    kind === "quarantinedWorktree" &&
    (parentPath !== base || (parentEntry.mode & 0o777n) !== 0o700n || hasNestedMount(target))
  )
    throw unsafe(target);
  const darwin = platform === "darwin" ? (darwinCalls ??= makeDarwinDeletionCalls()) : undefined;
  const unix = platform === "linux" ? (linuxCalls ??= makeLinuxDeletionCalls()) : darwin;
  const lockWindowsDirectory =
    platform === "win32" ? (windowsLock ??= makeWindowsDirectoryLock()) : undefined;
  const fdPath = (fd: number) => `/proc/self/fd/${fd}`;
  const mountId = (fd: number) =>
    /^mnt_id:\s*(\d+)$/m.exec(NodeFS.readFileSync(`/proc/self/fdinfo/${fd}`, "utf8"))?.[1];
  function anchored(parentFd: number | undefined, path: string) {
    return parentFd !== undefined && platform === "linux"
      ? NodePath.join(fdPath(parentFd), NodePath.basename(path))
      : path;
  }
  function lstat(parentFd: number | undefined, path: string): Entry | undefined {
    return darwin !== undefined && parentFd !== undefined
      ? darwin.stat(parentFd, NodePath.basename(path))
      : stat(anchored(parentFd, path));
  }
  const verify = (path: string, current: Entry | undefined, expected: Entry) => {
    if (
      current === undefined ||
      identity(current) !== identity(expected) ||
      current.mode !== expected.mode
    )
      throw unsafe(path);
  };
  const verifyChain = () => {
    for (const { path, entry } of chain) verify(path, stat(path), entry);
  };
  const withDirectory = (
    parentFd: number | undefined,
    path: string,
    entry: Entry,
    body: (fd: number | undefined) => void,
  ) => {
    if (lockWindowsDirectory !== undefined) {
      lockWindowsDirectory(path, () => {
        verify(path, stat(path), entry);
        body(undefined);
      });
      return;
    }
    const fd =
      unix !== undefined && parentFd !== undefined
        ? unix.openDirectory(parentFd, NodePath.basename(path))
        : NodeFS.openSync(
            anchored(parentFd, path),
            NodeFS.constants.O_RDONLY |
              (NodeFS.constants.O_DIRECTORY ?? 0) |
              (NodeFS.constants.O_NOFOLLOW ?? 0),
          );
    try {
      verify(path, NodeFS.fstatSync(fd, { bigint: true }), entry);
      if (
        platform === "linux" &&
        parentFd !== undefined &&
        path !== base &&
        containsPath(base, path)
      ) {
        const mountedOn = mountId(fd);
        if (mountedOn === undefined || mountedOn !== mountId(parentFd)) throw unsafe(path);
      }
      body(fd);
    } finally {
      NodeFS.closeSync(fd);
    }
  };
  const unlink = (parentFd: number | undefined, path: string, entry: Entry) => {
    if (unix !== undefined && parentFd !== undefined)
      unix.remove(parentFd, NodePath.basename(path), isDirectory(entry));
    else if (lockWindowsDirectory !== undefined)
      lockWindowsDirectory(path, () => verify(path, stat(path), entry), true);
    else throw unsafe(path);
  };
  const namesIn = (fd: number | undefined, path: string) =>
    darwin !== undefined && fd !== undefined
      ? Array.from(darwin.names(fd))
      : NodeFS.readdirSync(fd !== undefined && platform === "linux" ? fdPath(fd) : path);
  const remove = (
    parentFd: number | undefined,
    path: string,
    entry: Entry,
    ancestors: () => void,
  ): boolean => {
    if (input.kind === "home" && input.excluded.some((excluded) => containsPath(excluded, path)))
      return false;
    const verifyEntry = () => {
      ancestors();
      verify(path, lstat(parentFd, path), entry);
      if (parentFd !== undefined) verify(path, stat(path), entry);
    };
    verifyEntry();
    if (entry.dev !== parentEntry.dev) throw unsafe(path);
    if (!isDirectory(entry)) {
      unlink(parentFd, path, entry);
      return true;
    }
    let empty = true;
    withDirectory(parentFd, path, entry, (fd) => {
      verifyEntry();
      // A linked checkout missing from the registry must not be swept with Home.
      const marker = lstat(fd, NodePath.join(path, ".git"));
      if (
        marker !== undefined &&
        !isDirectory(marker) &&
        !(kind === "quarantinedWorktree" && path === target && type(marker) === 0o100000n)
      )
        throw unsafe(path);
      const names = namesIn(fd, path);
      for (const name of names) {
        if (name === "." || name === ".." || NodePath.basename(name) !== name) throw unsafe(path);
        verifyEntry();
        const child = NodePath.join(path, name);
        const info = lstat(fd, child);
        if (info === undefined) throw unsafe(child);
        if (!remove(fd, child, info, verifyEntry)) empty = false;
      }
    });
    if (empty) {
      verifyEntry();
      unlink(parentFd, path, entry);
    }
    return empty;
  };
  const quarantineHome = (parentFd: number, baseFd: number, original: Entry | undefined) => {
    if (input.kind !== "home" || unix === undefined) throw unsafe(target);
    if (
      original !== undefined &&
      (!isDirectory(original) || identity(original) !== input.expectedIdentity)
    )
      throw unsafe(target);
    if (input.excluded.some((excluded) => containsPath(excluded, target))) return;
    const protectedChild = (child: string) =>
      input.excluded.some((excluded) => containsPath(child, excluded));
    const quarantine = NodePath.join(base, ".bot-deletion-quarantine");
    const job = NodePath.join(quarantine, childSegment(input.jobId));
    if (original === undefined && stat(quarantine) === undefined) return;
    const baseEntry = NodeFS.fstatSync(baseFd, { bigint: true });
    const ensurePrivate = (fd: number, path: string) => {
      unix.mkdir(fd, NodePath.basename(path));
      const entry = lstat(fd, path);
      if (
        entry === undefined ||
        !isDirectory(entry) ||
        entry.dev !== baseEntry.dev ||
        (entry.mode & 0o077n) !== 0n
      )
        throw unsafe(path);
      const named = stat(path);
      verify(path, named, entry);
      if (named?.uid !== baseEntry.uid) throw unsafe(path);
      return entry;
    };
    const moveVerified = (from: number, src: string, entry: Entry, to: number, dest: string) => {
      verify(src, lstat(from, src), entry);
      verify(src, stat(src), entry);
      unix.move(from, NodePath.basename(src), to, NodePath.basename(dest));
      try {
        verify(dest, lstat(to, dest), entry);
        verify(dest, stat(dest), entry);
      } catch (cause) {
        unix.move(to, NodePath.basename(dest), from, NodePath.basename(src));
        throw cause;
      }
    };
    const quarantineEntry = ensurePrivate(baseFd, quarantine);
    withDirectory(baseFd, quarantine, quarantineEntry, (quarantineFd) => {
      if (quarantineFd === undefined) throw unsafe(quarantine);
      if (original === undefined && lstat(quarantineFd, job) === undefined) return;
      const jobEntry = ensurePrivate(quarantineFd, job);
      const held = NodePath.join(job, "home");
      const parts = NodePath.join(job, "parts");
      const verifyJob = () => {
        verifyChain();
        verify(quarantine, stat(quarantine), quarantineEntry);
        verify(job, stat(job), jobEntry);
      };
      withDirectory(quarantineFd, job, jobEntry, (jobFd) => {
        if (jobFd === undefined) throw unsafe(job);
        verifyJob();
        if (original !== undefined && !protectedChild(target) && lstat(jobFd, parts) === undefined)
          moveVerified(parentFd, target, original, jobFd, held);
        const whole = lstat(jobFd, held);
        if (whole !== undefined) {
          if (
            protectedChild(target) ||
            !isDirectory(whole) ||
            identity(whole) !== input.expectedIdentity
          )
            throw unsafe(held);
          remove(jobFd, held, whole, verifyJob);
        }
        // Keep ancestors of a preserved checkout at their original paths.
        if (protectedChild(target) || lstat(jobFd, parts) !== undefined) {
          const partsEntry = ensurePrivate(jobFd, parts);
          withDirectory(jobFd, parts, partsEntry, (partsFd) => {
            if (partsFd === undefined) throw unsafe(parts);
            const verifyParts = () => {
              verifyJob();
              verify(parts, stat(parts), partsEntry);
            };
            const drainParts = () => {
              for (const name of namesIn(partsFd, parts)) {
                const artifact = NodePath.join(parts, name);
                const entry = lstat(partsFd, artifact);
                if (entry === undefined || protectedChild(NodePath.join(target, name)))
                  throw unsafe(artifact);
                remove(partsFd, artifact, entry, verifyParts);
              }
            };
            drainParts();
            if (original === undefined) return;
            withDirectory(parentFd, target, original, (homeFd) => {
              if (homeFd === undefined) throw unsafe(target);
              for (const name of namesIn(homeFd, target)) {
                const source = NodePath.join(target, name);
                if (protectedChild(source)) continue;
                const entry = lstat(homeFd, source);
                if (entry === undefined || entry.dev !== baseEntry.dev) throw unsafe(source);
                verifyParts();
                verify(target, stat(target), original);
                moveVerified(homeFd, source, entry, partsFd, NodePath.join(parts, name));
              }
            });
            drainParts();
          });
          verifyJob();
          unlink(jobFd, parts, partsEntry);
        }
      });
      verifyJob();
      unlink(quarantineFd, job, jobEntry);
    });
  };
  const visitTarget = (parentFd: number | undefined, baseFd: number | undefined) => {
    verifyChain();
    const original = lstat(parentFd, target);
    if (kind === "home" && unix !== undefined && parentFd !== undefined && baseFd !== undefined)
      return quarantineHome(parentFd, baseFd, original);
    if (original === undefined) return;
    if (
      (kind === "home" || kind === "quarantinedWorktree" || kind === "worktreeRegistration") &&
      (!isDirectory(original) || identity(original) !== input.expectedIdentity)
    )
      throw unsafe(target);
    if (
      kind === "asset" &&
      (identity(parentEntry) !== input.expectedIdentity ||
        (type(original) !== 0o100000n && type(original) !== 0o120000n))
    )
      throw unsafe(target);
    if (kind === "worktreeRegistration" && hasNestedMount(target)) throw unsafe(target);
    remove(parentFd, target, original, verifyChain);
  };
  const lockChain = (index: number, fd?: number, baseFd?: number): void => {
    const segment = chain[index];
    if (segment === undefined) return visitTarget(fd, baseFd);
    withDirectory(fd, segment.path, segment.entry, (childFd) =>
      lockChain(index + 1, childFd, segment.path === base ? childFd : baseFd),
    );
  };
  // Unix uses descriptor-relative deletion; Windows pins the named ancestors against renames.
  lockChain(0);
}
