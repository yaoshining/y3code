import { botAvatarResource } from "@t3tools/client-runtime/state/assets";
import type { BotAvatar as Avatar } from "@t3tools/contracts/y3Bots";
import type { BotAvatarAssetResource } from "@t3tools/contracts/assets";
import type { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { useState } from "react";
import {
  useAssetUrlRefresh,
  useAssetUrlState,
  useShownImageAssetUrlState,
} from "../assets/assetUrls";
import { ProjectIconGlyph } from "../components/ProjectFavicon";
import { cn } from "../lib/utils";
import { PROJECT_ICON_COLORS } from "../projectIconColors";

export function BotAvatar({
  avatar,
  environmentId,
  botId = null,
  proposalId,
  unread = false,
  large = false,
}: {
  avatar: Avatar;
  environmentId: EnvironmentId;
  botId?: BotId | null;
  proposalId?: BotAvatarProposalId;
  unread?: boolean;
  large?: boolean;
}) {
  const gt = useGT();
  const resource =
    avatar.kind === "image" ? botAvatarResource(botId, avatar.assetId, proposalId) : null;
  const legacyTint = "value" in avatar ? (avatar.color ?? avatar.value) : null;
  const legacyColor = PROJECT_ICON_COLORS.find(({ value }) => value === legacyTint);
  const hexTint =
    legacyTint && /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(legacyTint)
      ? legacyTint
      : undefined;
  return (
    <span
      className={cn(
        "relative grid shrink-0 place-items-center rounded-xl border border-primary/25 bg-primary/10 text-primary",
        large ? "size-16 text-3xl" : "size-9",
      )}
    >
      {resource ? (
        <BotAvatarImage
          key={JSON.stringify([environmentId, resource])}
          environmentId={environmentId}
          resource={resource}
        />
      ) : avatar.kind === "emoji" ? (
        <span aria-hidden>{"emoji" in avatar ? avatar.emoji : avatar.value}</span>
      ) : avatar.kind === "lucide" || avatar.kind === "monogram" ? (
        <ProjectIconGlyph icon={avatar} className={large ? "size-8" : "size-5"} />
      ) : avatar.kind === "icon" && "value" in avatar && avatar.value !== "bot" ? (
        <ProjectIconGlyph
          icon={{
            kind: "lucide",
            name: avatar.value,
            color: legacyColor ? legacyColor.value : "violet",
          }}
          className={large ? "size-8" : "size-5"}
        />
      ) : (
        <BotIcon
          aria-hidden
          className={cn(large ? "size-8" : "size-5", legacyColor?.className)}
          style={hexTint ? { color: hexTint } : undefined}
        />
      )}
      {unread && (
        <span
          role="img"
          aria-label={gt`Unread`}
          className="absolute -end-0.5 -top-0.5 size-2.5 rounded-full border-2 border-sidebar bg-primary stock-dark:bg-(--silk-violet)"
        />
      )}
    </span>
  );
}

function BotAvatarImage({
  resource,
  environmentId,
}: {
  resource: BotAvatarAssetResource;
  environmentId: EnvironmentId;
}) {
  const resolved = useAssetUrlState(environmentId, resource);
  const shown = useShownImageAssetUrlState(environmentId, resource, resolved);
  const refresh = useAssetUrlRefresh(environmentId, resource);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);
  const url = shown._tag === "Success" ? shown.url : null;
  return url && failedUrl !== url ? (
    <img
      src={url}
      alt=""
      className="size-full rounded-[inherit] object-cover"
      onError={() => {
        setFailedUrl(url);
        if (retried) return;
        setRetried(true);
        void refresh().catch(() => null);
      }}
    />
  ) : (
    <BotIcon aria-hidden className="size-3/5" />
  );
}
