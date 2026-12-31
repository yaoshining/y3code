import { botAvatarResource } from "@t3tools/client-runtime/state/assets";
import { BOT_AVATAR_MAX_UPLOAD_BYTES } from "@t3tools/contracts/y3Bots";
import type { BotAvatarAssetId, BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import type { BotAvatarAssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { useAssetUrlRefresh } from "../assets/assetUrls";
import { useAtomCommand } from "../state/use-atom-command";
import { avatarUploadBase64, avatarUploadMimeType } from "./botAvatar.logic";
import { y3Bots } from "./state";

async function uploadPayload(blob: Blob) {
  const mimeType = avatarUploadMimeType(blob.type);
  if (!mimeType || !blob.size || blob.size > BOT_AVATAR_MAX_UPLOAD_BYTES) return null;
  const base64 = await avatarUploadBase64(blob).catch(() => null);
  return base64 === null ? null : { mimeType, base64 };
}

export function useBotAvatarUpload(environmentId: EnvironmentId) {
  const allowed = useAtomValue(y3Bots.uploadAvatarImage.permissionAtom(environmentId));
  const upload = useAtomCommand(y3Bots.uploadAvatarImage);
  return {
    allowed,
    save: async (blob: Blob) => {
      if (!allowed) return null;
      const payload = await uploadPayload(blob);
      if (!payload) return null;
      const result = await upload({
        environmentId,
        input: payload,
      });
      return result._tag === "Success"
        ? { kind: "image" as const, assetId: result.value.assetId }
        : null;
    },
  };
}

async function downloadAvatar(url: string | null): Promise<Blob | null> {
  if (!url) return null;
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  return response.ok ? response.blob() : null;
}

// The host only accepts uploaded or applied images in a normal form save. Copy a candidate
// into an upload without applying the proposal or changing the existing avatar.
export function useCopyBotAvatarCandidate(
  environmentId: EnvironmentId,
  candidate: {
    botId: BotId | null;
    assetId: BotAvatarAssetId;
    proposalId: BotAvatarProposalId;
  } | null,
) {
  return useCopyBotAvatarImage(
    environmentId,
    candidate === null
      ? null
      : botAvatarResource(candidate.botId, candidate.assetId, candidate.proposalId),
  );
}

export function useCopyBotAvatarImage(
  environmentId: EnvironmentId,
  resource: BotAvatarAssetResource | null,
) {
  const url = useAssetUrlRefresh(environmentId, resource);
  const upload = useBotAvatarUpload(environmentId);
  return {
    allowed: upload.allowed,
    copy: async () => {
      if (!upload.allowed || resource === null) return null;
      const blob = await url()
        .then(downloadAvatar)
        .catch(() => null);
      return blob === null ? null : upload.save(blob);
    },
  };
}
