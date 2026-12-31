// oxlint-disable-next-line effecttsgo/node-builtin-import -- Effect's digest API requires holding the whole archive in memory.
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const releaseApi = "https://api.github.com/repos/yaoshining/codey/releases";
const downloadBase = "https://github.com/yaoshining/codey/releases/download";
const stableVersion = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const launcher = "codey/bin/codey";
const installReceipt = ".y3-codey-archive-sha256";
const maxArchiveBytes = 512 * 1024 * 1024;

export const codeyReleaseHost = Effect.gen(function* () {
  return `${yield* HostProcess.Platform}-${yield* HostProcess.Architecture}`;
});
const releaseHosts: ReadonlySet<string> = new Set([
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "win32-x64",
]);

class CodeyReleaseError extends Schema.TaggedError<CodeyReleaseError>()("CodeyReleaseError", {
  message: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

const releaseMetadata = Schema.Struct({
  tag_name: Schema.String,
  draft: Schema.Boolean,
  prerelease: Schema.Boolean,
  assets: Schema.Array(Schema.Struct({ name: Schema.String })),
});

const resolveRelease = Effect.fn("CodeyRelease.resolve")(function* (
  hostOverride?: string,
  pinnedVersion?: string,
) {
  const host = hostOverride ?? (yield* codeyReleaseHost);
  if (!releaseHosts.has(host)) {
    return yield* new CodeyReleaseError({ message: `No official Codey release for ${host}.` });
  }
  if (pinnedVersion !== undefined && !stableVersion.test(pinnedVersion)) {
    return yield* new CodeyReleaseError({ message: "Expected a stable Codey version (X.Y.Z)." });
  }
  const tag = pinnedVersion === undefined ? undefined : `codey-v${pinnedVersion}`;
  const endpoint = tag === undefined ? "latest" : `tags/${tag}`;
  const client = HttpClient.withScope(yield* HttpClient.HttpClient);
  const metadata = yield* client
    .execute(
      HttpClientRequest.get(`${releaseApi}/${endpoint}`).pipe(
        HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
      ),
    )
    .pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(releaseMetadata)),
      Effect.scoped,
      Effect.timeout("2 seconds"),
      Effect.mapError(
        (cause) =>
          new CodeyReleaseError({
            message: `Could not resolve ${tag === undefined ? "the latest Codey release" : `Codey release ${tag}`} from GitHub.`,
            cause,
          }),
      ),
    );
  const version = metadata.tag_name.slice("codey-v".length);
  if (
    metadata.draft ||
    metadata.prerelease ||
    !metadata.tag_name.startsWith("codey-v") ||
    !stableVersion.test(version) ||
    (tag !== undefined && metadata.tag_name !== tag)
  ) {
    return yield* new CodeyReleaseError({
      message:
        tag === undefined
          ? "GitHub did not return a stable Codey release."
          : `GitHub did not return the requested stable Codey release ${tag}.`,
    });
  }
  const archiveName = `codey-${version}-${host}.tar.gz`;
  if (!metadata.assets.some(({ name }) => name === archiveName)) {
    return yield* new CodeyReleaseError({
      message: `${metadata.tag_name} does not publish ${archiveName}.`,
    });
  }
  return { version, tag: metadata.tag_name, archiveName, assets: metadata.assets };
});

export const lookupLatestCodeyRelease = (host?: string) =>
  resolveRelease(host).pipe(
    Effect.map(({ version }) => version),
    Effect.orElseSucceed(() => null),
  );

export const resolveCodeyRelease = (version: string, host?: string) =>
  resolveRelease(host, version);

export const parseCodeySha256Sums = Effect.fn("CodeyRelease.parseSha256Sums")(function* (
  manifest: string,
) {
  const entries = new Map<string, string>();
  for (const line of manifest.replace(/\r?\n$/, "").split(/\r?\n/)) {
    const match = /^([a-f0-9]{64})  ([A-Za-z0-9][A-Za-z0-9._-]*)$/.exec(line);
    const digest = match?.[1];
    const name = match?.[2];
    if (digest === undefined || name === undefined || entries.has(name)) {
      return yield* new CodeyReleaseError({ message: "Invalid or duplicate SHA256SUMS entry." });
    }
    entries.set(name, digest);
  }
  return entries;
});

export const verifyCodeyArchiveSha256 = Effect.fn("CodeyRelease.verifyArchiveSha256")(function* <E>(
  entries: ReadonlyMap<string, string>,
  archiveName: string,
  archive: Stream.Stream<Uint8Array, E>,
) {
  const expected = entries.get(archiveName);
  if (expected === undefined) {
    return yield* new CodeyReleaseError({ message: `SHA256SUMS does not contain ${archiveName}.` });
  }
  const hash = NodeCrypto.createHash("sha256");
  yield* Stream.runForEach(archive, (chunk) =>
    Effect.sync(() => {
      hash.update(chunk);
    }),
  ).pipe(
    Effect.mapError(
      (cause) => new CodeyReleaseError({ message: `Could not read ${archiveName}.`, cause }),
    ),
  );
  if (hash.digest("hex") !== expected) {
    return yield* new CodeyReleaseError({ message: `SHA-256 mismatch for ${archiveName}.` });
  }
  return expected;
});

const bundleMetadata = Schema.fromJsonString(
  Schema.Struct({
    format: Schema.Literal("codey-release-v1"),
    version: Schema.String,
    platform: Schema.String,
  }),
);

const downloadArchive = Effect.fn("CodeyRelease.downloadArchive")(function* (
  url: string,
  destination: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const client = HttpClient.withScope(yield* HttpClient.HttpClient);
  let bytes = 0;
  yield* HttpClientResponse.stream(
    client.get(url).pipe(Effect.flatMap(HttpClientResponse.filterStatusOk)),
  ).pipe(
    Stream.mapEffect((chunk) => {
      bytes += chunk.byteLength;
      return bytes > maxArchiveBytes
        ? Effect.fail(
            new CodeyReleaseError({ message: "Codey release archive exceeds the download limit." }),
          )
        : Effect.succeed(chunk);
    }),
    Stream.run(fs.sink(destination)),
    Effect.scoped,
    Effect.timeout("5 minutes"),
  );
});

const isMissing = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

const activateRelease = Effect.fn("CodeyRelease.activate")(function* (input: {
  readonly installDir: string;
  readonly binDir: string;
  readonly payload: string;
  readonly version: string;
  readonly digest: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entryInfo = (name: string) =>
    fs.lstat(name).pipe(Effect.catchIf(isMissing, () => Effect.succeed(null)));
  const createdDirs: string[] = [];
  const ensureDirectory = Effect.fn("CodeyRelease.ensureInstallDirectory")(function* (
    directory: string,
  ): Effect.fn.Return<void, PlatformError.PlatformError> {
    if (yield* fs.exists(directory)) return;
    yield* ensureDirectory(path.dirname(directory));
    yield* fs.makeDirectory(directory);
    createdDirs.push(directory);
  }, Effect.uninterruptible);
  yield* Effect.gen(function* () {
    yield* ensureDirectory(path.normalize(input.installDir));
    yield* ensureDirectory(path.normalize(input.binDir));
    const installDir = yield* fs.realPath(input.installDir);
    const binDir = yield* fs.realPath(input.binDir);
    const releaseDir = path.join(installDir, `release-${input.version}`);
    const binary = path.join(releaseDir, launcher);
    const entry = path.join(binDir, "codey");
    const alias = path.join(binDir, "codey-t3");
    const lock = path.join(binDir, ".y3-codey-install-lock");
    yield* Effect.acquireRelease(fs.makeDirectory(lock), () => fs.remove(lock).pipe(Effect.ignore));

    const entryStat = yield* entryInfo(entry);
    if (entryStat !== null) {
      const target = entryStat.type === "SymbolicLink" ? yield* fs.readLink(entry) : "";
      const relative = path.relative(installDir, target);
      if (
        !path.isAbsolute(target) ||
        !/^release-(?:\d+\.\d+\.\d+|[a-f0-9]{40})\/codey\/bin\/codey$/.test(relative)
      ) {
        return yield* new CodeyReleaseError({
          message: `Refusing to replace unrelated launcher ${entry}.`,
        });
      }
    }
    const aliasStat = yield* entryInfo(alias);
    if (
      aliasStat !== null &&
      (aliasStat.type !== "SymbolicLink" || (yield* fs.readLink(alias)) !== "codey")
    ) {
      return yield* new CodeyReleaseError({
        message: `Refusing to replace unrelated launcher ${alias}.`,
      });
    }

    const installed = yield* entryInfo(releaseDir);
    if (installed !== null) {
      const receipt = path.join(releaseDir, installReceipt);
      if (
        installed.type !== "Directory" ||
        (yield* entryInfo(receipt))?.type !== "File" ||
        (yield* fs.readFileString(receipt)) !== input.digest ||
        (yield* entryInfo(binary))?.type !== "File"
      ) {
        return yield* new CodeyReleaseError({
          message: `Refusing to replace existing directory ${releaseDir}.`,
        });
      }
    }
    const binStage = yield* fs.makeTempDirectoryScoped({ directory: binDir, prefix: ".codey-" });
    const nextEntry = path.join(binStage, "codey");
    yield* fs.symlink(binary, nextEntry);
    const releaseStage =
      installed === null
        ? yield* fs.makeTempDirectoryScoped({ directory: installDir, prefix: ".codey-" })
        : null;
    const nextRelease = releaseStage === null ? null : path.join(releaseStage, "payload");
    if (nextRelease !== null) {
      yield* fs.copy(input.payload, nextRelease);
      yield* fs.writeFileString(path.join(nextRelease, installReceipt), input.digest, {
        flag: "wx",
      });
    }
    let publishedRelease = false;
    let publishedAlias = false;
    // The final rename is the activation point; an unsuccessful publish leaves the previous executable selected.
    yield* Effect.gen(function* () {
      if (nextRelease !== null) {
        yield* fs.rename(nextRelease, releaseDir);
        publishedRelease = true;
      }
      if (aliasStat === null) {
        yield* fs.symlink("codey", alias);
        publishedAlias = true;
      }
      yield* fs.rename(nextEntry, entry);
    }).pipe(
      Effect.onError(() =>
        Effect.gen(function* () {
          if (publishedAlias) yield* fs.remove(alias).pipe(Effect.ignore);
          if (publishedRelease)
            yield* fs.remove(releaseDir, { recursive: true }).pipe(Effect.ignore);
        }),
      ),
      Effect.uninterruptible,
    );
  }).pipe(
    Effect.scoped,
    Effect.onError(() =>
      Effect.forEach(
        createdDirs.reverse(),
        (directory) => fs.remove(directory).pipe(Effect.ignore),
        { discard: true },
      ),
    ),
  );
});

export const installCodeyRelease = Effect.fn("CodeyRelease.install")(function* (input: {
  readonly version: string;
  readonly installDir: string;
  readonly binDir: string;
}) {
  const path = yield* Path.Path;
  if (yield* HostProcess.isWindows) {
    return yield* new CodeyReleaseError({
      message: "Use the pinned release's Install-Codey.ps1 to install on Windows.",
    });
  }
  if (!path.isAbsolute(input.installDir) || !path.isAbsolute(input.binDir)) {
    return yield* new CodeyReleaseError({
      message: "Explicit absolute Codey install and bin directories are required.",
    });
  }
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const client = HttpClient.withScope(yield* HttpClient.HttpClient);
  const host = yield* codeyReleaseHost;
  const release = yield* resolveCodeyRelease(input.version, host);
  if (!release.assets.some(({ name }) => name === "SHA256SUMS")) {
    return yield* new CodeyReleaseError({ message: `${release.tag} does not publish SHA256SUMS.` });
  }
  const assetBase = `${downloadBase}/${release.tag}`;
  const manifest = yield* client.get(`${assetBase}/SHA256SUMS`).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.text),
    Effect.scoped,
    Effect.timeout("15 seconds"),
    Effect.flatMap(parseCodeySha256Sums),
  );
  if (!manifest.has(release.archiveName)) {
    return yield* new CodeyReleaseError({
      message: `SHA256SUMS does not contain ${release.archiveName}.`,
    });
  }
  const work = yield* fs.makeTempDirectoryScoped({ prefix: "codey-release-" });
  const archive = path.join(work, release.archiveName);
  yield* downloadArchive(`${assetBase}/${release.archiveName}`, archive);
  const digest = yield* verifyCodeyArchiveSha256(manifest, release.archiveName, fs.stream(archive));
  const payload = path.join(work, "payload");
  yield* fs.makeDirectory(payload);
  const exit = yield* spawner
    .exitCode(
      ChildProcess.make("tar", ["-xzf", archive, "-C", payload], {
        env: { TAR_OPTIONS: "" },
        extendEnv: true,
      }),
    )
    .pipe(Effect.timeout("1 minute"));
  if (exit !== 0) {
    return yield* new CodeyReleaseError({ message: `Could not extract ${release.archiveName}.` });
  }
  const metadata = yield* fs
    .readFileString(path.join(payload, ".codey-release.json"))
    .pipe(Effect.flatMap(Schema.decodeEffect(bundleMetadata)));
  const launcherInfo = yield* fs.lstat(path.join(payload, launcher));
  if (
    metadata.version !== input.version ||
    metadata.platform !== host ||
    launcherInfo.type !== "File" ||
    (launcherInfo.mode & 0o100) === 0
  ) {
    return yield* new CodeyReleaseError({
      message:
        "The Codey bundle does not match the requested version, platform, or launcher layout.",
    });
  }
  yield* activateRelease({ ...input, payload, digest });
  return release.version;
}, Effect.scoped);
