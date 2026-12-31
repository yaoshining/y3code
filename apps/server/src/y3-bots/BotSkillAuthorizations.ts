// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect FileSystem cannot open with O_NOFOLLOW and O_NONBLOCK.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- use those flags on the file descriptor read below.
import * as NodeFSP from "node:fs/promises";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { type BotSkillCompatibility, BotSkillCompatibilityReason } from "@t3tools/contracts/y3Bots";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { fromYaml } from "@t3tools/shared/schemaYaml";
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
const maxHeaderBytes = 8 * 1024;
const utf8 = new TextDecoder("utf-8", { fatal: true });
const decodeFrontmatter = Schema.decodeUnknownSync(
  fromYaml(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
      "user-invocable": Schema.optionalKey(Schema.Unknown),
    }),
  ),
);

function validateSkillContents(name: string, bytes: Buffer) {
  let body = utf8.decode(bytes);
  if (/^---(?:\r?\n|$)/.test(body)) {
    const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body);
    if (
      header === null ||
      Buffer.byteLength(header[0]) + (bytes.toString("hex", 0, 3) === "efbbbf" ? 3 : 0) >
        maxHeaderBytes
    )
      throw invalidSkill("invalid_file", bytes.length);
    const frontmatter = decodeFrontmatter(header[1]);
    if (
      frontmatter.name !== name ||
      !frontmatter.description.replace(/[\p{Cc}\p{Cf}\s]+/gu, "").length ||
      frontmatter["user-invocable"] === false
    )
      throw invalidSkill("invalid_file", bytes.length);
    body = body.slice(header[0].length);
  }
  if (!body.trim() || body.includes("\0") || /!\s*`/.test(body))
    throw invalidSkill("invalid_file", bytes.length);
}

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

function checkSkillSize(stat: NodeFS.Stats) {
  if (stat.isFile() && stat.size > maxBytes) throw invalidSkill("too_large", stat.size);
  return stat;
}

const readSkill = async (selectedPath: string) => {
  if (!selectedPath.startsWith("/")) throw invalidSkill("invalid_file");
  const before = checkSkillSize(await NodeFSP.lstat(selectedPath));
  if (!before.isFile()) throw invalidSkill("invalid_file");
  if ((before.mode & 0o444) === 0) throw invalidSkill("unreadable");
  const path = await NodeFSP.realpath(selectedPath);
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = NodeFS.constants;
  const file = await NodeFSP.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = checkSkillSize(await file.stat());
    if (!sameFile(before, stat) || stat.size === 0) throw invalidSkill("invalid_file");
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    const after = checkSkillSize(await file.stat());
    const resolved = await NodeFSP.realpath(selectedPath);
    const selected = checkSkillSize(await NodeFSP.lstat(selectedPath));
    const canonical = path === selectedPath ? selected : checkSkillSize(await NodeFSP.lstat(path));
    if (
      size !== stat.size ||
      !sameFile(stat, after) ||
      resolved !== path ||
      !sameFile(stat, selected) ||
      !sameFile(stat, canonical)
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

export const botSkillReauthorizationMessage = (name: string, issue?: BotSkillCompatibility) => {
  const detail =
    issue?.reason === "too_large"
      ? ` (${issue.sizeBytes} bytes; limit ${issue.maxBytes} bytes)`
      : "";
  return `Bot skill "${name}" no longer matches its authorization${detail}. Reauthorize the skill before starting the Bot.`;
};

export const verifyBotSkillPin = Effect.fn("BotSkillAuthorizations.verifyPin")(function* (
  pin: SkillPin,
  selectedPath: string,
) {
  const { path, bytes } = yield* Effect.tryPromise({
    try: () => readSkill(selectedPath),
    catch: (cause) => unsupported(pin.name, classifyFileError(cause)),
  });
  const digest = yield* Effect.service(Digest.Digest);
  if (path !== pin.path || (yield* digest.digestHex(Digest.sha256, bytes)) !== pin.sha256)
    return yield* Effect.fail(
      unsupported(pin.name, invalidSkill("changed_since_pin", bytes.length)),
    );
}, Effect.provide(Digest.layerWebCrypto));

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
      const previous = results.get(entry.name);
      if (
        previous?.status !== "unsupported" ||
        (entry.reason === "too_large" && previous.reason !== "too_large")
      )
        results.set(entry.name, entry);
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
          if (skills.some((skill) => skill.name === name)) continue;
          for (const pin of comparePins(canonicalWorkspace, name)) {
            const issue = yield* verifyBotSkillPin(pin, pin.path).pipe(Effect.result);
            record(
              issue._tag === "Failure"
                ? issue.failure
                : unsupported(name, invalidSkill("not_found")),
            );
          }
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
        const sha256 =
          target === undefined || canonicalWorkspace === undefined
            ? undefined
            : yield* digest.digestHex(Digest.sha256, bytes);
        if (sha256 !== undefined && canonicalWorkspace !== undefined) {
          const authorized = comparePins(canonicalWorkspace, name);
          if (
            (authorized.length > 0 &&
              !authorized.some((pin) => pin.path === path && pin.sha256 === sha256)) ||
            existingPins.some((pin) => pin.path === path && pin.sha256 !== sha256)
          ) {
            record(unsupported(name, invalidSkill("changed_since_pin", bytes.length)));
            continue;
          }
        }
        const validation = yield* Effect.try({
          try: () => validateSkillContents(name, bytes),
          catch: () => invalidSkill("invalid_file", bytes.length),
        }).pipe(Effect.result);
        if (validation._tag === "Failure") {
          record(unsupported(name, validation.failure));
          continue;
        }
        if (target !== undefined && canonicalWorkspace !== undefined && sha256 !== undefined) {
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
