import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import * as NodeURL from "node:url";

const releaseScript = NodeURL.fileURLToPath(new URL("./y3-publish-release.sh", import.meta.url));

const ghMock = String.raw`#!/usr/bin/env bash
set -euo pipefail
case "$1/$2" in
  api/repos/*/commits/*) echo "$RELEASE_REVISION" ;;
  api/repos/*/releases/latest)
    if [[ ! -e "$MOCK_REMOTE/public" ]]; then echo 'HTTP 404' >&2; exit 1; fi
    cat "$MOCK_REMOTE/public"
    ;;
  api/mock://release)
    dir="$MOCK_REMOTE/assets"
    isdraft=true
    if [[ -e "$MOCK_REMOTE/public" ]]; then isdraft=false; fi
    items="$(for f in "$dir"/*; do jq -n --arg name "$(basename "$f")" --arg digest "sha256:$(sha256sum "$f" | cut -d ' ' -f1)" '{name:$name,digest:$digest,state:"uploaded"}'; done | jq -cs .)"
    jq -n --arg tag "$RELEASE_TAG" --argjson assets "$items" --argjson draft "$isdraft" '{tag_name:$tag,draft:$draft,prerelease:false,assets:$assets}'
    ;;
  release/view)
    if [[ "$5" == 'isDraft' ]]; then
      [[ -e "$MOCK_REMOTE/draft" ]] || exit 1
      if [[ -e "$MOCK_REMOTE/public" ]]; then echo false; else echo true; fi
    elif [[ "$5" == 'apiUrl' ]]; then echo 'mock://release'
    else
      # The edit succeeded, but the final read failed.
      [[ -e "$MOCK_REMOTE/public" ]] || exit 1
      exit 29
    fi
    ;;
  release/create)
    echo create >> "$MOCK_REMOTE/mutations"
    touch "$MOCK_REMOTE/draft"
    ;;
  release/upload)
    echo upload >> "$MOCK_REMOTE/mutations"
    mkdir -p "$MOCK_REMOTE/assets"
    for f in release-assets/*; do cp "$f" "$MOCK_REMOTE/assets/"; done
    ;;
  release/edit)
    echo edit >> "$MOCK_REMOTE/mutations"
    printf '%s\n' "$RELEASE_TAG" > "$MOCK_REMOTE/public"
    ;;
  release/download)
    dest="$9"
    cp "$MOCK_REMOTE/assets/version.json" "$MOCK_REMOTE/assets/SHA256SUMS" "$dest/"
    ;;
  *) echo "Unrecognized mock gh call $1 $2" >&2; exit 1 ;;
esac
`;

const gitMock = "#!/usr/bin/env bash\nprintf '%s\\n' \"$RELEASE_REVISION\"\n";

const sha256 = (value) => NodeCrypto.createHash("sha256").update(value).digest("hex");

NodeTest.test(
  "published release retries recover read-only and reject changed artifacts",
  async (t) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "y3-publish-test-"));
    t.after(() => NodeFSP.rm(root, { recursive: true, force: true }));
    const bin = NodePath.join(root, "bin");
    const remote = NodePath.join(root, "remote");
    const assets = NodePath.join(root, "release-assets");
    await NodeFSP.mkdir(bin);
    await NodeFSP.mkdir(remote);
    await NodeFSP.mkdir(assets);
    await NodeFSP.writeFile(NodePath.join(bin, "gh"), ghMock, { mode: 0o755 });
    await NodeFSP.writeFile(NodePath.join(bin, "git"), gitMock, { mode: 0o755 });
    await NodeFSP.writeFile(NodePath.join(root, "release-notes.md"), "Fixture");
    const tag = "v0.1.0";
    const revision = "a".repeat(40);
    const env = {
      ...process.env,
      PATH: bin + NodePath.delimiter + process.env.PATH,
      GITHUB_REPOSITORY: "yaoshining/y3code",
      RELEASE_TAG: tag,
      RELEASE_REVISION: revision,
      RUNNER_TEMP: root,
      MOCK_REMOTE: remote,
    };

    async function stage(timestamp, apkBytes = "valid package") {
      const apkName = "Y3-Code-0.1.0-android.apk";
      const metadata = JSON.stringify({
        version: "0.1.0",
        tag,
        revision,
        publishedAt: timestamp,
        assets: [{ name: apkName, sha256: sha256(apkBytes) }],
      });
      await NodeFSP.writeFile(NodePath.join(assets, apkName), apkBytes);
      await NodeFSP.writeFile(NodePath.join(assets, "version.json"), metadata);
      await NodeFSP.writeFile(
        NodePath.join(assets, "SHA256SUMS"),
        sha256(apkBytes) + "  " + apkName + "\n" + sha256(metadata) + "  version.json\n",
      );
    }

    const run = () =>
      NodeChildProcess.spawnSync("bash", [releaseScript], { cwd: root, env, encoding: "utf8" });
    const mutations = async () => NodeFSP.readFile(NodePath.join(remote, "mutations"), "utf8");
    await stage("2026-12-29T04:00:00Z");
    const first = run();
    NodeAssert.notEqual(first.status, 0);
    NodeAssert.equal(await mutations(), "create\nupload\nedit\n");
    NodeAssert.equal((await NodeFSP.readFile(NodePath.join(remote, "public"), "utf8")).trim(), tag);
    const publishedMetadata = await NodeFSP.readFile(
      NodePath.join(remote, "assets", "version.json"),
      "utf8",
    );

    // The publish job restages metadata before retrying; same binary bytes,
    // original remote checksums and metadata must remain intact.
    await stage("2026-12-29T04:01:00Z");
    const retry = run();
    NodeAssert.equal(retry.status, 0, retry.stderr);
    NodeAssert.match(retry.stdout, /Verified already-public latest release/u);
    NodeAssert.equal(await mutations(), "create\nupload\nedit\n");
    NodeAssert.equal(
      await NodeFSP.readFile(NodePath.join(remote, "assets", "version.json"), "utf8"),
      publishedMetadata,
    );

    // Rebuilt or tampered bytes cannot replace a public release.
    await stage("2026-12-29T04:02:00Z", "different package");
    NodeAssert.notEqual(run().status, 0);
    NodeAssert.equal(await mutations(), "create\nupload\nedit\n");

    // The metadata still matches, but the public bytes were changed.
    await stage("2026-12-29T04:03:00Z");
    const remoteApk = NodePath.join(remote, "assets", "Y3-Code-0.1.0-android.apk");
    await NodeFSP.writeFile(remoteApk, "tampered remote package");
    NodeAssert.notEqual(run().status, 0);
    NodeAssert.equal(await mutations(), "create\nupload\nedit\n");
    await NodeFSP.writeFile(remoteApk, "valid package");

    // A newer latest release must not be rolled back.
    await NodeFSP.writeFile(NodePath.join(remote, "public"), "v0.1.1");
    NodeAssert.notEqual(run().status, 0);
    NodeAssert.equal(await mutations(), "create\nupload\nedit\n");
  },
);

NodeTest.test(
  "Android uploads only the verified APK and its provenance, even when apksigner writes an idsig",
  async (t) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "y3-sign-test-"));
    t.after(() => NodeFSP.rm(root, { recursive: true, force: true }));
    const androidScript = NodeURL.fileURLToPath(new URL("./y3-build-android.sh", import.meta.url));
    const metadataScript = NodeURL.fileURLToPath(new URL("./y3-release.mjs", import.meta.url));
    const tools = NodePath.join(root, "android", "build-tools", "37.0.0");
    const inputs = NodePath.join(root, "apps/mobile/android/app/build/outputs/apk/release");
    const scripts = NodePath.join(root, ".github/scripts");
    const bin = NodePath.join(root, "bin");
    for (const dir of [tools, inputs, scripts, bin]) await NodeFSP.mkdir(dir, { recursive: true });
    await NodeFSP.copyFile(metadataScript, NodePath.join(scripts, "y3-release.mjs"));
    await NodeFSP.writeFile(NodePath.join(inputs, "app-release.apk"), "mock unsigned apk");
    await NodeFSP.writeFile(NodePath.join(bin, "git"), gitMock, { mode: 0o755 });

    const cert = "a".repeat(64);
    const signer =
      '#!/usr/bin/env bash\nset -euo pipefail\nif [[ "$1" == sign ]]; then\n  while [[ "$1" != --out ]]; do shift; done\n  printf \'mock signed apk\' > "$2"\n  printf \'mock sidecar\' > "$2.idsig"\nelse\n  printf \'V2 Signer: certificate SHA-256 digest: %s\\n\' "$Y3_ANDROID_CERT_SHA256"\nfi\n';
    const aapt =
      "#!/usr/bin/env bash\nprintf \"package: name='io.github.yaoshining.y3code' versionCode='%s' versionName='0.1.0'\\n\" \"$Y3_ANDROID_VERSION_CODE\"\n";
    await NodeFSP.writeFile(NodePath.join(tools, "apksigner"), signer, { mode: 0o755 });
    await NodeFSP.writeFile(NodePath.join(tools, "aapt"), aapt, { mode: 0o755 });

    const result = NodeChildProcess.spawnSync("bash", [androidScript, "sign"], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: bin + NodePath.delimiter + process.env.PATH,
        RUNNER_TEMP: root,
        ANDROID_HOME: NodePath.join(root, "android"),
        RELEASE_REVISION: "b".repeat(40),
        T3CODE_ANDROID_PACKAGE: "io.github.yaoshining.y3code",
        T3CODE_MOBILE_VERSION: "0.1.0",
        Y3_ANDROID_VERSION_CODE_BASE: "1000000000",
        RELEASE_SIGNING_POLICY: "oss",
        Y3_ANDROID_CERT_SHA256: cert,
        Y3_ANDROID_KEYSTORE_BASE64: Buffer.from("fixture only").toString("base64"),
        Y3_ANDROID_KEYSTORE_PASSWORD: "fixture only",
        Y3_ANDROID_KEY_ALIAS: "fixture only",
        Y3_ANDROID_KEY_PASSWORD: "fixture only",
      },
    });
    NodeAssert.equal(result.status, 0, result.stderr);
    const dest = NodePath.join(root, "y3-android-artifact");
    NodeAssert.deepEqual((await NodeFSP.readdir(dest)).sort(), [
      "BUILD.json",
      "Y3-Code-0.1.0-android.apk",
    ]);
    NodeAssert.equal(
      await NodeFSP.readFile(NodePath.join(dest, "Y3-Code-0.1.0-android.apk"), "utf8"),
      "mock signed apk",
    );
    NodeAssert.deepEqual(
      JSON.parse(await NodeFSP.readFile(NodePath.join(dest, "BUILD.json"), "utf8")),
      {
        target: "android",
        version: "0.1.0",
        revision: "b".repeat(40),
        signingPolicy: "oss",
        signing: {
          scheme: "android-release-keystore",
          osTrusted: false,
          certSha256: cert,
          versionCode: 1000001000,
        },
      },
    );
  },
);
