import { assert, describe, it } from "@effect/vitest";

import {
  mergePlatformUpdateManifests,
  parsePlatformUpdateManifest,
  serializePlatformUpdateManifest,
} from "./merge-update-manifests.ts";

describe("merge-update-manifests", () => {
  it("merges arm64 and x64 macOS update manifests into one multi-arch manifest", () => {
    const arm64 = parsePlatformUpdateManifest(
      "mac",
      `version: 0.0.4
files:
  - url: T3-Code-0.0.4-arm64.zip
    sha512: arm64zip
    size: 125621344
  - url: T3-Code-0.0.4-arm64.dmg
    sha512: arm64dmg
    size: 131754935
    blockMapSize: 283709
path: T3-Code-0.0.4-arm64.zip
sha512: arm64zip
releaseDate: '2026-03-07T10:32:14.587Z'
`,
      "latest-mac.yml",
    );

    const x64 = parsePlatformUpdateManifest(
      "mac",
      `version: 0.0.4
files:
  - url: T3-Code-0.0.4-x64.zip
    sha512: x64zip
    size: 132000112
  - url: T3-Code-0.0.4-x64.dmg
    sha512: x64dmg
    size: 138148807
path: T3-Code-0.0.4-x64.zip
sha512: x64zip
releaseDate: '2026-03-07T10:36:07.540Z'
`,
      "latest-mac-x64.yml",
    );

    const merged = mergePlatformUpdateManifests("mac", arm64, x64);

    assert.equal(merged.version, "0.0.4");
    assert.equal(merged.releaseDate, "2026-03-07T10:36:07.540Z");
    assert.deepStrictEqual(
      merged.files.map((file) => file.url),
      [
        "T3-Code-0.0.4-arm64.zip",
        "T3-Code-0.0.4-arm64.dmg",
        "T3-Code-0.0.4-x64.zip",
        "T3-Code-0.0.4-x64.dmg",
      ],
    );

    const serialized = serializePlatformUpdateManifest("mac", merged);
    assert.ok(!serialized.includes("path:"));
    assert.equal((serialized.match(/- url:/g) ?? []).length, 4);
    assert.include(serialized, "    blockMapSize: 283709");
    assert.deepStrictEqual(parsePlatformUpdateManifest("mac", serialized, "merged.yml"), merged);
    assert.deepStrictEqual(mergePlatformUpdateManifests("mac", arm64, arm64), arm64);
    for (const value of ["0", "131754936", "9007199254740992", "-1", "1.5"] as const) {
      assert.throws(() =>
        parsePlatformUpdateManifest(
          "mac",
          serialized.replace("blockMapSize: 283709", `blockMapSize: ${value}`),
          "invalid.yml",
        ),
      );
    }
    assert.throws(() =>
      parsePlatformUpdateManifest(
        "mac",
        serialized.replace("blockMapSize: 283709", "unexpectedField: 283709"),
        "invalid.yml",
      ),
    );
    for (const field of ["blockMapSize: 283710", ""] as const) {
      const conflicting = parsePlatformUpdateManifest(
        "mac",
        serialized.replace("    blockMapSize: 283709", `    ${field}`),
        "conflict.yml",
      );
      assert.throws(
        () => mergePlatformUpdateManifests("mac", merged, conflicting),
        /conflicting file entry/,
      );
    }
  });

  it("rejects mismatched manifest versions", () => {
    const primary = parsePlatformUpdateManifest(
      "win",
      `version: 0.0.4
files:
  - url: T3-Code-0.0.4-arm64.exe
    sha512: arm64exe
    size: 1
releaseDate: '2026-03-07T10:32:14.587Z'
`,
      "latest-win-arm64.yml",
    );

    const secondary = parsePlatformUpdateManifest(
      "win",
      `version: 0.0.5
files:
  - url: T3-Code-0.0.5-x64.exe
    sha512: x64exe
    size: 1
releaseDate: '2026-03-07T10:36:07.540Z'
`,
      "latest-win-x64.yml",
    );

    assert.throws(
      () => mergePlatformUpdateManifests("win", primary, secondary),
      /different versions/,
    );
  });
});
