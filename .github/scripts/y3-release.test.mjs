import * as NodeAssert from "node:assert/strict";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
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
  releaseSigningPolicy,
  signingEvidence,
  TARGETS,
  writeManifest,
} from "./y3-release.mjs";

const identity = {
  ...releaseIdentity({ tag: "v0.1.0", revision: "a".repeat(40) }),
  signingPolicy: "oss",
};
const fingerprint = "c".repeat(64);
function fixtureSigning(target) {
  if (target.startsWith("mac-"))
    return { scheme: "macos-ad-hoc", osTrusted: false, notarized: false };
  if (target.startsWith("windows-"))
    return { scheme: "windows-self-signed", osTrusted: false, certSha256: fingerprint };
  if (target.startsWith("linux-"))
    return { scheme: "linux-no-platform-signature", osTrusted: false };
  return {
    scheme: "android-release-keystore",
    osTrusted: false,
    certSha256: fingerprint,
    versionCode: 1000001000,
  };
}

NodeTest.test(
  "requires an explicit version-specific policy and rejects false signature claims",
  () => {
    NodeAssert.equal(releaseSigningPolicy({ "0.1.0": "oss" }, "0.1.0"), "oss");
    NodeAssert.equal(releaseSigningPolicy({ "0.2.0": "trusted" }, "0.2.0"), "trusted");
    for (const config of [{}, { "0.1.0": "unsigned" }, { "0.1.0": true }]) {
      NodeAssert.throws(() => releaseSigningPolicy(config, "0.1.0"));
    }
    NodeAssert.deepEqual(
      signingEvidence("mac-x64", "oss", fixtureSigning("mac-x64")),
      fixtureSigning("mac-x64"),
    );
    NodeAssert.throws(
      () => signingEvidence("mac-x64", "oss", { ...fixtureSigning("mac-x64"), notarized: true }),
      /notarization/,
    );
    NodeAssert.throws(
      () =>
        signingEvidence("windows-x64", "oss", {
          ...fixtureSigning("windows-x64"),
          osTrusted: true,
        }),
      /trust claim/,
    );
    NodeAssert.throws(
      () =>
        signingEvidence("windows-x64", "oss", {
          scheme: "windows-trusted-signing",
          osTrusted: true,
        }),
      /scheme/,
    );
    NodeAssert.throws(
      () =>
        signingEvidence("windows-x64", "oss", { ...fixtureSigning("windows-x64"), certSha256: "" }),
      /fingerprint/,
    );
    NodeAssert.throws(
      () => signingEvidence("android", "oss", { ...fixtureSigning("android"), versionCode: 0 }),
      /version code/,
    );
    NodeAssert.throws(
      () => signingEvidence("mac-x64", "trusted", fixtureSigning("mac-x64")),
      /scheme/,
    );
    NodeAssert.equal(androidVersionCode("0.1.0", "1000000000"), 1000001000);
  },
);

NodeTest.test("requires stable exact tags, valid source SHA and notes for that version", () => {
  NodeAssert.equal(identity.version, "0.1.0");
  for (const tag of ["0.1.0", "v0.01.0", "v0.1.0-preview", "y3-v0.1.0", "v0.1.0\n", "--help"]) {
    NodeAssert.throws(() => releaseIdentity({ tag, revision: identity.revision }));
  }
  NodeAssert.throws(() => releaseIdentity({ tag: identity.tag, revision: "main" }));
  NodeAssert.equal(releaseNotes("# Changelog\n## 0.1.0\nNew\n\n## 0.0.1\nOld", "0.1.0"), "New\n");
  NodeAssert.throws(() => releaseNotes("## 0.1.0\n", "0.1.0"));
  NodeAssert.throws(() => releaseNotes("## 0.1.0\nNew", "0.1.1"));
});

NodeTest.test("Android install code never resets with the public version name", () => {
  NodeAssert.equal(androidVersionCode("0.1.0", "50000"), 51000);
  NodeAssert.ok(androidVersionCode("0.2.0", "50000") > androidVersionCode("0.1.999", "50000"));
  NodeAssert.ok(androidVersionCode("1.0.0", "50000") > androidVersionCode("0.999.999", "50000"));
  for (const [version, base] of [
    ["0.1.1000", "50000"],
    ["0.1.0", "0"],
    ["0.1.0", "2100000000"],
  ]) {
    NodeAssert.throws(() => androidVersionCode(version, base));
  }
});

NodeTest.test(
  "Android verifies the public cert of both apksigner formats and rejects debug or ambiguous signers",
  () => {
    const hash = "a".repeat(64);
    const another = "b".repeat(64);
    NodeAssert.equal(
      parseAndroidSigningCertificate("Signer #1 certificate SHA-256 digest: " + hash),
      hash,
    );
    NodeAssert.equal(
      parseAndroidSigningCertificate("V2 Signer: certificate SHA-256 digest: " + hash),
      hash,
    );
    NodeAssert.equal(
      parseAndroidSigningCertificate(
        "V2 Signer: certificate SHA-256 digest: " +
          hash +
          "\nV3 Signer: certificate SHA-256 digest: " +
          hash,
      ),
      hash,
    );
    NodeAssert.throws(() =>
      parseAndroidSigningCertificate(
        "V2 Signer: certificate DN: CN=Android Debug\nV2 Signer: certificate SHA-256 digest: " +
          hash,
      ),
    );
    NodeAssert.throws(() =>
      parseAndroidSigningCertificate(
        "V2 Signer: certificate SHA-256 digest: " +
          hash +
          "\nV3 Signer: certificate SHA-256 digest: " +
          another,
      ),
    );
    NodeAssert.throws(() =>
      parseAndroidSigningCertificate(
        "Signer #1 certificate SHA-256 digest: " +
          hash +
          "\nSigner #2 certificate SHA-256 digest: " +
          another,
      ),
    );
    NodeAssert.throws(() => parseAndroidSigningCertificate("no verified certificate"));
  },
);

NodeTest.test(
  "stages six desktop installers plus Android, rejects mismatched provenance",
  async (t) => {
    const tmp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "y3-release-test-"));
    t.after(() => NodeFSP.rm(tmp, { recursive: true, force: true }));
    const output = NodePath.join(tmp, "out");
    for (const { id, extension, arch } of [
      ...TARGETS,
      { id: "android", extension: "apk", arch: "android" },
    ]) {
      const dir = NodePath.join(tmp, "y3-release-" + id);
      await NodeFSP.mkdir(dir);
      await NodeFSP.writeFile(
        NodePath.join(dir, "BUILD.json"),
        JSON.stringify({ ...identity, target: id, signing: fixtureSigning(id) }),
      );
      const prefix = extension === "AppImage" ? "Y3-Code-" : "Y3-Code-0.1.0-";
      const artifactArch = extension === "AppImage" && arch === "x64" ? "x86_64" : arch;
      const footer = Buffer.alloc(4);
      footer.writeUInt32BE(3);
      const bytes =
        extension === "AppImage" ? Buffer.concat([Buffer.from(id + "map"), footer]) : id;
      await NodeFSP.writeFile(NodePath.join(dir, prefix + artifactArch + "." + extension), bytes);
    }
    await collectAssets(tmp, output, identity);
    for (const arch of ["arm64", "x64"]) {
      await NodeFSP.writeFile(NodePath.join(output, "Y3-Code-0.1.0-" + arch + ".zip"), arch);
    }
    async function feed(name, suffixes, appImageBlockMapSize = 3) {
      const records = [];
      for (const suffix of suffixes) {
        const file = (suffix.endsWith(".AppImage") ? "Y3-Code-" : "Y3-Code-0.1.0-") + suffix;
        const data = await NodeFSP.readFile(NodePath.join(output, file));
        records.push({
          url: file,
          sha512: NodeCrypto.createHash("sha512").update(data).digest("base64"),
          size: data.length,
          ...(suffix.endsWith(".AppImage") ? { blockMapSize: appImageBlockMapSize } : {}),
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
      await NodeFSP.writeFile(
        NodePath.join(output, name),
        serializeUpdateManifest(result, { platformLabel: name }),
      );
    }
    await feed("latest.yml", ["x64.exe", "arm64.exe"]);
    await feed("latest-mac.yml", ["x64.zip", "arm64.zip"]);
    await feed("latest-linux.yml", ["x86_64.AppImage"]);
    await feed("latest-linux-arm64.yml", ["arm64.AppImage"]);
    const winExe = NodePath.join(output, "Y3-Code-0.1.0-x64.exe");
    const winBytes = await NodeFSP.readFile(winExe);
    await NodeFSP.writeFile(winExe, "tampered");
    await NodeAssert.rejects(
      writeManifest(output, identity, {}),
      /Updater digest or size mismatch/u,
    );
    await NodeFSP.writeFile(winExe, winBytes);
    await feed("latest-linux.yml", ["x86_64.AppImage"], 4);
    await NodeAssert.rejects(
      writeManifest(output, identity, {}),
      /Updater AppImage block map footer mismatch/u,
    );
    const appImageSize = (await NodeFSP.stat(NodePath.join(output, "Y3-Code-x86_64.AppImage")))
      .size;
    await feed("latest-linux.yml", ["x86_64.AppImage"], appImageSize - 3);
    await NodeAssert.rejects(
      writeManifest(output, identity, {}),
      /Updater AppImage block map size exceeds available bytes/u,
    );
    await feed("latest-linux.yml", ["x86_64.AppImage"]);
    const manifest = await writeManifest(output, identity, {
      notesMarkdown: "Notes",
      publishedAt: "2026-12-29T03:00:00.000Z",
    });
    NodeAssert.equal(manifest.version, "0.1.0");
    NodeAssert.equal(manifest.assets.length, 13);
    NodeAssert.equal(manifest.signingPolicy, "oss");
    NodeAssert.equal(Object.keys(manifest.signing).length, 7);
    NodeAssert.deepEqual(manifest.signing["windows-x64"], fixtureSigning("windows-x64"));
    NodeAssert.equal(manifest.signing.android.versionCode, 1000001000);
    NodeAssert.deepEqual(
      manifest.assets.flatMap((asset) => (asset.target ? [asset.target] : [])).sort(),
      TARGETS.map(({ id }) => id).sort(),
    );
    NodeAssert.ok(
      manifest.assets.every(
        ({ url, sha256 }) =>
          url.includes("/releases/download/v0.1.0/") && /^[a-f0-9]{64}$/u.test(sha256),
      ),
    );
    NodeAssert.match(
      await NodeFSP.readFile(NodePath.join(output, "SHA256SUMS"), "utf8"),
      / {2}version\.json\n$/u,
    );
    for (const [arch, artifactArch] of [
      ["x64", "x86_64"],
      ["arm64", "arm64"],
    ]) {
      NodeAssert.ok(
        manifest.assets.some(
          ({ name, target, url }) =>
            name === "Y3-Code-" + artifactArch + ".AppImage" &&
            target === "linux-" + arch &&
            url.endsWith("/v0.1.0/Y3-Code-" + artifactArch + ".AppImage"),
        ),
      );
    }
    const linuxDir = NodePath.join(tmp, "y3-release-linux-arm64");
    await NodeFSP.rename(
      NodePath.join(linuxDir, "Y3-Code-arm64.AppImage"),
      NodePath.join(linuxDir, "Y3-Code-0.1.0-arm64.AppImage"),
    );
    await NodeAssert.rejects(
      collectAssets(tmp, NodePath.join(tmp, "out-versioned-appimage"), identity),
      /canonical installer for linux-arm64/,
    );
    await NodeFSP.rename(
      NodePath.join(linuxDir, "Y3-Code-0.1.0-arm64.AppImage"),
      NodePath.join(linuxDir, "Y3-Code-arm64.AppImage"),
    );
    const winMeta = NodePath.join(tmp, "y3-release-windows-x64", "BUILD.json");
    await NodeFSP.writeFile(
      winMeta,
      JSON.stringify({
        ...identity,
        target: "windows-x64",
        signing: { ...fixtureSigning("windows-x64"), certSha256: "d".repeat(64) },
      }),
    );
    await NodeAssert.rejects(
      collectAssets(tmp, NodePath.join(tmp, "out-mismatch"), identity),
      /same Y3 publisher certificate/,
    );
    await NodeFSP.writeFile(
      winMeta,
      JSON.stringify({
        ...identity,
        target: "windows-x64",
        signing: fixtureSigning("windows-x64"),
      }),
    );
    await NodeFSP.writeFile(
      NodePath.join(tmp, "y3-release-mac-x64", "BUILD.json"),
      JSON.stringify({ ...identity, revision: "b".repeat(40), target: "mac-x64" }),
    );
    await NodeAssert.rejects(
      collectAssets(tmp, NodePath.join(tmp, "out2"), identity),
      /provenance/u,
    );
  },
);

NodeTest.test("no desktop auto-update offer may use a mismatched manifest version", async (t) => {
  const tmp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "y3-updater-test-"));
  t.after(() => NodeFSP.rm(tmp, { recursive: true, force: true }));
  await NodeFSP.writeFile(
    NodePath.join(tmp, "latest.yml"),
    "version: 0.1.16\nfiles:\n  - url: example.exe\n    sha512: abc\n    size: 1\nreleaseDate: '2026-12-29T03:00:00.000Z'\n",
  );
  await NodeAssert.rejects(writeManifest(tmp, identity, {}), /Incorrect updater version/u);
});
