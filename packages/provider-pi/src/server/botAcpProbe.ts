import {
  BotStrictPermissionsCapability,
  BotStrictHostCapability,
  supportsCodeyBotHostAccess,
  BotStrictWritableCapability,
  CODEY_STRICT_BOT_UPGRADE_REQUIRED,
  CODEY_STRICT_WRITABLE_INVALID,
  CODEY_STRICT_PERMISSIONS_INVALID,
  type BotProviderCapabilities,
} from "@t3tools/contracts/botProviderCapabilities";
import { spawnAndCollect } from "@t3tools/provider-core/server/snapshotProbe";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Cache from "effect/Cache";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const ProbeResponse = Schema.Struct({
  protocolVersion: Schema.Literal(1),
  platform: Schema.Literal("darwin"),
  readOnlySandbox: Schema.Literals(["supported", "unavailable"]),
  mcpIsolation: Schema.Literals(["gateway_only", "unsupported"]),
  skillsIsolation: Schema.Literals(["allowlist_only", "unsupported"]),
  reasons: Schema.Array(Schema.String),
  strictWritable: Schema.optionalKey(Schema.Unknown),
  strictPermissions: Schema.optionalKey(Schema.Unknown),
  strictHostAccess: Schema.optionalKey(Schema.Unknown),
});
const decodeWritable = Schema.decodeUnknownOption(BotStrictWritableCapability);
const decodeHost = Schema.decodeUnknownOption(BotStrictHostCapability);
const decodePermissions = Schema.decodeUnknownOption(BotStrictPermissionsCapability);
const decodeProbe = Schema.decodeUnknownOption(Schema.fromJsonString(ProbeResponse));
const decodeProbeVersion = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ protocolVersion: Schema.Literal(1) })),
);

const unavailable = (reason: string): BotProviderCapabilities => ({
  readOnlySandbox: "unavailable",
  mcpIsolation: "unsupported",
  skillsIsolation: "unsupported",
  hostAccess: "unsupported",
  reasons: [reason],
});
const unsupportedPlatform = unavailable("sandbox_unsupported_platform");
const upgradeRequired = {
  ...unavailable(CODEY_STRICT_BOT_UPGRADE_REQUIRED),
  readOnlySandbox: "unknown",
} satisfies BotProviderCapabilities;
const unknown = (reason: string): BotProviderCapabilities => ({
  readOnlySandbox: "unknown",
  mcpIsolation: "unknown",
  skillsIsolation: "unknown",
  hostAccess: "unsupported",
  reasons: [reason],
});

export const runBotAcpProbe = Effect.fn("Codey.runBotAcpProbe")(function* (
  executable: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  timeout: Duration.Input = "3000 millis",
) {
  if (platform !== "darwin") return unsupportedPlatform;
  const result = yield* spawnAndCollect(
    executable,
    ChildProcess.make(executable, ["acp", "--probe-bot-capabilities"], {
      env,
      extendEnv: false,
      forceKillAfter: "100 millis",
    }),
    { maxStdoutBytes: 32_768 },
  ).pipe(
    Effect.map(({ code, stdout }): BotProviderCapabilities => {
      const parsed = decodeProbe(stdout);
      if (Option.isNone(parsed)) {
        return Option.isNone(decodeProbeVersion(stdout))
          ? upgradeRequired
          : unknown("Codey did not return the full strict Bot ACP v1 capability contract.");
      }
      const { readOnlySandbox, mcpIsolation, skillsIsolation, reasons } = parsed.value;
      if (code !== 0 && readOnlySandbox !== "unavailable")
        return unknown("Codey capability probe failed.");
      const host = decodeHost(parsed.value.strictHostAccess);
      const strictHostAccess =
        Option.isSome(host) && (code === 0 || host.value.status === "unsupported")
          ? host.value
          : undefined;
      const writable = decodeWritable(parsed.value.strictWritable);
      const writableInvalid =
        Object.hasOwn(parsed.value, "strictWritable") && Option.isNone(writable);
      const permissions = decodePermissions(parsed.value.strictPermissions);
      const permissionsInvalid =
        Object.hasOwn(parsed.value, "strictPermissions") && Option.isNone(permissions);
      const probeReasons =
        readOnlySandbox === "unavailable" && reasons.length === 0
          ? ["sandbox_preflight_failed"]
          : reasons;
      return {
        readOnlySandbox,
        mcpIsolation,
        skillsIsolation,
        hostAccess:
          strictHostAccess !== undefined && supportsCodeyBotHostAccess({ strictHostAccess })
            ? "supported"
            : "unsupported",
        ...(strictHostAccess === undefined ? {} : { strictHostAccess }),
        reasons: [
          ...probeReasons,
          ...(writableInvalid ? [CODEY_STRICT_WRITABLE_INVALID] : []),
          ...(permissionsInvalid ? [CODEY_STRICT_PERMISSIONS_INVALID] : []),
        ],
        ...(Option.isSome(permissions) && (code === 0 || permissions.value.status === "unavailable")
          ? { strictPermissions: permissions.value }
          : {}),
        ...(Option.isSome(writable) && (code === 0 || writable.value.status === "unavailable")
          ? { strictWritable: writable.value }
          : {}),
      };
    }),
    Effect.orElseSucceed(() => unknown("Codey capability probe failed.")),
    Effect.timeoutOrElse({
      duration: timeout,
      orElse: () => Effect.succeed(unknown("Codey capability probe timed out.")),
    }),
  );
  return result;
});

export const makeBotAcpProbe = Effect.fn("Codey.makeBotAcpProbe")(function* (
  command: string,
  env: NodeJS.ProcessEnv,
) {
  const resolveExecutable = yield* SpawnExecutableResolution;
  const platform = yield* HostProcess.Platform;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const cache = yield* Cache.makeWith(
    (key: string) =>
      runBotAcpProbe(key.split("\0", 1)[0]!, platform, env).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      ),
    {
      capacity: 1,
      timeToLive: (exit) =>
        exit._tag === "Success" &&
        exit.value.readOnlySandbox !== "unknown" &&
        exit.value.strictWritable?.status !== "unavailable" &&
        exit.value.strictPermissions?.status !== "unavailable" &&
        exit.value.strictHostAccess?.status !== "unsupported" &&
        !exit.value.reasons?.includes(CODEY_STRICT_PERMISSIONS_INVALID)
          ? Duration.infinity
          : "30 seconds",
    },
  );
  const resolve = Effect.gen(function* () {
    const resolved = yield* Effect.tryPromise({
      try: () => Promise.resolve(resolveExecutable(command, platform, env)),
      catch: () => "executable_resolution_failed" as const,
    });
    if (resolved == null) return undefined;
    const executable = yield* fs.realPath(resolved);
    const info = yield* fs.stat(executable);
    return {
      executable,
      key: [
        executable,
        platform,
        info.dev,
        Option.getOrUndefined(info.ino),
        Option.getOrUndefined(info.mtime)?.getTime(),
        info.size,
      ].join("\0"),
    };
  });
  const inspect = Effect.fn("Codey.inspectBotAcp")(function* () {
    if (platform !== "darwin") return undefined;
    const binary = yield* resolve.pipe(Effect.orElseSucceed(() => undefined));
    if (binary === undefined) return undefined;
    return { executable: binary.executable, capabilities: yield* Cache.get(cache, binary.key) };
  });
  return {
    inspect,
    capabilities: inspect().pipe(
      Effect.map(
        (result) =>
          result?.capabilities ??
          (platform === "darwin"
            ? unavailable("Codey executable not found.")
            : unsupportedPlatform),
      ),
    ),
  };
});
