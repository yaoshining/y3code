import type { BotAvatar } from "@t3tools/contracts/y3Bots";
import type { ProjectIconOverride } from "@t3tools/contracts/project";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";
import {
  initialProjectIconDraft,
  ProjectIconPicker,
  projectIconFromDraft,
} from "../components/settings/ProjectIconPickerDialog";
import { PROJECT_ICON_COLORS } from "../projectIconColors";
import { botAvatarMonogram, DEFAULT_BOT_AVATAR } from "./botAvatar.logic";

function toProjectIcon(avatar: BotAvatar): ProjectIconOverride | null {
  if (avatar.kind === "image") return null;
  if (!("value" in avatar)) return avatar;
  if (avatar.kind === "emoji") return { kind: "emoji", emoji: avatar.value };
  const color =
    PROJECT_ICON_COLORS.find(({ value }) => value === (avatar.color ?? avatar.value))?.value ??
    DEFAULT_BOT_AVATAR.color;
  return { kind: "lucide", name: avatar.kind === "icon" ? avatar.value : "bot", color };
}

export function BotAvatarPickerContent({
  avatar,
  name,
  mode,
  validateEmoji,
  onDraftChange,
  onModeChange,
  onEnter,
  preview,
  upload,
  generate,
}: {
  avatar: BotAvatar;
  name: string;
  mode: string | null;
  validateEmoji: (value: string) => string | null;
  onDraftChange: (value: BotAvatar | null) => void;
  onModeChange: (value: string | null) => void;
  onEnter: () => void;
  preview: ReactNode;
  upload: ReactNode;
  generate: ReactNode;
}) {
  const gt = useGT();
  const current = toProjectIcon(avatar);
  const [draft, setDraft] = useState(() =>
    initialProjectIconDraft(current ?? DEFAULT_BOT_AVATAR, name),
  );
  return (
    <ProjectIconPicker
      draft={draft}
      savedIcon={current?.kind === "lucide" ? current.name : null}
      validateEmoji={validateEmoji}
      validateMonogram={(value) => botAvatarMonogram(value, draft.color) !== null}
      preview={preview}
      onEnter={onEnter}
      onDraftChange={(next) => {
        setDraft(next);
        if (next.mode === "emoji") {
          const emoji = validateEmoji(next.emoji);
          onDraftChange(emoji ? { kind: "emoji", emoji } : null);
        } else if (next.mode === "monogram") {
          onDraftChange(botAvatarMonogram(next.letters, next.color));
        } else onDraftChange(projectIconFromDraft(next));
      }}
      extraModes={{
        value: mode,
        choices: [
          { value: "upload", label: gt`Upload` },
          { value: "ai", label: gt`AI generation` },
        ],
        onChange: onModeChange,
        content: mode === "upload" ? upload : generate,
      }}
    />
  );
}
