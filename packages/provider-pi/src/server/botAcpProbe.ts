import type { BotProviderCapabilities } from "@t3tools/contracts";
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
});
const decodeProbe = Schema.decodeUnknownOption(Schema.fromJsonString(ProbeResponse));

const unavailable = (reason: string): BotProviderCapabilities => ({
  readOnlySandbox: "unavailable",
  mcpIsolation: "unsupported",
  skillsIsolation: "unsupported",
  reasons: [reason],
});
const unsupportedPlatform = unavailable("Codey requires macOS Seatbelt.");
const unknown = (reason: string): BotProviderCapabilities => ({
  readOnlySandbox: "unknown",
  mcpIsolation: "unknown",
  skillsIsolation: "unknown",
  reasons: [reason],
});

export const runBotAcpProbe = Effect.fn("Codey.runBotAcpProbe")(function* (
  executable: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  timeout: Duration.Input = "1500 millis",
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
      const parsed = code === 0 ? decodeProbe(stdout) : undefined;
      if (parsed?._tag !== "Some")
        return unknown("Codey did not return the strict Bot ACP v1 capability contract.");
      const { readOnlySandbox, mcpIsolation, skillsIsolation, reasons } = parsed.value;
      return { readOnlySandbox, mcpIsolation, skillsIsolation, reasons };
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
        exit._tag === "Success" && exit.value.readOnlySandbox !== "unknown"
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
