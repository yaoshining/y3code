// oxlint-disable effecttsgo/node-builtin-import -- no-follow and exclusive file opens are not exposed by Effect FileSystem.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  BOT_AVATAR_MAX_UPLOAD_BYTES,
  type BotAvatar,
  Y3BotsError,
} from "@t3tools/contracts/y3Bots";
import { BotAvatarAssetId, type BotId } from "@t3tools/contracts/botIds";
import type { BotAvatarAssetResource } from "@t3tools/contracts/assets";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";

export type AvatarMime = "image/png" | "image/webp";
const isAvatarAssetId = Schema.is(BotAvatarAssetId);
type AvatarAsset = {
  readonly botId: BotId | null;
  readonly kind: "applied" | "candidate" | "upload" | "preset";
  readonly mimeType: AvatarMime;
  readonly filename: string;
  readonly sizeBytes: number;
};

export const avatarNotFound = () => new Y3BotsError({ code: "not_found" });
export const avatarStorageError = () => new Y3BotsError({ code: "internal" });

async function assetDirectory(baseDir: string, create: boolean) {
  const base = await NodeFSP.realpath(baseDir);
  const bots = NodePath.join(base, "bots");
  const assets = NodePath.join(bots, "_assets");
  for (const directory of [bots, assets]) {
    if (create) {
      await NodeFSP.mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    }
    if (
      !(await NodeFSP.lstat(directory)).isDirectory() ||
      (await NodeFSP.realpath(directory)) !== directory
    ) {
      throw new Error("Invalid Bot avatar directory");
    }
  }
  return assets;
}

export const persist = Effect.fn("BotAvatarAssets.persist")(function* (input: {
  assetId: BotAvatarAssetId;
  botId: BotId | null;
  kind: "upload" | "candidate";
  mimeType: AvatarMime;
  bytes: Uint8Array;
  createdAt: string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const config = yield* ServerConfig.ServerConfig;
  const name = filenameFor(input.assetId, input.mimeType);
  const directory = yield* Effect.tryPromise({
    try: () => assetDirectory(config.baseDir, true),
    catch: avatarStorageError,
  });
  const filename = NodePath.join(directory, name);
  yield* Effect.tryPromise({
    try: async () => {
      const handle = await NodeFSP.open(filename, "wx", 0o600);
      try {
        try {
          await handle.writeFile(input.bytes);
        } finally {
          await handle.close();
        }
      } catch (error) {
        await NodeFSP.unlink(filename).catch(() => undefined);
        throw error;
      }
    },
    catch: avatarStorageError,
  });
  yield* sql`INSERT INTO y3_bot_avatar_assets
    (asset_id, bot_id, kind, mime_type, filename, size_bytes, created_at)
    VALUES (${input.assetId}, ${input.botId}, ${input.kind}, ${input.mimeType}, ${name},
      ${input.bytes.byteLength}, ${input.createdAt})`.pipe(
    Effect.mapError(avatarStorageError),
    Effect.tapError(() => Effect.promise(() => NodeFSP.unlink(filename).catch(() => undefined))),
  );
  return input.assetId;
});

const filenameFor = (assetId: BotAvatarAssetId, mimeType: AvatarMime) =>
  `${assetId}.${mimeType === "image/webp" ? "webp" : "png"}`;

const find = Effect.fn("BotAvatarAssets.find")(function* (assetId: BotAvatarAssetId) {
  const sql = yield* SqlClient.SqlClient;
  const [asset] = yield* sql<AvatarAsset>`SELECT bot_id AS botId, kind, mime_type AS mimeType,
    filename, size_bytes AS sizeBytes FROM y3_bot_avatar_assets WHERE asset_id = ${assetId}`.pipe(
    Effect.mapError(avatarStorageError),
  );
  return asset;
});

export const removeFile = Effect.fn("BotAvatarAssets.removeFile")(function* (
  assetId: BotAvatarAssetId,
  mimeType: AvatarMime,
) {
  if (!isAvatarAssetId(assetId) || (mimeType !== "image/png" && mimeType !== "image/webp"))
    return yield* avatarStorageError();
  const config = yield* ServerConfig.ServerConfig;
  yield* Effect.tryPromise({
    try: async () => {
      try {
        const directory = await assetDirectory(config.baseDir, false);
        await NodeFSP.unlink(NodePath.join(directory, filenameFor(assetId, mimeType)));
      } catch (error) {
        if (!(
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          error.code === "ENOENT"
        ))
          throw error;
      }
    },
    catch: avatarStorageError,
  });
});

export const validateReference = Effect.fn("BotAvatarAssets.validateReference")(function* (
  avatar: BotAvatar,
  botId: BotId | null,
) {
  if (avatar.kind !== "image") return;
  const asset = yield* find(avatar.assetId);
  if (!asset || asset.kind === "candidate" || (asset.botId !== null && asset.botId !== botId)) {
    return yield* avatarNotFound();
  }
});

export const claim = Effect.fn("BotAvatarAssets.claim")(function* (
  assetId: BotAvatarAssetId,
  botId: BotId,
  previousOwner: BotId | null,
) {
  const sql = yield* SqlClient.SqlClient;
  const [changed] = yield* sql`UPDATE y3_bot_avatar_assets SET kind = 'applied', bot_id = ${botId}
    WHERE asset_id = ${assetId} AND kind = 'candidate' AND bot_id IS ${previousOwner}
    RETURNING asset_id`.pipe(Effect.mapError(avatarStorageError));
  if (!changed) return yield* new Y3BotsError({ code: "conflict", botId });
});

export const read = Effect.fn("BotAvatarAssets.read")(function* (
  resource: BotAvatarAssetResource,
  now: string,
) {
  const config = yield* ServerConfig.ServerConfig;
  if (!config.botsEnabled) return null;
  const sql = yield* SqlClient.SqlClient;
  const asset = yield* find(resource.assetId);
  if (!asset) return null;
  if (resource._tag === "bot_avatar_candidate") {
    if (asset.kind !== "candidate" || asset.botId !== resource.botId) return null;
    const [authorized] = yield* sql`SELECT 1 FROM y3_bot_avatar_proposals AS p
      WHERE p.id = ${resource.proposalId} AND p.bot_id IS ${resource.botId}
        AND json_extract(p.record, '$.status') = 'pending'
        AND json_extract(p.record, '$.expiresAt') > ${now}
        AND EXISTS (SELECT 1 FROM json_each(p.record, '$.candidates') AS c
          WHERE json_extract(c.value, '$.assetId') = ${resource.assetId})`.pipe(
      Effect.mapError(avatarStorageError),
    );
    if (!authorized) return null;
  } else {
    if (asset.kind === "candidate") return null;
    if (resource.botId === null) {
      if (asset.botId !== null) return null;
    } else {
      if (asset.botId !== null && asset.botId !== resource.botId) return null;
      const [authorized] = yield* sql`SELECT 1 FROM y3_bot_bots
        WHERE id = ${resource.botId}
          AND json_extract(avatar, '$.assetId') = ${resource.assetId}`.pipe(
        Effect.mapError(avatarStorageError),
      );
      if (!authorized && !(asset.kind === "upload" && asset.botId === resource.botId)) return null;
    }
  }
  if (
    !isAvatarAssetId(resource.assetId) ||
    asset.filename !== filenameFor(resource.assetId, asset.mimeType) ||
    asset.sizeBytes > BOT_AVATAR_MAX_UPLOAD_BYTES
  )
    return null;

  return yield* Effect.tryPromise({
    try: async () => {
      const directory = await assetDirectory(config.baseDir, false);
      const filename = NodePath.join(directory, asset.filename);
      if ((await NodeFSP.realpath(filename)) !== filename) return null;
      const handle = await NodeFSP.open(
        filename,
        NodeFS.constants.O_RDONLY |
          (NodeFS.constants.O_NOFOLLOW ?? 0) |
          (NodeFS.constants.O_NONBLOCK ?? 0),
      );
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== asset.sizeBytes) return null;
        const bytes = Buffer.alloc(asset.sizeBytes);
        const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
        return bytesRead === bytes.length ? { bytes, mimeType: asset.mimeType } : null;
      } finally {
        await handle.close();
      }
    },
    catch: avatarNotFound,
  }).pipe(Effect.orElseSucceed(() => null));
});
