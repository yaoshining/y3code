import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

export const REPOSITORY = "yaoshining/y3code";

export const TARGETS = [
  ["mac-arm64", "macos-26", "mac", "dmg", "arm64", "aarch64-apple-darwin", "dmg"],
  ["mac-x64", "macos-26-intel", "mac", "dmg", "x64", "x86_64-apple-darwin", "dmg"],
  ["windows-arm64", "windows-11-arm", "win", "nsis", "arm64", "aarch64-pc-windows-msvc", "exe"],
  ["windows-x64", "windows-2025", "win", "nsis", "x64", "x86_64-pc-windows-msvc", "exe"],
  [
    "linux-arm64",
    "ubuntu-24.04-arm",
    "linux",
    "AppImage",
    "arm64",
    "aarch64-unknown-linux-gnu",
    "AppImage",
  ],
  ["linux-x64", "ubuntu-24.04", "linux", "AppImage", "x64", "x86_64-unknown-linux-gnu", "AppImage"],
].map(([id, runner, platform, format, arch, rust, extension]) => ({
  id,
  runner,
  platform,
  format,
  arch,
  rust,
  extension,
}));

const NO_LEADING_ZERO = "(?:0|[1-9]\\d{0,5})";
const STABLE_TAG = new RegExp(
  "^v" + NO_LEADING_ZERO + "\\." + NO_LEADING_ZERO + "\\." + NO_LEADING_ZERO + "$",
);
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const RELEASE_EXT = /\.(?:dmg|zip|exe|AppImage|deb|apk|blockmap|yml)$/u;
const REQUIRED_PLATFORM_FILES = {
  "latest.yml": ["x64.exe", "arm64.exe"],
  "latest-mac.yml": ["x64.zip", "arm64.zip"],
  "latest-linux.yml": ["x86_64.AppImage"],
  "latest-linux-arm64.yml": ["arm64.AppImage"],
};

export function releaseIdentity({ tag, revision }) {
  if (!STABLE_TAG.test(tag)) throw new Error("A stable release tag must be vMAJOR.MINOR.PATCH.");
  if (!/^[a-f0-9]{40}$/u.test(revision)) throw new Error("A full source commit SHA is required.");
  return { tag, version: tag.slice(1), revision };
}

export function releaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/u);
  const start = lines.indexOf("## " + version);
  if (start === -1)
    throw new Error(
      "Add release notes for " + version + " to docs/operations/y3-release-notes.md.",
    );
  const next = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  const notes = lines
    .slice(start + 1, next === -1 ? undefined : next)
    .join("\n")
    .trim();
  if (!notes) throw new Error("Release notes must not be empty.");
  return notes + "\n";
}

export function releaseSigningPolicy(config, version) {
  const policy = config?.[version];
  if (policy !== "oss" && policy !== "trusted") {
    throw new Error("Declare oss or trusted signing policy for each exact release version.");
  }
  return policy;
}

export function signingEvidence(target, policy, evidence) {
  if (!["oss", "trusted"].includes(policy) || !evidence || typeof evidence !== "object") {
    throw new Error("Missing verified signing evidence for " + target);
  }
  const scheme = target.startsWith("mac-")
    ? policy === "oss"
      ? "macos-ad-hoc"
      : "macos-developer-id"
    : target.startsWith("windows-")
      ? policy === "oss"
        ? "windows-self-signed"
        : "windows-trusted-signing"
      : target.startsWith("linux-")
        ? "linux-no-platform-signature"
        : target === "android"
          ? "android-release-keystore"
          : undefined;
  if (!scheme || evidence.scheme !== scheme)
    throw new Error("Unexpected signing scheme for " + target);
  const trusted = scheme === "macos-developer-id" || scheme === "windows-trusted-signing";
  if (evidence.osTrusted !== trusted) throw new Error("Incorrect OS trust claim for " + target);
  if (target.startsWith("mac-") && evidence.notarized !== trusted) {
    throw new Error("Incorrect notarization claim for " + target);
  }
  if (target.startsWith("windows-") || target === "android") {
    if (!/^[a-f0-9]{64}$/u.test(evidence.certSha256)) {
      throw new Error("Missing verified certificate fingerprint for " + target);
    }
  }
  if (
    target === "android" &&
    (!Number.isSafeInteger(evidence.versionCode) ||
      evidence.versionCode < 1 ||
      evidence.versionCode > 2_100_000_000)
  ) {
    throw new Error("Invalid Android install version code.");
  }
  return {
    scheme,
    osTrusted: trusted,
    ...(target.startsWith("mac-") ? { notarized: trusted } : {}),
    ...(evidence.certSha256 ? { certSha256: evidence.certSha256 } : {}),
    ...(target === "android" ? { versionCode: evidence.versionCode } : {}),
  };
}

export function androidVersionCode(version, base) {
  if (!STABLE_TAG.test("v" + version) || !/^[1-9]\d{0,9}$/u.test(base)) {
    throw new Error("A stable version and positive Android versionCode base are required.");
  }
  const [major, minor, patch] = version.split(".").map(Number);
  const code = Number(base) + major * 1_000_000 + minor * 1_000 + patch;
  if (minor > 999 || patch > 999 || code > 2_100_000_000) {
    throw new Error("Android versionCode exceeds its monotonic or Play bounds.");
  }
  return code;
}

export function parseAndroidSigningCertificate(output) {
  if (/certificate DN:.*CN=Android Debug/i.test(output)) {
    throw new Error("Debug certificates may not sign formal releases.");
  }
  const hashes = new Set();
  for (const line of output.split(/\r?\n/u)) {
    const match =
      /^(?:Signer #\d+|V[123][^:]*Signer):? certificate SHA-256 digest: ([a-fA-F0-9]{64})$/u.exec(
        line,
      );
    if (match) hashes.add(match[1].toLowerCase());
  }
  if (hashes.size !== 1)
    throw new Error("Expected exactly one Android signing certificate digest.");
  return [...hashes][0];
}

// Electron-builder expands the published AppImage x64 architecture to
// x86_64; arm64 stays arm64. Published AppImages intentionally have no version
// in their name for in-place updates. The release tag, BUILD.json and updater
// feed still independently bind their source version.
function installerName(id, extension, version) {
  const arch = id === "android" ? id : id.split("-")[1];
  const artifactArch = extension === "AppImage" && arch === "x64" ? "x86_64" : arch;
  return (
    "Y3-Code-" + (extension === "AppImage" ? "" : version + "-") + artifactArch + "." + extension
  );
}

async function assetFiles(dir) {
  const entries = await NodeFSP.readdir(dir, { withFileTypes: true });
  if (!entries.length || entries.some((entry) => !entry.isFile() || !SAFE_NAME.test(entry.name))) {
    throw new Error("Empty artifact directory or invalid asset file: " + dir);
  }
  return entries.map((entry) => entry.name).sort();
}

export async function collectAssets(input, output, identity) {
  const expected = [...TARGETS, { id: "android", extension: "apk" }];
  const seen = new Set();
  const signing = {};
  await NodeFSP.mkdir(output);
  for (const { id, extension } of expected) {
    const dir = NodePath.join(input, "y3-release-" + id);
    const metadata = JSON.parse(await NodeFSP.readFile(NodePath.join(dir, "BUILD.json"), "utf8"));
    if (
      metadata.target !== id ||
      metadata.version !== identity.version ||
      metadata.revision !== identity.revision ||
      metadata.signingPolicy !== identity.signingPolicy
    ) {
      throw new Error("Unexpected build provenance for " + id);
    }
    signing[id] = signingEvidence(id, identity.signingPolicy, metadata.signing);
    if (
      id === "android" &&
      signing[id].versionCode !== androidVersionCode(identity.version, "1000000000")
    ) {
      throw new Error(
        "Android signing evidence must include the exact fixed-baseline versionCode.",
      );
    }
    const files = (await assetFiles(dir)).filter((file) => file !== "BUILD.json");
    const canonical = installerName(id, extension, identity.version);
    const installers = files.filter((file) => file.endsWith("." + extension));
    if (installers.length !== 1 || installers[0] !== canonical) {
      throw new Error("Expected one canonical installer for " + id);
    }
    for (const file of files) {
      if (
        !RELEASE_EXT.test(file) ||
        seen.has(file) ||
        !(await NodeFSP.stat(NodePath.join(dir, file))).size
      ) {
        throw new Error("Invalid, empty or duplicate release asset: " + file);
      }
      seen.add(file);
      await NodeFSP.copyFile(NodePath.join(dir, file), NodePath.join(output, file));
    }
  }
  if (
    identity.signingPolicy === "oss" &&
    signing["windows-x64"].certSha256 !== signing["windows-arm64"].certSha256
  ) {
    throw new Error("Windows architectures must use the same Y3 publisher certificate.");
  }
  // Keep provenance outside the asset directory until the release manifest is written.
  await NodeFSP.writeFile(output + ".signing.json", JSON.stringify(signing));
}

async function sha256(path) {
  const hash = NodeCrypto.createHash("sha256");
  for await (const data of NodeFS.createReadStream(path)) hash.update(data);
  return hash.digest("hex");
}

export async function writeManifest(dir, identity, { notesMarkdown, publishedAt }) {
  const files = await assetFiles(dir);
  // Reuse the updater merge parser so the release gate validates actual file
  // references and bytes, not just a plausible version string.
  const { parseUpdateManifest } = await import("../../scripts/lib/update-manifest.ts");
  for (const [file, required] of Object.entries(REQUIRED_PLATFORM_FILES)) {
    if (!files.includes(file)) throw new Error("Missing required updater feed: " + file);
    const raw = await NodeFSP.readFile(NodePath.join(dir, file), "utf8");
    const manifest = parseUpdateManifest(raw, file, "Y3");
    if (manifest.version !== identity.version)
      throw new Error("Incorrect updater version in " + file);
    for (const item of manifest.files) {
      const name = item.url;
      if (!SAFE_NAME.test(name) || !files.includes(name))
        throw new Error("Missing updater asset: " + name);
      const assetPath = NodePath.join(dir, name);
      const sha = NodeCrypto.createHash("sha512");
      for await (const data of NodeFS.createReadStream(assetPath)) sha.update(data);
      if (
        item.sha512 !== sha.digest("base64") ||
        item.size !== (await NodeFSP.stat(assetPath)).size
      ) {
        throw new Error("Updater digest or size mismatch: " + name);
      }
      if (name.endsWith(".AppImage") && item.blockMapSize !== undefined) {
        // electron-builder embeds the block map before a 4-byte big-endian length footer.
        if (!Number.isSafeInteger(item.size) || item.blockMapSize > item.size - 4) {
          throw new Error("Updater AppImage block map size exceeds available bytes: " + name);
        }
        const handle = await NodeFSP.open(assetPath, "r");
        try {
          const footer = Buffer.alloc(4);
          const { bytesRead } = await handle.read(
            footer,
            0,
            footer.length,
            item.size - footer.length,
          );
          if (bytesRead !== footer.length || footer.readUInt32BE(0) !== item.blockMapSize) {
            throw new Error("Updater AppImage block map footer mismatch: " + name);
          }
        } finally {
          await handle.close();
        }
      }
    }
    for (const suffix of required) {
      if (!manifest.files.some(({ url }) => url.endsWith("-" + suffix))) {
        throw new Error("Missing updater architecture: " + suffix + " in " + file);
      }
    }
  }
  const releaseUrl = "https://github.com/" + REPOSITORY + "/releases/tag/" + identity.tag;
  const download = "https://github.com/" + REPOSITORY + "/releases/download/" + identity.tag + "/";
  const installed = new Set();
  const assets = [];
  for (const name of files) {
    if (!RELEASE_EXT.test(name)) throw new Error("Unexpected assets: " + name);
    const target = TARGETS.find(
      ({ id, extension }) => name === installerName(id, extension, identity.version),
    )?.id;
    if (target && installed.has(target)) throw new Error("Duplicate installer for " + target);
    if (target) installed.add(target);
    assets.push({
      name,
      url: download + name,
      sha256: await sha256(NodePath.join(dir, name)),
      ...(target ? { target } : {}),
    });
  }
  if (
    installed.size !== TARGETS.length ||
    assets.filter(({ name }) => name.endsWith(".apk")).length !== 1
  ) {
    throw new Error("Incomplete installer matrix.");
  }
  const signingRaw = JSON.parse(await NodeFSP.readFile(dir + ".signing.json", "utf8"));
  const signing = Object.fromEntries(
    [...TARGETS.map(({ id }) => id), "android"].map((id) => [
      id,
      signingEvidence(id, identity.signingPolicy, signingRaw[id]),
    ]),
  );
  if (signing.android.versionCode !== androidVersionCode(identity.version, "1000000000")) {
    throw new Error("Unexpected Android versionCode in release manifest.");
  }
  const metadata = {
    schemaVersion: 1,
    signingPolicy: identity.signingPolicy,
    signing,
    ...identity,
    publishedAt,
    releaseUrl,
    notesMarkdown,
    assets,
  };
  await NodeFSP.writeFile(
    NodePath.join(dir, "version.json"),
    JSON.stringify(metadata, null, 2) + "\n",
  );
  const sums = [
    ...assets,
    { name: "version.json", sha256: await sha256(NodePath.join(dir, "version.json")) },
  ];
  await NodeFSP.writeFile(
    NodePath.join(dir, "SHA256SUMS"),
    sums.map(({ sha256: hash, name }) => hash + "  " + name + "\n").join(""),
  );
  return metadata;
}

async function cli() {
  const [action, ...args] = process.argv.slice(2);
  if (action === "android-version-code") {
    console.log(androidVersionCode(...args));
    return;
  }
  if (action === "android-cert") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    console.log(parseAndroidSigningCertificate(Buffer.concat(chunks).toString("utf8")));
    return;
  }
  const identity = releaseIdentity({
    tag: process.env.RELEASE_TAG,
    revision: process.env.RELEASE_REVISION,
  });
  identity.signingPolicy = releaseSigningPolicy(
    JSON.parse(await NodeFSP.readFile("docs/operations/y3-release-signing.json", "utf8")),
    identity.version,
  );
  if (action === "collect") {
    await collectAssets(args[0], args[1], identity);
    return;
  }
  const notes = releaseNotes(
    await NodeFSP.readFile("docs/operations/y3-release-notes.md", "utf8"),
    identity.version,
  );
  if (action === "plan") {
    console.log("version=" + identity.version);
    console.log("revision=" + identity.revision);
    console.log("matrix=" + JSON.stringify({ include: TARGETS }));
    console.log("signing_policy=" + identity.signingPolicy);
    return;
  }
  if (action === "manifest") {
    await writeManifest(args[0], identity, {
      notesMarkdown: notes,
      publishedAt: new Date().toISOString(),
    });
    await NodeFSP.writeFile("release-notes.md", notes);
    return;
  }
  throw new Error("Unknown release command: " + action);
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) await cli();
