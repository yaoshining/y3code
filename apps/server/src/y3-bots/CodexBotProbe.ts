import type { BotProviderCapabilities } from "@t3tools/contracts/botProviderCapabilities";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const canary = `use Fcntl qw(O_WRONLY); use Errno qw(EPERM EACCES);
open my $file, '<', $ARGV[0] or exit 2;
local $/; exit 3 unless <$file> eq 'y3-codex-sandbox';
exit 43 if sysopen(my $write, $ARGV[0], O_WRONLY);
exit (($! == EPERM || $! == EACCES) ? 42 : 5);`;

const probeSandbox = Effect.fn("CodexBotProbe.probeSandbox")(
  function* (command: string, env: NodeJS.ProcessEnv) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "y3-codex-sandbox-" });
    const cwd = yield* fs.realPath(directory);
    const file = path.join(cwd, "canary");
    yield* fs.writeFileString(file, "y3-codex-sandbox", { mode: 0o600, flag: "wx" });
    const options = {
      cwd,
      env: { ...env, CODEX_HOME: cwd },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    } as const;
    const scriptArgs = ["-e", canary, file];
    const control = yield* spawner.exitCode(
      ChildProcess.make("/usr/bin/perl", scriptArgs, options),
    );
    if (control !== 43) return false;
    const exit = yield* spawner.exitCode(
      ChildProcess.make(
        command,
        ["sandbox", "-P", ":read-only", "-C", cwd, "--", "/usr/bin/perl", ...scriptArgs],
        options,
      ),
    );
    return exit === 42;
  },
  Effect.scoped,
  Effect.timeout("8 seconds"),
  Effect.orElseSucceed(() => false),
);

export function makeCodexBotProbe(
  binaryPath: string | Effect.Effect<string | null>,
  env: NodeJS.ProcessEnv,
) {
  let cached: { key: string; run: Effect.Effect<boolean> } | undefined;
  const probe = Effect.fn("CodexBotProbe.capabilities")(function* () {
    const platform = yield* HostProcess.Platform;
    if (platform !== "darwin") return false;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const command = yield* typeof binaryPath === "string"
      ? resolveCommandPath(binaryPath.trim() || "codex", { env })
      : binaryPath;
    if (command === null) return false;
    const real = yield* fs.realPath(command);
    const info = yield* fs.stat(real);
    const modified = Option.getOrUndefined(info.mtime)?.getTime();
    if (info.type !== "File" || modified === undefined) return false;
    const key = `${platform}\0${real}\0${modified}\0${info.size}`;
    if (cached?.key !== key) {
      const run = yield* probeSandbox(command, env).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.cachedWithTTL("30 seconds"),
      );
      cached = { key, run };
    }
    return yield* cached.run;
  });
  return probe().pipe(
    Effect.orElseSucceed(() => false),
    Effect.map((supported): BotProviderCapabilities => ({
      readOnlySandbox: supported ? "supported" : "unavailable",
      mcpIsolation: "unsupported",
      skillsIsolation: "unsupported",
      reasons: [
        supported ? "codex_inherited_mcp_and_skills_unsupported" : "codex_sandbox_unavailable",
      ],
    })),
  );
}
