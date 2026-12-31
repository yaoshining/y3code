import {
  BotMemoryPath,
  MAX_BOT_MEMORY_FILE_BYTES,
  type BotMemoryKind,
  type BotMemoryRevisionId,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import { diffLines } from "diff";
import * as Schema from "effect/Schema";

export const isBotMemoryPath = Schema.is(BotMemoryPath);

export function botMemoryKind(path: BotMemoryPath): BotMemoryKind {
  return path === "SOUL.md" ? "soul" : path === "MEMORY.md" ? "memory" : "topic";
}

type BotMemoryEntryKind = "directory" | "file" | "missing" | "symlink" | "other";

export interface BotMemoryPathEntries {
  readonly root: BotMemoryEntryKind;
  readonly topics?: BotMemoryEntryKind;
  readonly file: BotMemoryEntryKind;
}

export function validateBotMemoryPath(path: string, entries: BotMemoryPathEntries) {
  if (!isBotMemoryPath(path)) return { ok: false, reason: "invalid_path" } as const;
  const topic = botMemoryKind(path) === "topic";
  if (
    entries.root === "symlink" ||
    entries.file === "symlink" ||
    (topic && entries.topics === "symlink")
  ) {
    return { ok: false, reason: "symlink" } as const;
  }
  if (
    entries.root !== "directory" ||
    (topic && entries.topics !== "directory") ||
    (entries.file !== "file" && entries.file !== "missing")
  ) {
    return { ok: false, reason: "invalid_file_type" } as const;
  }
  return { ok: true, path, exists: entries.file === "file" } as const;
}

const encoder = new TextEncoder();
const secretLike =
  /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{35,}|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[A-Z0-9]{16})\b/;

export function validateBotMemoryContent(content: string) {
  if (content.length > MAX_BOT_MEMORY_FILE_BYTES)
    return { ok: false, reason: "too_large" } as const;
  const sizeBytes = encoder.encode(content).length;
  if (sizeBytes > MAX_BOT_MEMORY_FILE_BYTES) return { ok: false, reason: "too_large" } as const;
  if (secretLike.test(content)) return { ok: false, reason: "secret_like_content" } as const;
  return { ok: true, sizeBytes } as const;
}

interface BotMemoryContextFile {
  readonly botId: BotId;
  readonly path: BotMemoryPath;
  readonly revisionId: BotMemoryRevisionId;
  readonly content: string;
}

interface BotMemoryContextInput {
  readonly botId: BotId;
  readonly files: readonly BotMemoryContextFile[];
  readonly query?: string;
  readonly maxBytes?: number;
  readonly maxChars?: number;
}

const MAX_CONTEXT_BYTES = 16 * 1024;
const MAX_CONTEXT_CHARS = 8 * 1024;
const MAX_CONTEXT_TOPICS = 3;

function boundedBudget(requested: number | undefined, maximum: number) {
  if (requested === undefined) return maximum;
  return Number.isFinite(requested) ? Math.max(0, Math.min(maximum, Math.floor(requested))) : 0;
}

function textPrefix(value: string, maxChars: number, maxBytes: number) {
  let chars = 0;
  let bytes = 0;
  for (const codePoint of value) {
    const code = codePoint.codePointAt(0) ?? 0;
    const size = code <= 0x7f ? 1 : code <= 0x7ff ? 2 : code <= 0xffff ? 3 : 4;
    if (chars + codePoint.length > maxChars || bytes + size > maxBytes) break;
    chars += codePoint.length;
    bytes += size;
  }
  return { text: value.slice(0, chars), bytes, truncated: chars < value.length };
}

export function buildBotMemoryContext(input: BotMemoryContextInput) {
  const files = new Map<BotMemoryPath, BotMemoryContextFile>();
  for (const file of input.files) {
    if (file.botId === input.botId && isBotMemoryPath(file.path) && !files.has(file.path)) {
      files.set(file.path, file);
    }
  }
  const queryWords = new Set(input.query?.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const topics = [...files.values()]
    .flatMap((file) => {
      if (botMemoryKind(file.path) !== "topic") return [];
      const words = new Set(file.path.slice("topics/".length, -".md".length).split("-"));
      const score = [...words].filter((word) => queryWords.has(word)).length;
      return score > 0 ? [{ file, score }] : [];
    })
    .sort((left, right) => right.score - left.score || (left.file.path < right.file.path ? -1 : 1));
  const ordered = [
    files.get("SOUL.md"),
    files.get("MEMORY.md"),
    ...topics.slice(0, MAX_CONTEXT_TOPICS).map(({ file }) => file),
  ];
  let charsLeft = boundedBudget(input.maxChars, MAX_CONTEXT_CHARS);
  let bytesLeft = boundedBudget(input.maxBytes, MAX_CONTEXT_BYTES);
  let content = "";
  const sources: { path: BotMemoryPath; revisionId: BotMemoryRevisionId; truncated: boolean }[] =
    [];
  for (const file of ordered) {
    if (!file || !validateBotMemoryContent(file.content).ok) continue;
    const header = `${content ? "\n\n" : ""}[${file.path} @ ${JSON.stringify(file.revisionId)}]\n`;
    const headerBytes = encoder.encode(header).length;
    if (header.length >= charsLeft || headerBytes >= bytesLeft) continue;
    const reserveMemory = file.path === "SOUL.md" && files.has("MEMORY.md");
    const charBudget = (reserveMemory ? Math.ceil(charsLeft / 2) : charsLeft) - header.length;
    const byteBudget = (reserveMemory ? Math.ceil(bytesLeft / 2) : bytesLeft) - headerBytes;
    const prefix = textPrefix(file.content, charBudget, byteBudget);
    if (prefix.text === "" && file.content !== "") continue;
    content += header + prefix.text;
    charsLeft -= header.length + prefix.text.length;
    bytesLeft -= headerBytes + prefix.bytes;
    sources.push({ path: file.path, revisionId: file.revisionId, truncated: prefix.truncated });
  }
  return { content, sources };
}

export interface BotMemoryDiffHunk {
  readonly kind: "equal" | "added" | "removed";
  readonly text: string;
}

export function diffBotMemoryRevisions(
  before: string,
  after: string,
): readonly BotMemoryDiffHunk[] {
  const changes = diffLines(before, after, { maxEditLength: 256 });
  if (!changes) {
    return [
      ...(before ? [{ kind: "removed" as const, text: before }] : []),
      ...(after ? [{ kind: "added" as const, text: after }] : []),
    ];
  }
  return changes.map(({ added, removed, value }) => ({
    kind: added ? "added" : removed ? "removed" : "equal",
    text: value,
  }));
}
