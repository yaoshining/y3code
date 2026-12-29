import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  mergeUpdateManifests,
  serializeUpdateManifest,
} from "../../scripts/lib/update-manifest.ts";
import {
  androidVersionCode,
  collectAssets,
  parseAndroidSigningCertificate,
  releaseIdentity,
  releaseNotes,
  TARGETS,
  writeManifest,
} from "./y3-release.mjs";

const identity = releaseIdentity({ tag: "v0.1.0", revision: "a".repeat(40) });

test("requires stable exact tags, valid source SHA and notes for that version", () => {
  assert.equal(identity.version, "0.1.0");
  for (const tag of ["0.1.0", "v0.01.0", "v0.1.0-preview", "y3-v0.1.0", "v0.1.0\n", "--help"]) {
    assert.throws(() => releaseIdentity({ tag, revision: identity.revision }));
  }
  assert.throws(() => releaseIdentity({ tag: identity.tag, revision: "main" }));
  assert.equal(releaseNotes("# Changelog\n## 0.1.0\nNew\n\n## 0.0.1\nOld", "0.1.0"), "New\n");
  assert.throws(() => releaseNotes("## 0.1.0\n", "0.1.0"));
  assert.throws(() => releaseNotes("## 0.1.0\nNew", "0.1.1"));
});

test("Android install code never resets with the public version name", () => {
  assert.equal(androidVersionCode("0.1.0", "50000"), 51000);
  assert.ok(androidVersionCode("0.2.0", "50000") > androidVersionCode("0.1.999", "50000"));
  assert.ok(androidVersionCode("1.0.0", "50000") > androidVersionCode("0.999.999", "50000"));
  for (const [version, base] of [
    ["0.1.1000", "50000"],
    ["0.1.0", "0"],
    ["0.1.0", "2100000000"],
  ]) {
    assert.throws(() => androidVersionCode(version, base));
  }
});

test("Android verifies the public cert of both apksigner formats and rejects debug or ambiguous signers", () => {
  const hash = "a".repeat(64);
  const another = "b".repeat(64);
  assert.equal(
    parseAndroidSigningCertificate("Signer #1 certificate SHA-256 digest: " + hash),
    hash,
  );
  assert.equal(
    parseAndroidSigningCertificate("V2 Signer: certificate SHA-256 digest: " + hash),
    hash,
  );
  assert.equal(
    parseAndroidSigningCertificate(
      "V2 Signer: certificate SHA-256 digest: " +
        hash +
        "\nV3 Signer: certificate SHA-256 digest: " +
        hash,
    ),
    hash,
  );
  assert.throws(() =>
    parseAndroidSigningCertificate(
      "V2 Signer: certificate DN: CN=Android Debug\nV2 Signer: certificate SHA-256 digest: " + hash,
    ),
  );
  assert.throws(() =>
    parseAndroidSigningCertificate(
      "V2 Signer: certificate SHA-256 digest: " +
        hash +
        "\nV3 Signer: certificate SHA-256 digest: " +
        another,
    ),
  );
  assert.throws(() =>
    parseAndroidSigningCertificate(
      "Signer #1 certificate SHA-256 digest: " +
        hash +
        "\nSigner #2 certificate SHA-256 digest: " +
        another,
    ),
  );
  assert.throws(() => parseAndroidSigningCertificate("no verified certificate"));
});

test("stages six desktop installers plus Android, rejects mismatched provenance", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "y3-release-test-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const output = join(tmp, "out");
  for (const { id, extension, arch } of [
    ...TARGETS,
    { id: "android", extension: "apk", arch: "android" },
  ]) {
    const dir = join(tmp, "y3-release-" + id);
    await mkdir(dir);
    await writeFile(join(dir, "BUILD.json"), JSON.stringify({ ...identity, target: id }));
    await writeFile(join(dir, "Y3-Code-0.1.0-" + arch + "." + extension), id);
  }
  await collectAssets(tmp, output, identity);
  for (const arch of ["arm64", "x64"]) {
    await writeFile(join(output, "Y3-Code-0.1.0-" + arch + ".zip"), arch);
  }
  async function feed(name, suffixes) {
    const records = [];
    for (const suffix of suffixes) {
      const file = "Y3-Code-0.1.0-" + suffix;
      const data = await readFile(join(output, file));
      records.push({
        url: file,
        sha512: createHash("sha512").update(data).digest("base64"),
        size: data.length,
      });
    }
    const manifest = (files) => ({
      version: "0.1.0",
      releaseDate: "2026-12-29T03:00:00.000Z",
      files,
      extras: {},
    });
    const result =
      records.length === 2
        ? mergeUpdateManifests(manifest([records[0]]), manifest([records[1]]), name)
        : manifest(records);
    await writeFile(join(output, name), serializeUpdateManifest(result, { platformLabel: name }));
  }
  await feed("latest.yml", ["x64.exe", "arm64.exe"]);
  await feed("latest-mac.yml", ["x64.zip", "arm64.zip"]);
  await feed("latest-linux.yml", ["x64.AppImage"]);
  await feed("latest-linux-arm64.yml", ["arm64.AppImage"]);
  const winExe = join(output, "Y3-Code-0.1.0-x64.exe");
  const winBytes = await readFile(winExe);
  await writeFile(winExe, "tampered");
  await assert.rejects(writeManifest(output, identity, {}), /Updater digest or size mismatch/u);
  await writeFile(winExe, winBytes);
  const manifest = await writeManifest(output, identity, {
    notesMarkdown: "Notes",
    publishedAt: "2026-12-29T03:00:00.000Z",
  });
  assert.equal(manifest.version, "0.1.0");
  assert.equal(manifest.assets.length, 13);
  assert.deepEqual(
    manifest.assets.flatMap((asset) => (asset.target ? [asset.target] : [])).sort(),
    TARGETS.map(({ id }) => id).sort(),
  );
  assert.ok(
    manifest.assets.every(
      ({ url, sha256 }) =>
        url.includes("/releases/download/v0.1.0/") && /^[a-f0-9]{64}$/u.test(sha256),
    ),
  );
  assert.match(await readFile(join(output, "SHA256SUMS"), "utf8"), / {2}version\.json\n$/u);
  await writeFile(
    join(tmp, "y3-release-mac-x64", "BUILD.json"),
    JSON.stringify({ ...identity, revision: "b".repeat(40), target: "mac-x64" }),
  );
  await assert.rejects(collectAssets(tmp, join(tmp, "out2"), identity), /provenance/u);
});

test("no desktop auto-update offer may use a mismatched manifest version", async (t) => {
  const tmp = await mkdtemp(join(tmpdir(), "y3-updater-test-"));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  await writeFile(
    join(tmp, "latest.yml"),
    "version: 0.1.16\nfiles:\n  - url: example.exe\n    sha512: abc\n    size: 1\nreleaseDate: '2026-12-29T03:00:00.000Z'\n",
  );
  await assert.rejects(writeManifest(tmp, identity, {}), /Incorrect updater version/u);
});
