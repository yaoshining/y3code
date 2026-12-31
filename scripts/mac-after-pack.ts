// oxlint-disable-next-line effecttsgo/node-builtin-import -- UUID namespacing uses a synchronous SHA-256 digest without I/O.
import * as NodeCrypto from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { macElectronFuses, signAndSealMacBackend } from "./macBackendManifest.ts";

interface AfterPackContext {
  readonly appOutDir: string;
  readonly electronPlatformName: string;
  readonly arch: number;
  readonly packager: {
    readonly appInfo: { readonly id: string; readonly productFilename: string };
    readonly info: { readonly framework: { readonly version: string } };
    generateFuseConfig?(
      fuses: typeof macElectronFuses & { resetAdHocDarwinSignature: boolean },
    ): Promise<unknown>;
    addElectronFuses?(context: AfterPackContext, fuses: unknown): Promise<void>;
  };
}

type SliceUuid = { readonly arch: string; readonly uuid: string };

export function readMachOUuids(output: string): ReadonlyArray<SliceUuid> {
  const slices = [
    ...output.matchAll(/^UUID: ([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}) \((\w+)\)/gimu),
  ].map(([, uuid, arch]) => ({ uuid: uuid!.toLowerCase(), arch: arch! }));
  if (slices.length === 0 || new Set(slices.map(({ arch }) => arch)).size !== slices.length) {
    throw new Error("Expected exactly one Mach-O UUID per architecture from dwarfdump");
  }
  return slices;
}

function appUuid(appId: string, electronVersion: string, arch: string): string {
  const hash = NodeCrypto.createHash("sha256")
    .update(JSON.stringify(["electron-executable", appId, electronVersion, arch]))
    .digest();
  hash[6] = (hash[6]! & 0x0f) | 0x80;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function namespaceMachOUuids(
  executable: Buffer,
  slices: ReadonlyArray<SliceUuid>,
  appId: string,
  electronVersion: string,
): ReadonlyArray<SliceUuid> {
  return slices.map(({ arch, uuid }) => {
    const expected = appUuid(appId, electronVersion, arch);
    if (expected !== uuid) {
      // LC_UUID + cmdsize for little-endian x86_64 / arm64 images, including slices of a fat binary.
      const command = Buffer.from(`1b00000018000000${uuid.replaceAll("-", "")}`, "hex");
      const offset = executable.indexOf(command);
      if (offset < 0 || executable.indexOf(command, offset + 1) >= 0) {
        throw new Error(`Cannot locate an unambiguous LC_UUID for ${arch}: ${uuid}`);
      }
      Buffer.from(expected.replaceAll("-", ""), "hex").copy(executable, offset + 8);
    }
    return { arch, uuid: expected };
  });
}

class MachOUuidError extends Schema.TaggedError<
  MachOUuidError,
  { readonly brand: unique symbol }
>()("MachOUuidError", { message: Schema.String }) {}

const checkUuid = <A>(run: () => A) =>
  Effect.try({
    try: run,
    catch: (cause) => new MachOUuidError({ message: String(cause) }),
  });

export const namespacePackagedExecutable = Effect.fn("MacAfterPack.namespacePackagedExecutable")(
  function* (context: AfterPackContext) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const { id, productFilename } = context.packager.appInfo;
    const executablePath = path.join(
      context.appOutDir,
      `${productFilename}.app`,
      "Contents",
      "MacOS",
      productFilename,
    );
    const inspect = Effect.gen(function* () {
      const child = yield* spawner.spawn(
        ChildProcess.make("/usr/bin/dwarfdump", ["--uuid", executablePath], { stderr: "inherit" }),
      );
      const [output, exitCode] = yield* Effect.all(
        [Stream.mkString(Stream.decodeText(child.stdout)), child.exitCode],
        { concurrency: 2 },
      );
      if (exitCode !== 0) {
        return yield* new MachOUuidError({ message: `dwarfdump exited with status ${exitCode}` });
      }
      return yield* checkUuid(() => readMachOUuids(output));
    }).pipe(Effect.scoped);
    const original = yield* inspect;
    const executable = Buffer.from(yield* fs.readFile(executablePath));
    // TN3178: a shared Electron UUID can couple otherwise distinct apps' LAN permissions.
    const expected = yield* checkUuid(() =>
      namespaceMachOUuids(executable, original, id, context.packager.info.framework.version),
    );
    if (original.every(({ uuid }, index) => uuid === expected[index]?.uuid)) return;
    yield* fs.writeFile(executablePath, executable);
    const verified = yield* inspect;
    if (
      verified.length !== expected.length ||
      !expected.every(({ arch, uuid }) =>
        verified.some((slice) => slice.arch === arch && slice.uuid === uuid),
      )
    ) {
      return yield* new MachOUuidError({
        message: `dwarfdump did not confirm the namespaced UUIDs for ${executablePath}`,
      });
    }
  },
);

class MacPackagingError extends Schema.TaggedError<
  MacPackagingError,
  { readonly brand: unique symbol }
>()("MacPackagingError", { message: Schema.String }) {}

export const runMacTool = Effect.fn("MacAfterPack.runMacTool")(function* (
  command: string,
  args: string[],
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(ChildProcess.make(command, args, { stderr: "inherit" }));
  if ((yield* child.exitCode) !== 0)
    return yield* new MacPackagingError({
      message: `${command} failed while sealing the macOS app`,
    });
}, Effect.scoped);

const NODE_VERSION = "26.13.1";
const NODE_ARCHIVE_SHA256 = {
  arm64: "aec2514ea1ceb2ba52455e9ec65986f6749a06dd759e5db2a72e6889668c9735",
  x64: "82bb96078a24ca50b9c9a38f2379e6be6d87171fcd400fc14c8934b3bce96e2f",
} as const;

class MacNodePackagingError extends Schema.TaggedError<
  MacNodePackagingError,
  { readonly brand: unique symbol }
>()("MacNodePackagingError", { message: Schema.String }) {}

export const macNodeArchives = (arch: number) => {
  const architectures =
    arch === 4
      ? (["arm64", "x64"] as const)
      : arch === 3
        ? (["arm64"] as const)
        : arch === 1
          ? (["x64"] as const)
          : [];
  return architectures.map((target) => {
    const stem = `node-v${NODE_VERSION}-darwin-${target}`;
    return {
      stem,
      name: `${stem}.tar.gz`,
      sha256: NODE_ARCHIVE_SHA256[target],
      machArch: target === "arm64" ? "arm64" : "x86_64",
    };
  });
};

export const stageMacNode = Effect.fn("MacAfterPack.stageMacNode")(function* (
  context: AfterPackContext,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const archives = macNodeArchives(context.arch);
  if (archives.length === 0) {
    return yield* new MacNodePackagingError({
      message: `Unsupported macOS build architecture: ${context.arch}`,
    });
  }
  const resources = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    "Contents",
    "Resources",
  );
  const runtime = path.join(resources, "runtime");
  const executable = path.join(runtime, "node");
  const archiveDir = yield* Config.String("Y3CODE_MAC_NODE_ARCHIVE_DIR").pipe(
    Config.withDefault(""),
  );
  const work = yield* fs.makeTempDirectoryScoped({ prefix: "y3-macos-node-" });
  const exec = Effect.fn("MacAfterPack.runNodeStagingCommand")(function* (
    command: string,
    args: string[],
  ) {
    const child = yield* spawner.spawn(
      ChildProcess.make(command, args, { stdout: "ignore", stderr: "inherit" }),
    );
    const status = yield* child.exitCode;
    if (status !== 0) {
      return yield* new MacNodePackagingError({
        message: `${command} failed while staging Node (exit ${status})`,
      });
    }
  }, Effect.scoped);
  yield* fs.makeDirectory(runtime, { recursive: true });
  const binaries: string[] = [];
  for (const { stem, name, sha256 } of archives) {
    const archive = path.join(work, name);
    if (archiveDir) {
      yield* fs.copyFile(path.join(archiveDir, name), archive);
    } else {
      yield* exec("/usr/bin/curl", [
        "-fsSL",
        "--retry",
        "2",
        "--retry-all-errors",
        "--connect-timeout",
        "15",
        "--max-time",
        "120",
        `https://nodejs.org/dist/v${NODE_VERSION}/${name}`,
        "-o",
        archive,
      ]);
    }
    const hash = NodeCrypto.createHash("sha256");
    yield* Stream.runForEach(fs.stream(archive), (chunk) =>
      Effect.sync(() => {
        hash.update(chunk);
      }),
    );
    if (hash.digest("hex") !== sha256) {
      return yield* new MacNodePackagingError({ message: `SHA-256 mismatch for ${name}` });
    }
    yield* exec("/usr/bin/tar", [
      "-xzf",
      archive,
      "-C",
      work,
      `${stem}/bin/node`,
      `${stem}/LICENSE`,
    ]);
    binaries.push(path.join(work, stem, "bin/node"));
    yield* fs.copyFile(path.join(work, stem, "LICENSE"), path.join(runtime, "LICENSE"));
  }
  if (binaries.length === 1) {
    yield* fs.copyFile(binaries[0]!, executable);
  } else {
    yield* exec("/usr/bin/lipo", ["-create", ...binaries, "-output", executable]);
  }
  for (const { machArch } of archives) {
    yield* exec("/usr/bin/lipo", [executable, "-verify_arch", machArch]);
  }
  yield* fs.chmod(executable, 0o755);
  // lipo invalidates the slice signatures. Developer ID builds re-sign inside-out afterwards.
  yield* exec("/usr/bin/codesign", [
    "--force",
    "--sign",
    "-",
    "--entitlements",
    path.join(import.meta.dirname, "entitlements.mac-node.plist"),
    executable,
  ]);
}, Effect.scoped);

export default async function afterPack(context: AfterPackContext): Promise<void> {
  if (context.electronPlatformName !== "darwin") return;
  const run = <A, E>(effect: Effect.Effect<A, E, NodeServices.NodeServices>) =>
    effect.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
  const prepared = await run(
    Effect.gen(function* () {
      yield* namespacePackagedExecutable(context);
      yield* stageMacNode(context);
      // electron-builder also invokes afterPack for both inputs to the universal merge.
      if (/-((arm64)|(x64))-temp$/.test(context.appOutDir)) return undefined;
      return yield* Config.Boolean("Y3CODE_MAC_ARTIFACT_SIGNED").pipe(Config.withDefault(false));
    }),
  );
  if (prepared !== false) return;
  const app = `${context.appOutDir}/${context.packager.appInfo.productFilename}.app`;
  const { packager } = context;
  if (!packager.generateFuseConfig || !packager.addElectronFuses)
    throw new Error("Missing macOS fuse tooling");
  // The fuse tool does a deep ad hoc sign; run it before computing any hashes.
  await packager.addElectronFuses(
    context,
    await packager.generateFuseConfig({ ...macElectronFuses, resetAdHocDarwinSignature: true }),
  );
  const adHoc = (file: string, args: string[] = []) =>
    run(runMacTool("/usr/bin/codesign", ["--force", "--sign", "-", ...args, file]));
  await signAndSealMacBackend({
    contents: `${app}/Contents`,
    signInner: (file, runtime) =>
      adHoc(
        file,
        runtime ? ["--entitlements", `${import.meta.dirname}/entitlements.mac-node.plist`] : [],
      ),
    signOuter: () => adHoc(app, ["--preserve-metadata=entitlements,requirements,flags,runtime"]),
  });
  await run(runMacTool("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]));
}
