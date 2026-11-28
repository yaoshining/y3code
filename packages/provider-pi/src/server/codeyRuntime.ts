// Codey's first Y3 integration uses a fixed, read-only RPC tool set.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import {
  parseCliVersionResult,
  spawnAndCollect,
} from "@t3tools/provider-core/server/snapshotProbe";
import { resolveSpawnCommand } from "@t3tools/shared/shell";

class CodeyHomeError extends Schema.TaggedError<
  CodeyHomeError,
  { readonly brand: unique symbol }
>()("CodeyHomeError", {
  message: Schema.String,
}) {}

export const CODEY_RPC_ARGS = [
  "--no-mcp",
  "--no-extensions",
  "--no-approve",
  "--no-context-files",
  "--no-skills",
  "--no-prompt-templates",
  "--tools",
  "read,grep,find,ls",
];

export const codeyRpcHome = Effect.fn("CodeyRuntime.rpcHome")(function* (env: NodeJS.ProcessEnv) {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const configuredHome = env.HOME ?? env.USERPROFILE;
  if (!configuredHome || !path.isAbsolute(configuredHome)) {
    return yield* new CodeyHomeError({
      message: "Codey needs an absolute home directory on the Y3 Code server.",
    });
  }
  const home = yield* fs.realPath(configuredHome);
  const codeyDir = path.join(home, ".codey");
  const agentDir = path.join(codeyDir, "agent");
  const sessionDir = path.join(agentDir, "y3-sessions");
  // Keep explicit Pi overrides and symlinked Pi stores out of Codey.
  for (const dir of [codeyDir, agentDir, sessionDir]) {
    yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
    if ((yield* fs.realPath(dir)) !== dir) {
      return yield* new CodeyHomeError({
        message: "Codey needs real directories under ~/.codey/agent.",
      });
    }
  }
  const environment = Object.fromEntries(
    Object.entries(env).filter(
      ([key]) => !/^(PI_|CODEY_|NODE_OPTIONS$|NODE_PATH$|BASH_ENV$|ENV$)/.test(key),
    ),
  );
  return {
    sessionDir,
    environment: {
      ...environment,
      HOME: home,
      CODEY_CODING_AGENT_DIR: agentDir,
      CODEY_CODING_AGENT_SESSION_DIR: sessionDir,
      PI_SKIP_VERSION_CHECK: "1",
    },
  };
});

export const codeyVersions = Effect.fn("CodeyRuntime.versions")(function* (
  command: string,
  env: NodeJS.ProcessEnv,
) {
  const read = Effect.fnUntraced(function* (flag: string) {
    const resolved = yield* resolveSpawnCommand(command, [flag], { env });
    const result = yield* spawnAndCollect(
      command,
      ChildProcess.make(resolved.command, resolved.args, {
        env,
        shell: resolved.shell,
        extendEnv: false,
      }),
    );
    return result.code === 0 ? parseCliVersionResult(result) : null;
  });
  const brandedVersion = yield* read("--codey-version");
  if (!brandedVersion) return null;
  const version = yield* read("--version");
  if (version !== brandedVersion) return null;
  const rpcVersion = yield* read("--pi-version");
  return rpcVersion ? { version, rpcVersion } : null;
}, Effect.scoped);
