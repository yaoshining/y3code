import {
  BotChatDeletionReport,
  BotRecord,
  Y3BotsError,
  type BotChat,
  type BotChatId,
} from "@t3tools/contracts/y3Bots";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { BotId } from "@t3tools/contracts/botIds";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { OwnedAvatarAsset, OwnedWorktree } from "./BotStore.ts";

const Snapshot = Schema.Struct({
  bot: BotRecord,
  threadId: ThreadId,
  ownedThreads: Schema.Array(ThreadId),
  ownedWorktrees: Schema.Array(OwnedWorktree),
  approvedWorktrees: Schema.optionalKey(Schema.Array(Schema.String)),
  avatarAssets: Schema.Array(OwnedAvatarAsset),
  avatarDirectoryIdentity: Schema.NullOr(Schema.String),
});
export type Snapshot = typeof Snapshot.Type;
const Job = Schema.Struct({
  ...BotChatDeletionReport.fields,
  clientRequestId: Schema.String,
  snapshot: Schema.fromJsonString(Snapshot),
  preservedWorktrees: Schema.fromJsonString(BotChatDeletionReport.fields.preservedWorktrees),
  completedSteps: Schema.fromJsonString(BotChatDeletionReport.fields.completedSteps),
});
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(Job));
const encodeSnapshot = Schema.encodeEffect(Job.fields.snapshot);
const encodePreserved = Schema.encodeEffect(Job.fields.preservedWorktrees);
const encodeSteps = Schema.encodeEffect(Job.fields.completedSteps);
const internal = (cause: unknown) => new Y3BotsError({ code: "internal", detail: String(cause) });

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const select = sql`SELECT deletion_id AS deletionId, bot_id AS botId, chat_id AS chatId,
    client_request_id AS clientRequestId, status, snapshot_json AS snapshot,
    preserved_worktrees_json AS preservedWorktrees, completed_steps_json AS completedSteps,
    last_error AS lastError, updated_at AS updatedAt FROM y3_bot_chat_deletion_jobs`;
  return {
    find: Effect.fn("BotChatDeletionStore.find")(function* (
      botId: BotId,
      chatId: BotChatId,
      deletionId?: string,
    ) {
      const [job] = yield* decodeJobs(
        yield* sql`${select} WHERE bot_id = ${botId} AND chat_id = ${chatId}
        AND (${deletionId ?? null} IS NULL OR deletion_id = ${deletionId ?? null})`,
      );
      return job;
    }, Effect.mapError(internal)),
    pending: sql`${select} WHERE status <> 'completed' ORDER BY created_at, deletion_id`.pipe(
      Effect.flatMap(decodeJobs),
      Effect.mapError(internal),
    ),
    start: Effect.fn("BotChatDeletionStore.start")(function* (row: typeof Job.Type) {
      yield* sql`INSERT INTO y3_bot_chat_deletion_jobs ${sql.insert({
        deletion_id: row.deletionId,
        bot_id: row.botId,
        chat_id: row.chatId,
        client_request_id: row.clientRequestId,
        status: row.status,
        snapshot_json: yield* encodeSnapshot(row.snapshot),
        preserved_worktrees_json: yield* encodePreserved(row.preservedWorktrees),
        completed_steps_json: yield* encodeSteps(row.completedSteps),
        last_error: row.lastError ?? null,
        created_at: row.updatedAt,
        updated_at: row.updatedAt,
      })}`;
      yield* sql`UPDATE y3_bot_home_wakeups SET status = 'dropped', updated_at = ${row.updatedAt}
        WHERE bot_id = ${row.botId} AND source_chat_id = ${row.chatId} AND status IN ('pending', 'dispatched', 'completed') AND delivered_at IS NULL`;
      for (const threadId of row.snapshot.ownedThreads) {
        yield* sql`INSERT OR IGNORE INTO y3_bot_deleted_threads (threadId, botId, chatId, deletedAt, draining)
          VALUES (${threadId}, ${row.botId}, ${row.chatId}, ${row.updatedAt}, 1)`;
      }
    }, Effect.mapError(internal)),
    update: Effect.fn("BotChatDeletionStore.update")(function* (row: BotChatDeletionReport) {
      yield* sql`UPDATE y3_bot_chat_deletion_jobs SET status = ${row.status},
        preserved_worktrees_json = ${yield* encodePreserved(row.preservedWorktrees)},
        completed_steps_json = ${yield* encodeSteps(row.completedSteps)}, last_error = ${row.lastError ?? null},
        updated_at = ${row.updatedAt} WHERE deletion_id = ${row.deletionId} AND status <> 'completed'`;
    }, Effect.mapError(internal)),
    ownedThreads: Effect.fn("BotChatDeletionStore.ownedThreads")(function* (chat: BotChat) {
      const rows = yield* sql<{ threadId: ThreadId }>`SELECT id AS threadId FROM (
        SELECT c.thread_id AS id FROM y3_bot_chats c WHERE c.bot_id = ${chat.botId} AND c.id = ${chat.id} AND c.kind = 'job'
        UNION
        SELECT w.worker_thread_id FROM y3_bot_workers w
        WHERE w.bot_id = ${chat.botId} AND w.chat_id = ${chat.id} AND w.origin_thread_id = ${chat.threadId}
          AND NOT EXISTS (SELECT 1 FROM y3_bot_chats c WHERE c.thread_id = w.worker_thread_id)
          AND NOT EXISTS (SELECT 1 FROM y3_bot_workers s WHERE s.worker_thread_id = w.worker_thread_id AND s.id <> w.id)
      ) JOIN y3_bot_owned_threads o ON o.thread_id = id ORDER BY id`;
      return rows.map(({ threadId }) => threadId);
    }, Effect.mapError(internal)),
    worktrees: Effect.fn("BotChatDeletionStore.worktrees")(function* (chat: BotChat) {
      const rows = yield* sql<OwnedWorktree>`SELECT worktree_path AS path, thread_id AS threadId,
        project_id AS projectId, directory_identity AS identity FROM y3_bot_owned_worktrees
        WHERE bot_id = ${chat.botId} AND chat_id = ${chat.id} ORDER BY path`;
      return rows;
    }, Effect.mapError(internal)),
    assets: Effect.fn("BotChatDeletionStore.assets")(function* (chat: BotChat) {
      return yield* sql<OwnedAvatarAsset>`SELECT asset_id AS assetId, mime_type AS mimeType
        FROM y3_bot_avatar_assets a WHERE a.kind = 'candidate' AND (
          EXISTS (SELECT 1 FROM y3_bot_avatar_proposals p, json_each(p.record, '$.candidates') c
            WHERE p.bot_id = ${chat.botId} AND json_extract(p.record, '$.chatId') = ${chat.id}
              AND json_extract(c.value, '$.assetId') = a.asset_id)
          OR EXISTS (SELECT 1 FROM y3_bot_create_proposals p, json_tree(p.record) j
            WHERE p.source_thread_id = ${chat.threadId} AND j.key = 'assetId' AND j.value = a.asset_id)
        ) ORDER BY asset_id`;
    }, Effect.mapError(internal)),
    purgeProposals: Effect.fn("BotChatDeletionStore.purgeProposals")(
      function* (job: BotChatDeletionReport, snapshot: Snapshot) {
        const { botId, chatId } = job;
        yield* sql`DELETE FROM y3_bot_avatar_proposals WHERE bot_id = ${botId} AND json_extract(record, '$.chatId') = ${chatId}`;
        yield* sql`DELETE FROM y3_bot_create_proposals WHERE source_thread_id = ${snapshot.threadId}`;
        for (const { assetId } of snapshot.avatarAssets) {
          yield* sql`DELETE FROM y3_bot_avatar_assets WHERE asset_id = ${assetId} AND kind = 'candidate'
          AND NOT EXISTS (SELECT 1 FROM y3_bot_bots b WHERE json_extract(b.avatar, '$.assetId') = ${assetId})
          AND NOT EXISTS (SELECT 1 FROM y3_bot_role_presets r WHERE json_extract(r.record, '$.avatar.assetId') = ${assetId})
          AND NOT EXISTS (SELECT 1 FROM y3_bot_avatar_history h WHERE h.next_asset_id = ${assetId} OR json_extract(h.previous_avatar, '$.assetId') = ${assetId})
          AND NOT EXISTS (SELECT 1 FROM y3_bot_avatar_proposals p, json_tree(p.record) j WHERE j.key = 'assetId' AND j.value = ${assetId})
          AND NOT EXISTS (SELECT 1 FROM y3_bot_create_proposals p, json_tree(p.record) j WHERE j.key = 'assetId' AND j.value = ${assetId})`;
        }
      },
      sql.withTransaction,
      Effect.mapError(internal),
    ),
    purgeChat: Effect.fn("BotChatDeletionStore.purgeChat")(function* ({
      botId,
      chatId,
    }: BotChatDeletionReport) {
      yield* sql`UPDATE y3_bot_deleted_threads SET draining = 0 WHERE botId = ${botId} AND chatId = ${chatId}`;
      yield* sql`DELETE FROM y3_bot_owned_threads WHERE thread_id IN (
        SELECT threadId FROM y3_bot_deleted_threads WHERE botId = ${botId} AND chatId = ${chatId}
      )`;
      yield* sql`DELETE FROM y3_bot_home_job_reports WHERE bot_id = ${botId} AND job_chat_id = ${chatId}`;
      yield* sql`DELETE FROM y3_bot_job_host_grants WHERE bot_id = ${botId} AND chat_id = ${chatId}`;
      yield* sql`UPDATE y3_bot_home_wakeups SET status = 'dropped' WHERE bot_id = ${botId}
        AND source_chat_id = ${chatId} AND status IN ('pending', 'dispatched', 'completed') AND delivered_at IS NULL`;
      yield* sql`DELETE FROM y3_bot_owned_worktrees WHERE bot_id = ${botId} AND chat_id = ${chatId}`;
      yield* sql`DELETE FROM y3_bot_chats WHERE bot_id = ${botId} AND id = ${chatId} AND kind = 'job'`;
    }, Effect.mapError(internal)),
  };
});
