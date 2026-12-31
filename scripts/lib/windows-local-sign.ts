// The formal OSS release's project certificate is prepared in the disposable
// runner's CurrentUser store. No PFX or password is read by electron-builder.
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const signWithLocalWindows = Effect.fn("signWithLocalWindows")(function* (file: string) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const script = yield* path.fromFileUrl(
    new URL("../../.github/scripts/y3-windows-local-sign.ps1", import.meta.url),
  );
  const process = yield* spawner.spawn(
    ChildProcess.make(
      "pwsh",
      ["-NoProfile", "-NonInteractive", "-File", script, "-Action", "Sign", "-PePath", file],
      {
        stdout: "inherit",
        stderr: "inherit",
      },
    ),
  );
  const code = yield* process.exitCode;
  if (Number(code) !== 0)
    return yield* Effect.die(new Error("Local Y3 Authenticode signing failed."));
});
export default function sign(configuration: { readonly path: string }): Promise<void> {
  return signWithLocalWindows(configuration.path).pipe(
    Effect.scoped,
    Effect.provide(NodeServices.layer),
    Effect.runPromise,
  );
}
