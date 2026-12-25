import {
  ProjectIconColor,
  type BotAvatarCapabilities,
  type BotAvatarCreativeInput,
  type BotAvatarProposalId,
  type BotImageGenConfig,
} from "@t3tools/contracts";
import { msg } from "gt-react";

export const imageSourceLabels = {
  builtin_local: msg("Built-in local generation"),
  harness: msg("Image-capable harness and model"),
  custom_api: msg("Custom API"),
} satisfies Record<BotImageGenConfig["mode"], string>;

const localMotifs = ["geometric", "robot", "mascot", "emblem"] as const;

export function localAvatarVariation(
  source: BotImageGenConfig["mode"],
  previous: BotAvatarProposalId | undefined,
): Pick<BotAvatarCreativeInput, "palette" | "motif"> {
  if (source !== "builtin_local" || previous === undefined) return {};
  // Local rendering is deterministic for the same prompt. Vary its procedural controls
  // without changing the user's prompt or the explicitly selected source.
  const colors = ProjectIconColor.literals;
  const seed = [...previous].reduce(
    (value, character) => (Math.imul(value, 31) + character.charCodeAt(0)) >>> 0,
    0,
  );
  const palette = colors[seed % colors.length];
  const motif = localMotifs[Math.floor(seed / colors.length) % localMotifs.length];
  return {
    ...(palette === undefined ? {} : { palette }),
    ...(motif === undefined ? {} : { motif }),
  };
}

export function harnessKey(selection: NonNullable<BotImageGenConfig["harnessSelection"]>) {
  return JSON.stringify([selection.providerInstanceId, selection.model]);
}

export function isImageSourceReady(
  source: BotImageGenConfig["mode"],
  capabilities: BotAvatarCapabilities | null,
) {
  if (source === "builtin_local") return true;
  if (!capabilities || capabilities.imageGenConfig.mode !== source) return false;
  if (source === "custom_api") return capabilities.imageGenConfig.customApi !== undefined;
  const configured = capabilities.imageGenConfig.harnessSelection;
  return (
    configured !== undefined &&
    capabilities.harnesses.some((item) => harnessKey(item) === harnessKey(configured))
  );
}
