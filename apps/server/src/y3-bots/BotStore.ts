import {
  BotChat,
  BotThreadAssignment,
  type BotChatId,
  type BotClientRequestId,
  type EnvironmentId,
  type BotId,
  type BotUpdateInput,
  BotMemoryFile,
  BotMemoryRevision,
  type BotMemoryPath,
  BotRecord,
  type ThreadId,
  type MessageId,
  type ProjectId,
  Y3BotsError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import initialMigration from "./migrations/001_Initial.ts";
import executionMigration from "./migrations/002_Execution.ts";
import nativeMessageMigration from "./migrations/003_NativeMessageAuthorization.ts";
import workerToolAuthorityMigration from "./migrations/004_WorkerToolAuthority.ts";
import rolesAndAvatarsMigration from "./migrations/005_RolesAndAvatars.ts";
import deletedBotTombstonesMigration from "./migrations/006_DeletedBotTombstones.ts";
import deletedThreadWriteGuardsMigration from "./migrations/007_DeletedThreadWriteGuards.ts";
import skillAuthorizationsMigration from "./migrations/008_SkillAuthorizations.ts";
import workerFollowupRunsMigration from "./migrations/009_WorkerFollowupRuns.ts";
import assignedProjectThreadsMigration from "./migrations/010_AssignedProjectThreads.ts";
import botCreateReceiptsMigration from "./migrations/011_BotCreateReceipts.ts";
import { SkillPinsJson, type SkillPin } from "./BotSkillAuthorizations.ts";

const decodeSkillPins = Schema.decodeEffect(SkillPinsJson);
const encodeSkillPins = Schema.encodeEffect(SkillPinsJson);

const BotRow = Schema.Struct({
  ...BotRecord.fields,
  avatar: Schema.fromJsonString(BotRecord.fields.avatar),
  defaultModelSelection: Schema.fromJsonString(BotRecord.fields.defaultModelSelection),
  enabledSkills: Schema.fromJsonString(BotRecord.fields.enabledSkills),
  enabledMcpServers: Schema.fromJsonString(BotRecord.fields.enabledMcpServers),
});
const ChatRow = Schema.Struct({
  ...BotChat.fields,
  frozenModelSelection: Schema.fromJsonString(BotChat.fields.frozenModelSelection),
  lastReadAt: Schema.NullOr(BotChat.fields.updatedAt),
  revocationGeneration: Schema.Int,
});
export type StoredBotChat = typeof ChatRow.Type;

const mapStorageError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError(() => Effect.logWarning("Y3 Bots storage operation failed")),
    Effect.mapError(() => new Y3BotsError({ code: "internal" })),
  );

type Query<A> = Effect.Effect<A, Y3BotsError>;
type CreateReceipt = { readonly botId: BotId; readonly requestFingerprint: string };
type UpdateExpectation = Pick<BotUpdateInput, "expectedAuthVersion" | "expectedUpdatedAt">;

// A same-millisecond edit still needs a new optimistic concurrency token.
export const nextBotUpdatedAt = (previous: string, now: string) =>
  DateTime.formatIso(DateTime.makeUnsafe(Math.max(Date.parse(previous) + 1, Date.parse(now))));

export class BotStore extends Context.Service<
  BotStore,
  {
    readonly transaction: <A, E, R>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | Y3BotsError, R>;
    readonly list: (includeArchived?: boolean) => Query<ReadonlyArray<BotRecord>>;
    readonly find: (id: BotId) => Query<BotRecord | undefined>;
    readonly insert: (bot: BotRecord) => Query<void>;
    readonly findCreateReceipt: (
      clientRequestId: BotClientRequestId,
    ) => Query<CreateReceipt | undefined>;
    readonly insertCreateReceipt: (
      receipt: CreateReceipt & {
        readonly clientRequestId: BotClientRequestId;
        readonly createdAt: string;
      },
    ) => Query<void>;
    readonly update: (bot: BotRecord, expected?: UpdateExpectation) => Query<void>;
    readonly delete: (id: BotId) => Query<void>;
    readonly skillPins: (id: BotId) => Query<readonly SkillPin[]>;
    readonly saveSkillPins: (id: BotId, pins: readonly SkillPin[]) => Query<void>;
    readonly permanentlyDelete: (bot: BotRecord, deletedAt: string) => Query<ProjectId | undefined>;
    readonly listDeletedBackingProjects: Query<ReadonlyArray<ProjectId>>;
    readonly deletedThreadOwner: (threadId: ThreadId) => Query<{ botId: BotId | null } | undefined>;
    readonly listChats: (botId: BotId) => Query<ReadonlyArray<StoredBotChat>>;
    readonly findChat: (botId: BotId, chatId: BotChatId) => Query<StoredBotChat | undefined>;
    readonly listAssignments: (
      environmentId: EnvironmentId,
    ) => Query<ReadonlyArray<BotThreadAssignment>>;
    readonly authority: (threadId: ThreadId) => Query<{ epoch: number; restore: string | null }>;
    readonly saveAuthority: (
      threadId: ThreadId,
      epoch: number,
      restore: string | null,
    ) => Query<void>;
    readonly authorityReceipt: (
      threadId: ThreadId,
      requestId: string,
    ) => Query<{ input: string; result: string } | undefined>;
    readonly insertAuthorityReceipt: (
      threadId: ThreadId,
      requestId: string,
      input: string,
      result: string,
    ) => Query<void>;
    readonly findChatByThread: (threadId: ThreadId) => Query<StoredBotChat | undefined>;
    readonly ownsThread: (threadId: ThreadId) => Query<boolean>;
    readonly reserveThread: (threadId: ThreadId) => Query<void>;
    readonly authorizeNativeMessage: (
      thread: ThreadId,
      message: MessageId,
      chat: BotChatId,
      version: number,
    ) => Query<void>;
    readonly nativeMessageVersion: (
      thread: ThreadId,
      message: MessageId,
      chat: BotChatId,
    ) => Query<number | undefined>;
    readonly revokeNativeMessages: (chat: BotChatId) => Query<void>;
    readonly insertChat: (chat: StoredBotChat) => Query<void>;
    readonly updateChat: (chat: StoredBotChat) => Query<void>;
    readonly memoryRevisions: (
      botId: BotId,
      path: BotMemoryPath,
      limit?: number,
    ) => Query<ReadonlyArray<BotMemoryRevision>>;
    readonly latestMemoryFiles: (botId: BotId) => Query<ReadonlyArray<BotMemoryFile>>;
    readonly insertMemoryRevision: (botId: BotId, revision: BotMemoryRevision) => Query<void>;
  }
>()("t3/y3-bots/BotStore") {}

export const migrate = Effect.fn("BotStore.migrate")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`CREATE TABLE IF NOT EXISTS y3_bot_migrations (version INTEGER PRIMARY KEY)`;
      const applied = new Set(
        (yield* sql<{ version: number }>`SELECT version FROM y3_bot_migrations`).map(
          ({ version }) => version,
        ),
      );
      for (const [version, migration] of [
        [1, initialMigration],
        [2, executionMigration],
        [3, nativeMessageMigration],
        [4, workerToolAuthorityMigration],
        [5, rolesAndAvatarsMigration],
        [6, deletedBotTombstonesMigration],
        [7, deletedThreadWriteGuardsMigration],
        [8, skillAuthorizationsMigration],
        [9, workerFollowupRunsMigration],
        [10, assignedProjectThreadsMigration],
        [11, botCreateReceiptsMigration],
      ] as const) {
        if (applied.has(version)) continue;
        yield* migration;
        yield* sql`INSERT INTO y3_bot_migrations (version) VALUES (${version})`;
      }
    }),
  );
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* migrate();

  const selectBots = sql`
    SELECT id, name, avatar, role, status, host_environment_id AS hostEnvironmentId,
      workspace_mode AS workspaceMode, project_id AS projectId,
      backing_project_id AS backingProjectId, default_model_selection AS defaultModelSelection,
      permission_ceiling AS permissionCeiling, enabled_skills AS enabledSkills,
      enabled_mcp_servers AS enabledMcpServers, home_chat_id AS homeChatId,
      auth_version AS authVersion, created_at AS createdAt, updated_at AS updatedAt
    FROM y3_bot_bots
  `;
  const selectChats = sql`
    SELECT id, bot_id AS botId, kind, title, thread_id AS threadId, project_id AS projectId,
      workspace_label AS workspaceLabel, frozen_model_selection AS frozenModelSelection,
      latest_message_preview AS latestMessagePreview, latest_activity_at AS latestActivityAt,
      permission_ceiling AS permissionCeiling, status, last_read_at AS lastReadAt,
      revocation_generation AS revocationGeneration,
      detached_at AS detachedAt, authority_epoch AS authorityEpoch,
      created_at AS createdAt, updated_at AS updatedAt, archived_at AS archivedAt
    FROM y3_bot_chats
  `;
  const selectRevisions = sql`
    SELECT revision_id AS revisionId, path, version, author, summary, content,
      rolled_back_from_version AS rolledBackFromVersion, created_at AS createdAt
    FROM y3_bot_memory_revisions
  `;
  const decodeBots = Schema.decodeUnknownEffect(Schema.Array(BotRow));
  const decodeChats = Schema.decodeUnknownEffect(Schema.Array(ChatRow));
  const decodeRevisions = Schema.decodeUnknownEffect(Schema.Array(BotMemoryRevision));
  const decodeMemoryFiles = Schema.decodeUnknownEffect(Schema.Array(BotMemoryFile));
  type Rows = Effect.Effect<ReadonlyArray<Record<string, unknown>>, SqlError.SqlError>;
  const botRows = (statement: Rows) =>
    statement.pipe(
      Effect.flatMap((rows) =>
        decodeBots(
          rows.map(({ projectId, backingProjectId, ...row }) => ({
            ...row,
            ...(projectId === null ? {} : { projectId }),
            ...(backingProjectId === null ? {} : { backingProjectId }),
          })),
        ),
      ),
    );
  const chatRows = (statement: Rows) =>
    statement.pipe(
      Effect.flatMap((rows) =>
        decodeChats(
          rows.map(({ projectId, detachedAt, authorityEpoch, ...row }) => ({
            ...row,
            ...(projectId === null ? {} : { projectId }),
            ...(detachedAt === null ? {} : { detachedAt }),
            ...(authorityEpoch === null ? {} : { authorityEpoch }),
          })),
        ),
      ),
    );
  const revisionRows = (statement: Rows) =>
    statement.pipe(
      Effect.flatMap((rows) =>
        decodeRevisions(
          rows.map(({ summary, rolledBackFromVersion, ...row }) => ({
            ...row,
            ...(summary === null ? {} : { summary }),
            ...(rolledBackFromVersion === null ? {} : { rolledBackFromVersion }),
          })),
        ),
      ),
    );
  const botValues = (bot: BotRecord) => ({
    id: bot.id,
    name: bot.name,
    avatar: JSON.stringify(bot.avatar),
    role: bot.role,
    status: bot.status,
    host_environment_id: bot.hostEnvironmentId,
    workspace_mode: bot.workspaceMode,
    project_id: bot.projectId ?? null,
    backing_project_id: bot.backingProjectId ?? null,
    default_model_selection: JSON.stringify(bot.defaultModelSelection),
    permission_ceiling: bot.permissionCeiling,
    enabled_skills: JSON.stringify(bot.enabledSkills),
    enabled_mcp_servers: JSON.stringify(bot.enabledMcpServers),
    home_chat_id: bot.homeChatId,
    auth_version: bot.authVersion,
    created_at: bot.createdAt,
    updated_at: bot.updatedAt,
  });
  const chatValues = (chat: StoredBotChat) => ({
    id: chat.id,
    bot_id: chat.botId,
    kind: chat.kind,
    title: chat.title,
    thread_id: chat.threadId,
    project_id: chat.projectId ?? null,
    workspace_label: chat.workspaceLabel,
    latest_message_preview: chat.latestMessagePreview ?? null,
    latest_activity_at: chat.latestActivityAt ?? null,
    frozen_model_selection: JSON.stringify(chat.frozenModelSelection),
    permission_ceiling: chat.permissionCeiling,
    status: chat.status,
    last_read_at: chat.lastReadAt,
    created_at: chat.createdAt,
    updated_at: chat.updatedAt,
    archived_at: chat.archivedAt,
    detached_at: chat.detachedAt ?? null,
    authority_epoch: chat.authorityEpoch ?? null,
  });

  return BotStore.of({
    transaction: Effect.fn("BotStore.transaction")(<A, E, R>(effect: Effect.Effect<A, E, R>) =>
      sql
        .withTransaction(effect)
        .pipe(
          Effect.mapError((error) =>
            SqlError.isSqlError(error) ? new Y3BotsError({ code: "internal" }) : error,
          ),
        ),
    ),
    list: Effect.fn("BotStore.list")(
      (includeArchived = false) =>
        botRows(
          sql`${selectBots} WHERE ${includeArchived ? 1 : 0} OR status != 'archived' ORDER BY created_at, id`,
        ),
      mapStorageError,
    ),
    find: Effect.fn("BotStore.find")(
      (id: BotId) =>
        botRows(sql`${selectBots} WHERE id = ${id}`).pipe(Effect.map((rows) => rows[0])),
      mapStorageError,
    ),
    insert: Effect.fn("BotStore.insert")(
      (bot: BotRecord) =>
        sql`INSERT INTO y3_bot_bots ${sql.insert(botValues(bot))}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    findCreateReceipt: Effect.fn("BotStore.findCreateReceipt")(function* (
      clientRequestId: BotClientRequestId,
    ) {
      const [receipt] = yield* sql<CreateReceipt>`
        SELECT bot_id AS botId, request_fingerprint AS requestFingerprint
        FROM y3_bot_create_receipts WHERE client_request_id = ${clientRequestId}
      `;
      return receipt;
    }, mapStorageError),
    insertCreateReceipt: Effect.fn("BotStore.insertCreateReceipt")(
      ({
        clientRequestId,
        requestFingerprint,
        botId,
        createdAt,
      }: Parameters<BotStore["Service"]["insertCreateReceipt"]>[0]) =>
        sql`INSERT INTO y3_bot_create_receipts (client_request_id, request_fingerprint, bot_id, created_at)
          VALUES (${clientRequestId}, ${requestFingerprint}, ${botId}, ${createdAt})`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    update: Effect.fn("BotStore.update")(function* (
      bot: BotRecord,
      { expectedAuthVersion, expectedUpdatedAt }: UpdateExpectation = {},
    ) {
      const updated = yield* mapStorageError(
        sql`UPDATE y3_bot_bots SET ${sql.update(botValues(bot), ["id"])} WHERE id = ${bot.id}${
          expectedAuthVersion === undefined
            ? sql``
            : sql` AND auth_version = ${expectedAuthVersion}`
        }${expectedUpdatedAt === undefined ? sql`` : sql` AND updated_at = ${expectedUpdatedAt}`} RETURNING id`,
      );
      if (updated.length === 0) return yield* new Y3BotsError({ code: "conflict", botId: bot.id });
    }),
    delete: Effect.fn("BotStore.delete")(
      (id: BotId) => sql`DELETE FROM y3_bot_bots WHERE id = ${id}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    skillPins: Effect.fn("BotStore.skillPins")(function* (id: BotId) {
      const [row] = yield* sql<{
        pins: string;
      }>`SELECT pins FROM y3_bot_skill_authorizations WHERE bot_id = ${id}`;
      return row === undefined ? [] : yield* decodeSkillPins(row.pins);
    }, mapStorageError),
    saveSkillPins: Effect.fn("BotStore.saveSkillPins")(function* (
      id: BotId,
      pins: readonly SkillPin[],
    ) {
      const encoded = yield* encodeSkillPins(pins);
      yield* sql`INSERT INTO y3_bot_skill_authorizations (bot_id, pins) VALUES (${id}, ${encoded})
        ON CONFLICT (bot_id) DO UPDATE SET pins = excluded.pins`;
    }, mapStorageError),
    permanentlyDelete: Effect.fn("BotStore.permanentlyDelete")(
      function* (bot: BotRecord, deletedAt: string) {
        const id = bot.id;
        const assigned = yield* sql`SELECT 1 FROM y3_bot_chats
          WHERE bot_id = ${id} AND kind = 'assigned' AND detached_at IS NULL LIMIT 1`;
        if (assigned.length > 0) return yield* new Y3BotsError({ code: "conflict", botId: id });
        // A turn that won the race with Stop must settle before the tombstone blocks interrupts.
        const live = yield* sql`
          SELECT 1 FROM orchestration_v2_projection_runs run
          WHERE run.status IN ('queued', 'preparing', 'starting', 'running', 'waiting')
            AND run.thread_id IN (
              SELECT thread_id FROM y3_bot_chats WHERE bot_id = ${id} AND kind <> 'assigned'
              UNION ALL
              SELECT worker_thread_id FROM y3_bot_workers WHERE bot_id = ${id}
            )
          LIMIT 1
        `;
        if (live.length > 0) return yield* new Y3BotsError({ code: "conflict", botId: id });
        let deletedBackingProjectId: ProjectId | undefined;
        if (
          bot.workspaceMode === "isolated" &&
          bot.backingProjectId !== undefined &&
          bot.backingProjectId !== bot.projectId
        ) {
          const [row] = yield* sql<{ projectId: ProjectId }>`
            INSERT INTO y3_bot_deleted_backing_projects (projectId, botId, botName, deletedAt)
            SELECT ${bot.backingProjectId}, ${id}, ${bot.name}, ${deletedAt}
            WHERE NOT EXISTS (
              SELECT 1 FROM y3_bot_bots WHERE project_id = ${bot.backingProjectId}
            )
            RETURNING projectId
          `;
          deletedBackingProjectId = row?.projectId;
        }
        yield* sql`
          INSERT OR IGNORE INTO y3_bot_deleted_threads (threadId, botId, chatId, deletedAt)
          SELECT chat.thread_id, chat.bot_id, chat.id, ${deletedAt} FROM y3_bot_chats chat
            JOIN y3_bot_owned_threads owned ON owned.thread_id = chat.thread_id
            WHERE chat.bot_id = ${id} AND chat.kind <> 'assigned'
          UNION ALL
          SELECT worker.worker_thread_id, worker.bot_id, worker.chat_id, ${deletedAt}
            FROM y3_bot_workers worker
            JOIN y3_bot_owned_threads owned ON owned.thread_id = worker.worker_thread_id
            WHERE worker.bot_id = ${id}
          UNION ALL
          SELECT worker.origin_thread_id, worker.bot_id, worker.chat_id, ${deletedAt}
            FROM y3_bot_workers worker
            JOIN y3_bot_owned_threads owned ON owned.thread_id = worker.origin_thread_id
            WHERE worker.bot_id = ${id}
        `;
        yield* sql`DELETE FROM y3_bot_bots WHERE id = ${id}`;
        return deletedBackingProjectId;
      },
      sql.withTransaction,
      mapStorageError,
    ),
    listDeletedBackingProjects: mapStorageError(
      sql<{
        projectId: ProjectId;
      }>`SELECT projectId FROM y3_bot_deleted_backing_projects ORDER BY deletedAt, projectId`.pipe(
        Effect.map((rows) => rows.map(({ projectId }) => projectId)),
      ),
    ),
    deletedThreadOwner: Effect.fn("BotStore.deletedThreadOwner")(
      (threadId: ThreadId) =>
        sql<{
          botId: BotId | null;
        }>`SELECT botId FROM y3_bot_deleted_threads WHERE threadId = ${threadId}`.pipe(
          Effect.map((rows) => rows[0]),
        ),
      mapStorageError,
    ),
    listChats: Effect.fn("BotStore.listChats")(
      (botId: BotId) =>
        chatRows(sql`${selectChats} WHERE bot_id = ${botId} ORDER BY created_at, id`),
      mapStorageError,
    ),
    findChat: Effect.fn("BotStore.findChat")(
      (botId: BotId, chatId: BotChatId) =>
        chatRows(sql`${selectChats} WHERE bot_id = ${botId} AND id = ${chatId}`).pipe(
          Effect.map((rows) => rows[0]),
        ),
      mapStorageError,
    ),
    listAssignments: Effect.fn("BotStore.listAssignments")(
      (environmentId: EnvironmentId) =>
        sql`SELECT ${environmentId} AS environmentId, chat.thread_id AS threadId, chat.bot_id AS botId,
      bot.name AS botName, chat.id AS chatId, chat.authority_epoch AS authorityEpoch
      FROM y3_bot_chats chat JOIN y3_bot_bots bot ON bot.id = chat.bot_id
      WHERE chat.kind = 'assigned' AND chat.detached_at IS NULL ORDER BY chat.thread_id`.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(BotThreadAssignment))),
        ),
      mapStorageError,
    ),
    authority: Effect.fn("BotStore.authority")(
      (threadId: ThreadId) =>
        sql<{
          epoch: number;
          restore: string | null;
        }>`SELECT authority_epoch AS epoch, restore_json AS restore
        FROM y3_bot_thread_authority WHERE thread_id = ${threadId}`.pipe(
          Effect.map(([row]) => row ?? { epoch: 0, restore: null }),
        ),
      mapStorageError,
    ),
    saveAuthority: Effect.fn("BotStore.saveAuthority")(
      (threadId: ThreadId, epoch: number, restore: string | null) =>
        sql`INSERT INTO y3_bot_thread_authority (thread_id, authority_epoch, restore_json)
        VALUES (${threadId}, ${epoch}, ${restore}) ON CONFLICT (thread_id) DO UPDATE SET
        authority_epoch = excluded.authority_epoch, restore_json = excluded.restore_json`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    authorityReceipt: Effect.fn("BotStore.authorityReceipt")(
      (threadId: ThreadId, requestId: string) =>
        sql<{ input: string; result: string }>`SELECT input_json AS input, result_json AS result
        FROM y3_bot_thread_authority_receipts WHERE thread_id = ${threadId} AND request_id = ${requestId}`.pipe(
          Effect.map(([row]) => row),
        ),
      mapStorageError,
    ),
    insertAuthorityReceipt: Effect.fn("BotStore.insertAuthorityReceipt")(
      (threadId: ThreadId, requestId: string, input: string, result: string) =>
        sql`INSERT INTO y3_bot_thread_authority_receipts (thread_id, request_id, input_json, result_json)
        VALUES (${threadId}, ${requestId}, ${input}, ${result})`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    findChatByThread: Effect.fn("BotStore.findChatByThread")(
      (threadId: ThreadId) =>
        chatRows(sql`${selectChats} WHERE thread_id = ${threadId}
          AND (kind <> 'assigned' OR detached_at IS NULL)`).pipe(Effect.map((rows) => rows[0])),
      mapStorageError,
    ),
    ownsThread: Effect.fn("BotStore.ownsThread")(
      (threadId: ThreadId) =>
        sql`SELECT 1 FROM y3_bot_owned_threads WHERE thread_id = ${threadId}`.pipe(
          Effect.map((rows) => rows.length > 0),
        ),
      mapStorageError,
    ),
    reserveThread: Effect.fn("BotStore.reserveThread")(
      (threadId: ThreadId) =>
        sql`INSERT OR IGNORE INTO y3_bot_owned_threads (thread_id) VALUES (${threadId})`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    authorizeNativeMessage: Effect.fn("BotStore.authorizeNativeMessage")(
      (thread: ThreadId, message: MessageId, chat: BotChatId, version: number) =>
        sql`INSERT INTO y3_bot_native_message_authorizations (thread_id, message_id, chat_id, auth_version)
            VALUES (${thread}, ${message}, ${chat}, ${version})
            ON CONFLICT (thread_id, message_id) DO NOTHING`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    nativeMessageVersion: Effect.fn("BotStore.nativeMessageVersion")(
      (thread: ThreadId, message: MessageId, chat: BotChatId) =>
        sql<{
          version: number;
        }>`SELECT auth_version AS version FROM y3_bot_native_message_authorizations
            WHERE thread_id = ${thread} AND message_id = ${message} AND chat_id = ${chat}`.pipe(
          Effect.map((rows) => rows[0]?.version),
        ),
      mapStorageError,
    ),
    revokeNativeMessages: Effect.fn("BotStore.revokeNativeMessages")(
      (chat: BotChatId) =>
        sql`UPDATE y3_bot_native_message_authorizations SET auth_version = -1 WHERE chat_id = ${chat}`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    insertChat: Effect.fn("BotStore.insertChat")(
      (chat: StoredBotChat) =>
        sql`INSERT INTO y3_bot_chats ${sql.insert(chatValues(chat))}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    updateChat: Effect.fn("BotStore.updateChat")(
      (chat: StoredBotChat) =>
        sql`UPDATE y3_bot_chats SET ${sql.update(chatValues(chat), ["id", "bot_id"])},
          revocation_generation = revocation_generation + (status = 'active' AND ${chat.status} = 'archived')
          WHERE id = ${chat.id} AND bot_id = ${chat.botId}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    memoryRevisions: Effect.fn("BotStore.memoryRevisions")(
      (botId: BotId, path: BotMemoryPath, limit = -1) =>
        revisionRows(sql`${selectRevisions} WHERE bot_id = ${botId} AND path = ${path}
          ORDER BY version DESC LIMIT ${limit}`),
      mapStorageError,
    ),
    latestMemoryFiles: Effect.fn("BotStore.latestMemoryFiles")(
      (botId: BotId) =>
        sql`
        SELECT path, CASE path WHEN 'SOUL.md' THEN 'soul' WHEN 'MEMORY.md' THEN 'memory' ELSE 'topic' END AS kind,
          revision_id AS currentRevision, created_at AS updatedAt, length(CAST(content AS BLOB)) AS sizeBytes
        FROM y3_bot_memory_revisions AS r WHERE bot_id = ${botId}
          AND version = (SELECT MAX(version) FROM y3_bot_memory_revisions WHERE bot_id = r.bot_id AND path = r.path)
        ORDER BY path
      `.pipe(Effect.flatMap(decodeMemoryFiles)),
      mapStorageError,
    ),
    insertMemoryRevision: Effect.fn("BotStore.insertMemoryRevision")(
      (botId: BotId, revision: BotMemoryRevision) =>
        sql`INSERT INTO y3_bot_memory_revisions ${sql.insert({
          revision_id: revision.revisionId,
          bot_id: botId,
          path: revision.path,
          version: revision.version,
          author: revision.author,
          summary: revision.summary ?? null,
          content: revision.content,
          rolled_back_from_version: revision.rolledBackFromVersion ?? null,
          created_at: revision.createdAt,
        })}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
  });
});

export const layer = Layer.effect(BotStore, make);
