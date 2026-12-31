import { BotAvatar, type BotUploadAvatarImageInput } from "@t3tools/contracts/y3Bots";
import type { ProjectIconColor } from "@t3tools/contracts/project";
import * as Schema from "effect/Schema";

export const DEFAULT_BOT_AVATAR = { kind: "lucide", name: "bot", color: "violet" } as const;

export function sameBotAvatar(a: BotAvatar, b: BotAvatar): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "emoji" && b.kind === "emoji") {
    return ("emoji" in a ? a.emoji : a.value) === ("emoji" in b ? b.emoji : b.value);
  }
  if ("value" in a && "value" in b) return a.value === b.value && a.color === b.color;
  if (a.kind === "lucide" && b.kind === "lucide") return a.name === b.name && a.color === b.color;
  if (a.kind === "monogram" && b.kind === "monogram")
    return a.text === b.text && a.color === b.color;
  return a.kind === "image" && b.kind === "image" && a.assetId === b.assetId;
}

const isBotAvatar = Schema.is(BotAvatar);

export function botAvatarEmoji(value: string): string | null {
  const emoji = value.trim();
  return isBotAvatar({ kind: "emoji", emoji }) ? emoji : null;
}

export function botAvatarMonogram(value: string, color: ProjectIconColor): BotAvatar | null {
  const draft = {
    kind: "monogram",
    text: value.normalize("NFKC").trim().toUpperCase(),
    color,
  } as const;
  return isBotAvatar(draft) ? draft : null;
}

export function avatarUploadMimeType(type: string): BotUploadAvatarImageInput["mimeType"] | null {
  const mime = type.split(";", 1)[0];
  return mime === "image/png" || mime === "image/webp" || mime === "image/jpeg" ? mime : null;
}

export async function avatarUploadBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let raw = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    raw += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(raw);
}
