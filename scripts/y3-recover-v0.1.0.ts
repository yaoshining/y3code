#!/usr/bin/env node
/** One-time recovery of seven already-verified artifacts. No arbitrary input selection. */
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const REPO = "yaoshining/y3code";
const TAG = "v0.1.0";
const REVISION = "e2693474d6dc069b04e14585329af7768449f9e2";
const RUN_ID = 52672597842;
const ATTEMPT = 2;
const REPO_ID = 1470992044;
// Immutable artifact IDs, compressed ZIP sizes and SHA-256 digests of the production run.
const ARTIFACTS = {
  android: [
    18211563459,
    111593988,
    "0ad04cbe5e20603df3186c57ef1205fdea665bcfa73d794843e7f4f19aa780a5",
  ],
  "mac-arm64": [
    18210860309,
    645541533,
    "58608e46c42dc865d8f3027df4253111cc05077c161386732f0b7af09e4f828a",
  ],
  "mac-x64": [
    18210603120,
    620021907,
    "9c1befb58c00446e4356b0804e4ab5952cecd5fd7fc183d06923ec3cf1e16f66",
  ],
  "windows-x64": [
    18210162286,
    243793325,
    "a813be28c04486f106e5b528a4595d62a24869a1fa653c024df1408cdb3d6aa5",
  ],
  "windows-arm64": [
    18209993166,
    225884173,
    "139882e13cc8dd7849f37b556c686381d28f68ddb555bb9afd1fe84925351b03",
  ],
  "linux-x64": [
    18209853583,
    501369457,
    "81f2bce553aaf2f59fcfb586f4f39fc02c4a766bca2f19b7f015439b067b5dd4",
  ],
  "linux-arm64": [
    18208914320,
    468615880,
    "737dd7b069da84a1433a93dc38b181a9b235e111ed22d24f1a870bce93497081",
  ],
} as const;
const ANDROID_CERT = "676ea775924678e003df00b5f4ba17bbe9ecc16afbf9aa851f01e3c4cdfa2e26";
const WINDOWS_CERT = "cad96e30a66c0a7051736b5a95c17536d40ee55f4037c7af9c44809d4f1feef8";
const QUALITY = [
  "Changes",
  "Lint",
  "Release contract",
  "Rust",
  "Test",
  "Release Smoke",
  "Mobile Native Static Analysis",
  "Build and Typecheck",
  "Test Web 1",
  "Test Web 2",
  "Check",
  ...Array.from({ length: 8 }, (_, n) => "Test Server " + (n + 1)),
].map((name) => "quality / " + name);
const SUCCESS_JOBS = [
  "plan",
  "android",
  ...QUALITY,
  ...Object.keys(ARTIFACTS)
    .filter((name) => name !== "android")
    .map((name) => "Package " + name),
];
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

const Ref = Schema.Struct({ object: Schema.Struct({ type: Schema.String, sha: Schema.String }) });
const Run = Schema.Struct({
  id: Schema.Number,
  head_sha: Schema.String,
  head_branch: Schema.String,
  event: Schema.String,
  path: Schema.String,
  run_attempt: Schema.Number,
  status: Schema.String,
  conclusion: Schema.String,
});
const Job = Schema.Struct({
  name: Schema.String,
  conclusion: Schema.String,
  steps: Schema.Array(Schema.Struct({ name: Schema.String, conclusion: Schema.String })),
});
const Jobs = Schema.Struct({ total_count: Schema.Number, jobs: Schema.Array(Job) });
const Releases = Schema.Array(Schema.Struct({ tag_name: Schema.String }));
const Artifacts = Schema.Struct({
  artifacts: Schema.Array(
    Schema.Struct({
      id: Schema.Number,
      name: Schema.String,
      size_in_bytes: Schema.Number,
      digest: Schema.String,
      expired: Schema.Boolean,
      workflow_run: Schema.Struct({
        id: Schema.Number,
        head_sha: Schema.String,
        head_branch: Schema.String,
        repository_id: Schema.Number,
        head_repository_id: Schema.Number,
      }),
    }),
  ),
});
const Build = Schema.Struct({
  target: Schema.String,
  revision: Schema.String,
  version: Schema.String,
  signingPolicy: Schema.String,
  signing: Schema.Struct({
    certSha256: Schema.optional(Schema.String),
    versionCode: Schema.optional(Schema.Number),
  }),
});

const decodeBuild = Schema.decodeEffect(Schema.fromJsonString(Build));

class RecoveryError extends Schema.TaggedError<RecoveryError>()("RecoveryError", {
  message: Schema.String,
}) {}

function require(condition: boolean, message: string) {
  return condition ? Effect.void : Effect.fail(new RecoveryError({ message }));
}

const runText = Effect.fn("y3Recovery.runText")(function* (
  program: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const child = yield* spawner.spawn(
    ChildProcess.make(program, args, {
      stdin: "ignore",
      stderr: "inherit",
    }),
  );
  const [output, code] = yield* Effect.all(
    [Stream.mkString(Stream.decodeText(child.stdout)), child.exitCode],
    { concurrency: "unbounded" },
  );
  yield* require(code === 0, program + " exited unsuccessfully");
  return output;
}, Effect.scoped);

const runFile = Effect.fn("y3Recovery.runFile")(function* (
  program: string,
  args: ReadonlyArray<string>,
  destination: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const child = yield* spawner.spawn(
    ChildProcess.make(program, args, {
      stdin: "ignore",
      stderr: "inherit",
    }),
  );
  yield* Effect.all(
    [
      child.stdout.pipe(Stream.run(fs.sink(destination))),
      child.exitCode.pipe(
        Effect.flatMap((code) => require(code === 0, program + " exited unsuccessfully")),
      ),
    ],
    { concurrency: "unbounded" },
  );
}, Effect.scoped);

function api<S extends Schema.Top>(schema: S, resource: string) {
  return runText("gh", ["api", "repos/" + REPO + "/" + resource]).pipe(
    Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
  );
}

export const verifyOriginalRun = Effect.fn("y3Recovery.verifyOriginalRun")(function* () {
  const ref = yield* api(Ref, "git/ref/tags/" + TAG);
  yield* require(ref.object.type === "commit" && ref.object.sha === REVISION, "Tag changed");
  yield* require((yield* runText("git", ["rev-parse", "HEAD"])).trim() ===
    REVISION, "Checkout is not the original tagged source");
  const run = yield* api(Run, "actions/runs/" + RUN_ID);
  yield* require(run.id === RUN_ID &&
    run.head_sha === REVISION &&
    run.head_branch === TAG &&
    run.event === "push" &&
    run.path === ".github/workflows/y3-release.yml" &&
    run.run_attempt === ATTEMPT &&
    run.status === "completed" &&
    run.conclusion === "failure", "Original workflow identity changed");
  const result = yield* api(
    Jobs,
    "actions/runs/" + RUN_ID + "/attempts/" + ATTEMPT + "/jobs?per_page=100",
  );
  const jobs = new Map(result.jobs.map((job) => [job.name, job]));
  yield* require(jobs.size === result.total_count &&
    jobs.size === 29 &&
    [...jobs.keys()].every(
      (name) => SUCCESS_JOBS.includes(name) || name === "publish" || name === "sync_website",
    ), "Unexpected original job matrix");
  yield* require(SUCCESS_JOBS.every(
    (name) => jobs.get(name)?.conclusion === "success",
  ), "Original quality or package job is not successful");
  const publish = jobs.get("publish");
  yield* require(publish?.conclusion === "failure" &&
    publish.steps
      .filter((step) => step.conclusion === "failure")
      .map((step) => step.name)
      .join(",") === "Stage assets, checksums and updater metadata" &&
    jobs.get("sync_website")?.conclusion === "skipped", "Unexpected publication state");
  const successfulStep = (job: string, name: string) =>
    jobs.get(job)?.steps.some((step) => step.name === name && step.conclusion === "success") ===
    true;
  yield* require(successfulStep(
    "android",
    "Sign and verify Y3 Android APK",
  ), "Android signature not verified");
  for (const target of Object.keys(ARTIFACTS)) {
    if (target === "android") continue;
    yield* require(successfulStep(
      "Package " + target,
      "Build tagged desktop package",
    ), "Desktop package not verified: " + target);
    if (target.startsWith("windows")) {
      yield* require(successfulStep(
        "Package " + target,
        "Remove temporary local Windows publisher key",
      ), "Windows signing cleanup not verified: " + target);
    }
  }
  const releases = yield* api(Releases, "releases?per_page=100");
  yield* require(releases.length < 100 &&
    releases.every(
      (release) => release.tag_name !== TAG,
    ), "Formal release already exists; refuse recovery");
  const entries = (yield* api(
    Artifacts,
    "actions/runs/" + RUN_ID + "/artifacts?per_page=100",
  )).artifacts.filter((entry) => entry.name.startsWith("y3-release-"));
  yield* require(entries.length ===
    Object.keys(ARTIFACTS).length, "Unexpected original release artifacts");
  for (const [target, [id, size, digest]] of Object.entries(ARTIFACTS)) {
    const matches = entries.filter((entry) => entry.name === "y3-release-" + target);
    const entry = matches[0];
    yield* require(matches.length === 1 &&
      entry?.id === id &&
      entry.size_in_bytes === size &&
      entry.digest === "sha256:" + digest &&
      !entry.expired &&
      entry.workflow_run.id === RUN_ID &&
      entry.workflow_run.head_sha === REVISION &&
      entry.workflow_run.head_branch === TAG &&
      entry.workflow_run.repository_id === REPO_ID &&
      entry.workflow_run.head_repository_id === REPO_ID, "Artifact identity or digest changed: " +
      target);
  }
  yield* Console.log(
    "Original run, seven exact artifact IDs/digests, quality and signature job evidence verified.",
  );
});

export const downloadVerifiedArtifacts = Effect.fn("y3Recovery.downloadVerifiedArtifacts")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = "release-input";
    yield* require(!(yield* fs.exists(root)), "Release input directory already exists");
    yield* fs.makeDirectory(root);
    const scratch = yield* fs.makeTempDirectoryScoped({ prefix: "y3-recovery-" });
    const archive = path.join(scratch, "artifact.zip");
    for (const [target, [id, size, digest]] of Object.entries(ARTIFACTS)) {
      const destination = path.join(root, "y3-release-" + target);
      yield* fs.makeDirectory(destination);
      yield* runFile("gh", ["api", "repos/" + REPO + "/actions/artifacts/" + id + "/zip"], archive);
      const actual = (yield* runText("sha256sum", [archive])).split(/\s/u)[0];
      yield* require(Number((yield* fs.stat(archive)).size) === size &&
        actual === digest, "Raw downloaded ZIP digest mismatch: " + target);
      // No direct archive extraction. Validate distinct flat regular-file names
      // and stream exactly those names into fresh regular files (never symlinks).
      const names = (yield* runText("unzip", ["-Z1", archive])).trimEnd().split("\n");
      yield* require(names.length > 0 &&
        names.length === new Set(names).size &&
        names.every((name) => SAFE_NAME.test(name)), "Unsafe or duplicate ZIP file name: " +
        target);
      const listing = (yield* runText("zipinfo", ["-l", archive])).split("\n");
      for (const name of names) {
        yield* require(listing.filter((line) => line.startsWith("-") && line.endsWith(" " + name))
          .length === 1, "Non-regular ZIP entry: " + target);
      }
      for (const name of names) {
        const output = path.join(destination, name);
        yield* runFile("unzip", ["-p", archive, name], output);
        const info = yield* fs.stat(output);
        yield* require(info.type === "File" &&
          Number(info.size) > 0, "Empty or non-file artifact: " + target);
      }
      yield* fs.remove(archive);
      const build = yield* decodeBuild(
        yield* fs.readFileString(path.join(destination, "BUILD.json")),
      );
      yield* require(build.target === target &&
        build.revision === REVISION &&
        build.version === TAG.slice(1) &&
        build.signingPolicy === "oss", "Incorrect original BUILD.json: " + target);
      if (target === "android") {
        yield* require(build.signing.certSha256 === ANDROID_CERT &&
          build.signing.versionCode ===
            1000001000, "Android project certificate or version code mismatch");
      }
      if (target.startsWith("windows")) {
        yield* require(build.signing.certSha256 ===
          WINDOWS_CERT, "Windows project certificate mismatch: " + target);
      }
      yield* Console.log(
        "Verified raw archive SHA-256 and extracted original " + target + " artifact.",
      );
    }
  },
  Effect.scoped,
);

const command = Command.make("y3-recover-v0.1.0", {}, () =>
  verifyOriginalRun().pipe(Effect.andThen(downloadVerifiedArtifacts())),
);
if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
