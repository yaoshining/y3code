import { BotId } from "@t3tools/contracts/botIds";
import { BotMemoryRevisionId, MAX_BOT_MEMORY_FILE_BYTES } from "@t3tools/contracts/y3Bots";
import { describe, expect, it } from "vite-plus/test";
import {
  buildBotMemoryContext,
  diffBotMemoryRevisions,
  isBotMemoryPath,
  validateBotMemoryContent,
  validateBotMemoryPath,
} from "./memory.ts";

const directory = { root: "directory", topics: "directory", file: "file" } as const;
const botId = BotId.make("owner-bot");
const revisionId = BotMemoryRevisionId.make("r1");

describe("Bot memory boundaries", () => {
  it("accepts only canonical paths and rejects symlinks at every Bot-owned level", () => {
    for (const path of [
      "../SOUL.md",
      "/SOUL.md",
      "topics/../MEMORY.md",
      "topics\\notes.md",
      "topics/%2e%2e.md",
      "SOUL.md\n",
      "topics/my-slug.md\n",
      "topics/Nested.md",
      "topics/dir/notes.md",
    ]) {
      expect(isBotMemoryPath(path), path).toBe(false);
    }
    expect(validateBotMemoryPath("topics/my-slug.md", directory)).toEqual({
      ok: true,
      path: "topics/my-slug.md",
      exists: true,
    });
    for (const field of ["root", "topics", "file"] as const) {
      expect(
        validateBotMemoryPath("topics/my-slug.md", { ...directory, [field]: "symlink" }),
      ).toEqual({ ok: false, reason: "symlink" });
    }
    expect(validateBotMemoryPath("SOUL.md", { ...directory, file: "other" })).toEqual({
      ok: false,
      reason: "invalid_file_type",
    });
  });

  it("blocks recognizable credentials and enforces UTF-8 size rather than code units", () => {
    expect(validateBotMemoryContent("界".repeat(MAX_BOT_MEMORY_FILE_BYTES / 2))).toEqual({
      ok: false,
      reason: "too_large",
    });
    expect(validateBotMemoryContent(`secret: ghp_${"A".repeat(36)}`)).toEqual({
      ok: false,
      reason: "secret_like_content",
    });
    expect(validateBotMemoryContent("界🙂")).toEqual({ ok: true, sizeBytes: 7 });
  });

  it("selects only current Bot revisions and relevant topics in priority order", () => {
    const local = { botId, revisionId };
    const context = buildBotMemoryContext({
      botId,
      query: "deploy Redis changes",
      files: [
        { ...local, botId: BotId.make("other-bot"), path: "SOUL.md", content: "foreign" },
        { ...local, path: "topics/unrelated.md", content: "irrelevant" },
        { ...local, path: "topics/deploy.md", content: "general deployment" },
        { ...local, path: "topics/redis-deploy.md", content: "redis deployment" },
        { ...local, path: "MEMORY.md", content: "local memory" },
        { ...local, path: "SOUL.md", content: "local soul" },
      ],
    });
    expect(context.sources.map((source) => source.path)).toEqual([
      "SOUL.md",
      "MEMORY.md",
      "topics/redis-deploy.md",
      "topics/deploy.md",
    ]);
    expect(context.content).toContain('[SOUL.md @ "r1"]\nlocal soul');
    expect(context.content).not.toMatch(/foreign|irrelevant/);
  });

  it("includes headers in both limits and never splits a multibyte code point", () => {
    const input = {
      botId,
      files: [{ botId, revisionId, path: "SOUL.md", content: "🙂".repeat(100) }],
    } as const;
    const byteBound = buildBotMemoryContext({ ...input, maxBytes: 29, maxChars: 50 });
    expect(new TextEncoder().encode(byteBound.content).length).toBeLessThanOrEqual(29);
    expect(byteBound.content).toMatch(/🙂$/u);
    expect(byteBound.sources).toEqual([{ path: "SOUL.md", revisionId, truncated: true }]);
    const charBound = buildBotMemoryContext({ ...input, maxBytes: 120, maxChars: 21 });
    expect(charBound.content.length).toBeLessThanOrEqual(21);
    expect(charBound.content).toMatch(/🙂$/u);
  });

  it("compares revisions without losing line endings or the last line", () => {
    expect(diffBotMemoryRevisions("same\nold\nkeep", "same\nnew\nkeep")).toEqual([
      { kind: "equal", text: "same\n" },
      { kind: "removed", text: "old\n" },
      { kind: "added", text: "new\n" },
      { kind: "equal", text: "keep" },
    ]);
    expect(diffBotMemoryRevisions("note", "note\n")).toEqual([
      { kind: "removed", text: "note" },
      { kind: "added", text: "note\n" },
    ]);
  });
});
