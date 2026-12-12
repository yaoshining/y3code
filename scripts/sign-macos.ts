import { sign as signApplication, type SignOptions } from "@electron/osx-sign";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { signAndSealMacBackend } from "./macBackendManifest.ts";
import { runMacTool } from "./mac-after-pack.ts";

const run = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices>) =>
  effect.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

export default async function sign(options: SignOptions): Promise<void> {
  const { identity } = options;
  if (!identity || identity === "-") throw new Error("Expected a Developer ID signing identity");
  const contents = `${options.app}/Contents`;
  const runtime = `${contents}/Resources/runtime/node`;
  const sidecar = `${contents}/Resources/node-sidecar`;
  const codesign = (file: string, args: string[] = []) =>
    run(
      runMacTool("/usr/bin/codesign", [
        "--force",
        "--sign",
        identity,
        "--timestamp",
        "--options",
        "runtime",
        ...(options.keychain ? ["--keychain", options.keychain] : []),
        ...args,
        file,
      ]),
    );
  const originalIgnore = options.ignore;
  const sealed = [runtime, sidecar];
  await signAndSealMacBackend({
    contents,
    signInner: async (file, isRuntime) => {
      await codesign(
        file,
        isRuntime
          ? ["--entitlements", `${import.meta.dirname}/entitlements.mac-node.plist`]
          : file.endsWith(".node") || file.endsWith(".dylib")
            ? ["--entitlements", `${import.meta.dirname}/entitlements.mac-native.plist`]
            : [],
      );
    },
    signOuter: () =>
      signApplication({
        ...options,
        ignore: (file) =>
          sealed.some((prefix) => file === prefix || file.startsWith(`${prefix}/`)) ||
          (typeof originalIgnore === "function"
            ? originalIgnore(file)
            : (Array.isArray(originalIgnore)
                ? originalIgnore
                : originalIgnore
                  ? [originalIgnore]
                  : []
              ).some((pattern) => file.match(pattern) !== null)),
        optionsForFile: (file, context) => {
          const inherited = options.optionsForFile?.(file, context) ?? {};
          if (file.endsWith(".node") || file.endsWith(".dylib")) {
            return {
              ...inherited,
              entitlements: `${import.meta.dirname}/entitlements.mac-native.plist`,
              hardenedRuntime: true,
            };
          }
          return inherited;
        },
        batchCodesignCalls: true,
      }),
  });
  await run(runMacTool("/usr/bin/codesign", ["--verify", "--deep", "--strict", options.app]));
}
