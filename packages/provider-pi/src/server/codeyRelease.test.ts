// oxlint-disable-next-line effecttsgo/node-builtin-import -- Build checksums independently of the installer in a synchronous HTTP fixture.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";
import {
  codeyReleaseHost,
  installCodeyRelease,
  lookupLatestCodeyRelease,
  parseCodeySha256Sums,
  resolveCodeyRelease,
  verifyCodeyArchiveSha256,
} from "./codeyRelease.ts";

const api = "https://api.github.com/repos/yaoshining/codey/releases";
const release = (version: string, host = "darwin-arm64") => ({
  tag_name: `codey-v${version}`,
  draft: false,
  prerelease: false,
  assets: [{ name: `codey-${version}-${host}.tar.gz` }, { name: "SHA256SUMS" }],
});
const withHttp = (respond: (url: string) => Response) =>
  Effect.provideService(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => HttpClientResponse.fromWeb(request, respond(request.url))),
    ),
  );

it.effect(
  "looks up the stable Codey product release for the host, including Windows tarballs",
  () =>
    Effect.gen(function* () {
      const version = yield* lookupLatestCodeyRelease("win32-x64").pipe(
        withHttp((url) => {
          assert.equal(url, `${api}/latest`);
          return Response.json(release("0.1.0", "win32-x64"));
        }),
      );
      assert.equal(version, "0.1.0");
    }),
);

it.effect(
  "resolves pinned rollback and never substitutes latest when the tag is absent or mismatched",
  () =>
    Effect.gen(function* () {
      const urls: string[] = [];
      const fromFixture = (response: Response) =>
        withHttp((url) => {
          urls.push(url);
          return response;
        });
      const pinned = resolveCodeyRelease("0.0.9", "darwin-arm64");
      const found = yield* pinned.pipe(fromFixture(Response.json(release("0.0.9"))));
      assert.equal(found.tag, "codey-v0.0.9");
      for (const response of [
        new Response(null, { status: 404 }),
        Response.json(release("0.1.0")),
      ]) {
        const failure = yield* pinned.pipe(fromFixture(response), Effect.flip);
        assert.include(failure.message, "release");
      }
      assert.deepEqual(urls, Array<string>(3).fill(`${api}/tags/codey-v0.0.9`));
    }),
);

it.effect("rejects releases missing the requested host asset", () =>
  Effect.gen(function* () {
    const fixture = withHttp(() => Response.json(release("0.1.0", "linux-x64")));
    const missing = yield* resolveCodeyRelease("0.1.0", "linux-arm64").pipe(fixture, Effect.flip);
    assert.include(missing.message, "codey-0.1.0-linux-arm64.tar.gz");
    assert.isNull(yield* lookupLatestCodeyRelease("linux-arm64").pipe(fixture));
  }),
);

it.effect(
  "leaves the advisory unknown for unavailable, rate-limited, or non-stable GitHub responses",
  () =>
    Effect.gen(function* () {
      for (const response of [
        new Response(null, { status: 503 }),
        new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0" } }),
        new Response(null, { status: 429 }),
        Response.json({ ...release("0.1.0"), draft: true }),
        Response.json({ ...release("0.1.0"), prerelease: true }),
        Response.json({ ...release("0.1.0"), tag_name: "v0.1.0" }),
      ]) {
        assert.isNull(
          yield* lookupLatestCodeyRelease("darwin-arm64").pipe(withHttp(() => response)),
        );
      }
    }),
);

it.effect("bounds the release advisory even when the response body stalls", () =>
  Effect.gen(function* () {
    const request = yield* lookupLatestCodeyRelease("darwin-arm64").pipe(
      withHttp(() => new Response(new ReadableStream())),
      Effect.forkScoped({ startImmediately: true }),
    );
    yield* TestClock.adjust("2 seconds");
    assert.isNull(yield* Fiber.join(request));
  }),
);

it.effect(
  "parses only exact lower-case SHA256SUMS entries and rejects a missing archive digest",
  () =>
    Effect.gen(function* () {
      const digest = "a".repeat(64);
      const line = `${digest}  codey-0.1.0-darwin-arm64.tar.gz`;
      const entries = yield* parseCodeySha256Sums(`${line}\r\n`);
      assert.equal(entries.get("codey-0.1.0-darwin-arm64.tar.gz"), digest);
      for (const malformed of [
        "",
        `${line}\n\n`,
        `${line}\n${line}`,
        `${digest} file`,
        `${digest.toUpperCase()}  file`,
        `${digest}  ../file`,
      ]) {
        assert.include(
          (yield* parseCodeySha256Sums(malformed).pipe(Effect.flip)).message,
          "Invalid",
        );
      }
      const missing = yield* verifyCodeyArchiveSha256(entries, "other.tar.gz", Stream.empty).pipe(
        Effect.flip,
      );
      assert.include(missing.message, "does not contain other.tar.gz");
    }),
);

const withSubprocesses = (commands: string[]) =>
  Effect.provideServiceEffect(
    ChildProcessSpawner.ChildProcessSpawner,
    Effect.map(ChildProcessSpawner.ChildProcessSpawner, (spawner) =>
      ChildProcessSpawner.make((command) => {
        assert.isTrue(ChildProcess.isStandardCommand(command));
        if (!ChildProcess.isStandardCommand(command))
          return Effect.die("Unexpected command pipeline");
        commands.push(command.command);
        return spawner.spawn(command);
      }),
    ),
  );

const makeArchive = Effect.fnUntraced(function* (root: string, version: string, host: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const payload = path.join(root, `fixture-${version}`);
  const binary = path.join(payload, "codey/bin/codey");
  yield* fs.makeDirectory(path.dirname(binary), { recursive: true });
  yield* fs.writeFileString(binary, `#!/bin/sh\necho '${version}'\n`, { mode: 0o755 });
  yield* fs.symlink("codey", path.join(path.dirname(binary), "codey-t3"));
  yield* fs.writeFileString(
    path.join(payload, ".codey-release.json"),
    JSON.stringify({
      format: "codey-release-v1",
      version,
      platform: host,
    }),
  );
  const file = path.join(root, `${version}.tar.gz`);
  assert.equal(
    yield* spawner.exitCode(ChildProcess.make("tar", ["-czf", file, "-C", payload, "."])),
    0,
  );
  return yield* fs.readFile(file);
});

const withRelease = (host: string, version: string, archive: Uint8Array, corrupt = false) =>
  withHttp((url) => {
    const archiveName = `codey-${version}-${host}.tar.gz`;
    const assetBase = `https://github.com/yaoshining/codey/releases/download/codey-v${version}`;
    switch (url) {
      case `${api}/tags/codey-v${version}`:
        return Response.json(release(version, host));
      case `${assetBase}/SHA256SUMS`:
        return new Response(
          `${NodeCrypto.createHash("sha256").update(archive).digest("hex")}  ${archiveName}\n`,
        );
      case `${assetBase}/${archiveName}`:
        return new Response(corrupt ? "corrupted archive" : new Uint8Array(archive));
      default:
        throw new Error(`Unexpected URL ${url}`);
    }
  });

it.live("publishes verified prebuilt launchers and rolls back without invoking git or npm", () =>
  Effect.gen(function* () {
    if (yield* HostProcess.isWindows) return;
    const host = yield* codeyReleaseHost;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped();
    const installDir = path.join(root, "custom-install");
    const binDir = path.join(root, "custom-bin");
    const old = yield* makeArchive(root, "0.0.9", host);
    const latest = yield* makeArchive(root, "0.1.0", host);
    const commands: string[] = [];
    for (const [version, archive] of [
      ["0.0.9", old],
      ["0.1.0", latest],
      ["0.0.9", old],
    ] as const) {
      const installed = yield* installCodeyRelease({ version, installDir, binDir }).pipe(
        withRelease(host, version, archive),
        withSubprocesses(commands),
      );
      assert.equal(installed, version);
      const executable = path.join(installDir, `release-${version}/codey/bin/codey`);
      assert.equal(yield* fs.realPath(path.join(binDir, "codey")), yield* fs.realPath(executable));
      assert.equal(yield* fs.readLink(path.join(binDir, "codey-t3")), "codey");
      assert.equal(yield* fs.readLink(path.join(path.dirname(executable), "codey-t3")), "codey");
    }
    assert.deepEqual(commands, ["tar", "tar", "tar"]);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("does not unpack corrupt bytes or alter existing launchers", () =>
  Effect.gen(function* () {
    if (yield* HostProcess.isWindows) return;
    const host = yield* codeyReleaseHost;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped();
    const installDir = path.join(root, "not-created", "install");
    const binDir = path.join(root, "bin");
    const unrelated = path.join(binDir, "codey");
    yield* fs.makeDirectory(binDir);
    yield* fs.writeFileString(unrelated, "keep me");
    const archive = yield* makeArchive(root, "0.1.0", host);
    const commands: string[] = [];
    const install = installCodeyRelease({ version: "0.1.0", installDir, binDir });
    const corrupt = yield* install.pipe(
      withRelease(host, "0.1.0", archive, true),
      withSubprocesses(commands),
      Effect.flip,
    );
    assert.include(corrupt.message, "SHA-256 mismatch");
    assert.deepEqual(commands, []);
    const conflict = yield* install.pipe(
      withRelease(host, "0.1.0", archive),
      withSubprocesses(commands),
      Effect.flip,
    );
    assert.include(conflict.message, "Refusing to replace unrelated launcher");
    assert.deepEqual(yield* fs.readDirectory(binDir), ["codey"]);
    assert.equal(yield* fs.readFileString(unrelated), "keep me");
    assert.isFalse(yield* fs.exists(path.dirname(installDir)));
  }).pipe(Effect.provide(NodeServices.layer)),
);
