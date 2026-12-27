// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect FileSystem cannot open with O_NOFOLLOW and O_NONBLOCK.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- use those flags on the file descriptor read below.
import * as NodeFSP from "node:fs/promises";
import {
  ProjectId,
  type BotSkillCompatibility,
  BotSkillCompatibilityReason,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as Schema from "effect/Schema";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";

const SkillPin = Schema.Struct({
  workspace: Schema.String,
  projectId: Schema.optionalKey(ProjectId),
  name: Schema.String,
  path: Schema.String,
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export type SkillPin = typeof SkillPin.Type;
export const SkillPinsJson = Schema.fromJsonString(Schema.Array(SkillPin));

export function selectBotSkills(
  provider: ServerProvider | undefined,
  cwd: string | null,
  allowed: readonly string[],
) {
  return findBotSkills(provider, cwd, allowed, true);
}

function findBotSkills(
  provider: ServerProvider | undefined,
  cwd: string | null,
  allowed: readonly string[],
  requireAbsolute = false,
) {
  const workspace = provider?.workspaceSnapshots?.find(
    (snapshot) => snapshot.cwd === cwd && snapshot.fallbackCwd === undefined,
  );
  const isProjectSkill = (scope: string | undefined) =>
    scope !== undefined && ["project", "repo", "workspace", "local"].includes(scope.toLowerCase());
  const foreignPaths = new Set(
    (provider?.workspaceSnapshots ?? [])
      .filter((snapshot) => snapshot !== workspace)
      .flatMap(({ skills }) =>
        skills.filter(({ scope }) => isProjectSkill(scope)).map(({ path }) => path),
      ),
  );
  const global = (provider?.skills ?? []).filter(
    ({ scope, path }) => !isProjectSkill(scope) && !foreignPaths.has(path),
  );
  return [
    ...new Map(
      [...global, ...(workspace?.skills ?? [])]
        .filter(
          ({ name, enabled, path, userInvocationOnly }) =>
            enabled &&
            !userInvocationOnly &&
            allowed.includes(name) &&
            (!requireAbsolute || path.startsWith("/")),
        )
        .map(({ name, path }) => [name, { name, path }]),
    ).values(),
  ].sort((left, right) => left.name.localeCompare(right.name));
}

const maxBytes = 128 * 1024;

class InvalidSkill extends Schema.TaggedError<InvalidSkill>()("InvalidSkill", {
  reason: BotSkillCompatibilityReason,
  sizeBytes: Schema.optionalKey(Schema.Number),
}) {}

const invalidSkill = (reason: BotSkillCompatibilityReason, sizeBytes?: number) =>
  new InvalidSkill({ reason, ...(sizeBytes === undefined ? {} : { sizeBytes }) });

const isInvalidSkill = Schema.is(InvalidSkill);
const classifyFileError = (cause: unknown) => {
  if (isInvalidSkill(cause)) return cause;
  const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : null;
  return invalidSkill(
    code === "ENOENT" || code === "ENOTDIR"
      ? "not_found"
      : code === "ELOOP"
        ? "invalid_file"
        : "unreadable",
  );
};

const sameFile = (left: NodeFS.Stats, right: NodeFS.Stats) =>
  right.isFile() &&
  left.dev === right.dev &&
  left.ino === right.ino &&
  left.size === right.size &&
  left.mtimeMs === right.mtimeMs &&
  left.ctimeMs === right.ctimeMs;

const readSkill = async (selectedPath: string) => {
  if (!selectedPath.startsWith("/")) throw invalidSkill("invalid_file");
  const before = await NodeFSP.lstat(selectedPath);
  if (!before.isFile()) throw invalidSkill("invalid_file");
  if ((before.mode & 0o444) === 0) throw invalidSkill("unreadable");
  const path = await NodeFSP.realpath(selectedPath);
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = NodeFS.constants;
  const file = await NodeFSP.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!sameFile(before, stat) || stat.size === 0) throw invalidSkill("invalid_file");
    if (stat.size > maxBytes) throw invalidSkill("too_large", stat.size);
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    if (
      size !== stat.size ||
      (await NodeFSP.realpath(selectedPath)) !== path ||
      !sameFile(stat, await NodeFSP.lstat(selectedPath)) ||
      !sameFile(stat, await NodeFSP.lstat(path))
    )
      throw invalidSkill("invalid_file");
    return { path, bytes: buffer.subarray(0, size) };
  } finally {
    await file.close();
  }
};

export interface SkillAuthorizationTarget {
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
  readonly projectId: ProjectId;
}

export interface SkillInspectionOptions {
  readonly existingPins?: readonly SkillPin[];
  readonly readOnly?: boolean;
}

const unsupported = (name: string, error: InvalidSkill): BotSkillCompatibility => ({
  name,
  maxBytes,
  status: "unsupported",
  reason: error.reason,
  ...(error.sizeBytes === undefined ? {} : { sizeBytes: error.sizeBytes }),
});

export const makeSkillAuthorizer = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const digest = yield* Effect.service(Digest.Digest).pipe(Effect.provide(Digest.layerWebCrypto));
  return Effect.fn("BotSkillAuthorizations.inspect")(function* (
    instanceId: ProviderInstanceId | undefined,
    targets: readonly SkillAuthorizationTarget[],
    allowed: readonly string[],
    { existingPins = [], readOnly }: SkillInspectionOptions = {},
  ) {
    const results = new Map<string, BotSkillCompatibility>();
    const pins = new Map<string, SkillPin>();
    const catalog = yield* providers.getProviders;
    const providerFor = (id: ProviderInstanceId | undefined) =>
      catalog.find((provider) => provider.instanceId === id && provider.driver === "codey");
    const codeyTargets = new Map(
      targets
        .filter((target) => providerFor(target.instanceId))
        .map(
          (target) => [`${target.projectId}\0${target.instanceId}\0${target.cwd}`, target] as const,
        ),
    );
    const defaultProvider = providerFor(instanceId);
    const comparePins = (workspace: string, name: string) =>
      existingPins.filter((pin) => pin.workspace === workspace && pin.name === name);
    const record = (entry: BotSkillCompatibility) => {
      if (results.get(entry.name)?.status !== "unsupported") results.set(entry.name, entry);
    };
    const inspect = Effect.fnUntraced(function* (
      provider: ServerProvider | undefined,
      target?: SkillAuthorizationTarget,
    ) {
      const skills = findBotSkills(provider, target?.cwd ?? null, allowed);
      if (skills.length === 0 && existingPins.length === 0) return;
      const workspace =
        target === undefined
          ? undefined
          : yield* Effect.tryPromise({
              try: () => NodeFSP.realpath(target.cwd),
              catch: classifyFileError,
            }).pipe(Effect.result);
      if (workspace?._tag === "Failure") {
        for (const { name } of skills) record(unsupported(name, workspace.failure));
        return;
      }
      const canonicalWorkspace = workspace?.success;
      if (canonicalWorkspace !== undefined) {
        for (const name of allowed) {
          if (
            comparePins(canonicalWorkspace, name).length > 0 &&
            !skills.some((skill) => skill.name === name)
          )
            record(unsupported(name, invalidSkill("not_found")));
        }
      }
      for (const { name, path: selectedPath } of skills) {
        const file = yield* Effect.tryPromise({
          try: () => readSkill(selectedPath),
          catch: classifyFileError,
        }).pipe(Effect.result);
        if (file._tag === "Failure") {
          record(unsupported(name, file.failure));
          continue;
        }
        const { path, bytes } = file.success;
        if (target !== undefined && canonicalWorkspace !== undefined) {
          const sha256 = yield* digest.digestHex(Digest.sha256, bytes);
          const authorized = comparePins(canonicalWorkspace, name);
          if (
            (authorized.length > 0 &&
              !authorized.some((pin) => pin.path === path && pin.sha256 === sha256)) ||
            existingPins.some((pin) => pin.path === path && pin.sha256 !== sha256)
          ) {
            record(unsupported(name, invalidSkill("changed_since_pin", bytes.length)));
            continue;
          }
          const projectId = target.projectId;
          const key = `${projectId}\0${canonicalWorkspace}\0${name}\0${path}`;
          pins.set(key, { projectId, workspace: canonicalWorkspace, name, path, sha256 });
        }
        record({ name, sizeBytes: bytes.length, maxBytes, status: "supported" });
      }
    });
    if (allowed.length > 0) {
      for (const target of codeyTargets.values()) {
        const refreshed = yield* providers.refreshWorkspaceSnapshot({
          instanceId: target.instanceId,
          cwd: target.cwd,
          ...(readOnly ? { publish: false } : { fresh: true }),
        });
        const provider = [...refreshed, ...catalog].find(
          ({ instanceId }) => instanceId === target.instanceId,
        );
        yield* inspect(provider, target);
      }
      if (codeyTargets.size === 0 && defaultProvider !== undefined) yield* inspect(defaultProvider);
    }
    const skills =
      codeyTargets.size === 0 && defaultProvider === undefined
        ? []
        : [...new Set(allowed)].map(
            (name) => results.get(name) ?? unsupported(name, invalidSkill("not_found")),
          );
    return {
      pins: [...pins.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, pin]) => pin),
      report: { skills, maxBytes },
    };
  });
});
