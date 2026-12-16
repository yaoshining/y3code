import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import { readProjectConfigAtRef, T3ProjectFileFromJson } from "./t3ProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(T3ProjectFileFromJson);

it.effect("does not use a readable legacy config when the preferred Git blob cannot be read", () =>
  Effect.gen(function* () {
    const unreadable = { exitCode: 128, stdout: "", stdoutTruncated: false };
    const result = yield* readProjectConfigAtRef("HEAD", ([command, object]) => {
      if (command === "ls-tree") {
        return Effect.succeed({
          exitCode: 0,
          stdout: "t3.json\0y3.json\0",
          stdoutTruncated: false,
        });
      }
      if (object === "HEAD:y3.json") return Effect.succeed(unreadable);
      return Effect.succeed({
        exitCode: 0,
        stdout: '{"worktreeSubmodules":"none"}',
        stdoutTruncated: false,
      });
    });
    expect(result).toEqual(unreadable);
  }),
);

describe("T3ProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", "stopOnSettle": true, },
      ],
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev", stopOnSettle: true });
  });
});
