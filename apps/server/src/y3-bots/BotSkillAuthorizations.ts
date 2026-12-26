// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect FileSystem cannot open with O_NOFOLLOW and O_NONBLOCK.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- use those flags on the file descriptor read below.
import * as NodeFSP from "node:fs/promises";
import {
  ProjectId,
  type ProviderInstanceId,
  type ServerProvider,
  Y3BotsError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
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
            enabled && !userInvocationOnly && allowed.includes(name) && path.startsWith("/"),
        )
        .map(({ name, path }) => [name, { name, path }]),
    ).values(),
  ].sort((left, right) => left.name.localeCompare(right.name));
}

const readSkillBytes = async (path: string) => {
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = NodeFS.constants;
  const file = await NodeFSP.open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const stat = await file.stat();
    const maxBytes = 48 * 1024;
    if (!stat.isFile() || stat.size === 0 || stat.size > maxBytes)
      throw new Error("Invalid skill file.");
    const buffer = Buffer.alloc(stat.size + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (bytesRead === 0) break;
      size += bytesRead;
    }
    if (size !== stat.size) throw new Error("Skill file changed while authorizing.");
    return buffer.subarray(0, size);
  } finally {
    await file.close();
  }
};

export const makeSkillAuthorizer = Effect.gen(function* () {
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Effect.service(Digest.Digest).pipe(Effect.provide(Digest.layerWebCrypto));
  return Effect.fn("BotSkillAuthorizations.pin")(function* (
    targets: Iterable<{
      readonly instanceId: ProviderInstanceId;
      readonly cwd: string;
      readonly projectId: ProjectId;
    }>,
    allowed: readonly string[],
  ) {
    if (allowed.length === 0) return [];
    const catalog = yield* providers.getProviders;
    const codeyTargets = new Map<
      string,
      {
        readonly instanceId: ProviderInstanceId;
        readonly cwd: string;
        readonly projectId: ProjectId;
      }
    >();
    for (const target of targets) {
      if (
        catalog.some(
          (provider) => provider.instanceId === target.instanceId && provider.driver === "codey",
        )
      )
        codeyTargets.set(`${target.projectId}\0${target.instanceId}\0${target.cwd}`, target);
    }
    const pins = new Map<string, SkillPin>();
    for (const target of codeyTargets.values()) {
      const refreshed = yield* providers.refreshWorkspaceSnapshot({
        instanceId: target.instanceId,
        cwd: target.cwd,
        fresh: true,
      });
      const provider = [...refreshed, ...catalog].find(
        ({ instanceId }) => instanceId === target.instanceId,
      );
      const skills = selectBotSkills(provider, target.cwd, allowed);
      if (skills.length === 0) continue;
      const invalidSkill = () =>
        new Y3BotsError({
          code: "invalid_input",
          detail:
            "An allowlisted Codey skill could not be pinned. Check that its SKILL.md is readable and at most 48 KiB.",
        });
      const workspace = yield* fs.realPath(target.cwd).pipe(Effect.mapError(invalidSkill));
      for (const { name, path: selectedPath } of skills) {
        const path = yield* fs.realPath(selectedPath).pipe(Effect.mapError(invalidSkill));
        const key = `${target.projectId}\0${workspace}\0${name}\0${path}`;
        if (pins.has(key)) continue;
        const bytes = yield* Effect.tryPromise({
          try: () => readSkillBytes(path),
          catch: invalidSkill,
        });
        const sha256 = yield* digest.digestHex(Digest.sha256, bytes);
        pins.set(key, { projectId: target.projectId, workspace, name, path, sha256 });
      }
    }
    return [...pins.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([, pin]) => pin);
  });
});
