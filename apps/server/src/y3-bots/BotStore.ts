import {
  BOT_BACKING_PROJECT_PREFIX,
  BotChat,
  BotDeletionReport,
  type BotProjectAuthorization,
  BotThreadAssignment,
  type BotChatId,
  type BotClientRequestId,
  type BotUpdateInput,
  BotMemoryFile,
  BotMemoryRevision,
  type BotMemoryPath,
  BotRecord,
  Y3BotsError,
} from "@t3tools/contracts/y3Bots";
import { BotAvatarAssetId, type BotId } from "@t3tools/contracts/botIds";
import {
  type CommandId,
  type EnvironmentId,
  ThreadId,
  type MessageId,
  ProjectId,
} from "@t3tools/contracts/baseSchemas";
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
import multiProjectMigration from "./migrations/012_MultiProjectAuthorizationsAndDeletion.ts";
import deletionFenceMigration from "./migrations/013_DeletionFence.ts";
import jobCoordinationMigration from "./migrations/014_JobCoordinationAndChatLifecycle.ts";
import threadLaunchMigration from "./migrations/015_ThreadLaunchProvenance.ts";
import homeModelSyncMigration from "./migrations/016_HomeModelSync.ts";
import accessScopeMigration from "./migrations/018_BotAccessScope.ts";
import homeThreadReferencesMigration from "./migrations/017_HomeThreadReferencesAndAcceptance.ts";
import permissionEpochMigration from "./migrations/019_BotPermissionEpoch.ts";
import codeyProcessesMigration from "./migrations/020_BotCodeyProcesses.ts";
import botJobCoordinationMigration from "./migrations/021_BotJobCoordination.ts";
import normalizeBlockedHomeReportsMigration from "./migrations/022_NormalizeBlockedHomeReports.ts";
import latestJobResultIndexMigration from "./migrations/023_LatestJobResultIndex.ts";
import fenceNonDrainReceiptsMigration from "./migrations/024_FenceNonDrainReceipts.ts";
import { BotJobControlState } from "@t3tools/contracts/y3Bots";
import { SkillPinsJson, type SkillPin } from "./BotSkillAuthorizations.ts";

const decodeSkillPins = Schema.decodeEffect(SkillPinsJson);
const encodeSkillPins = Schema.encodeEffect(SkillPinsJson);

const BotRow = Schema.Struct({
  ...BotRecord.fields,
  accessScopeGrantedAt: Schema.NullOr(Schema.String),
  accessScopeRevokedAt: Schema.NullOr(Schema.String),
  hostAccessRevoking: Schema.Literals([0, 1]),
  hostAccessError: Schema.NullOr(Schema.String),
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
  jobControl: Schema.optionalKey(BotJobControlState),
  jobControlGeneration: Schema.optionalKey(Schema.Int),
  jobDrainPending: Schema.optionalKey(Schema.Boolean),
  latestProgressText: Schema.optionalKey(Schema.NullOr(Schema.String)),
  latestProgressAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
export type StoredBotChat = typeof ChatRow.Type;
export const jobExecutionClosed = (chat: StoredBotChat) =>
  chat.kind === "job" && ((chat.jobControl ?? "open") !== "open" || chat.jobDrainPending === true);

const mapStorageError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError(() => Effect.logWarning("Y3 Bots storage operation failed")),
    Effect.mapError(() => new Y3BotsError({ code: "internal" })),
  );

type Query<A> = Effect.Effect<A, Y3BotsError>;
type CreateReceipt = { readonly botId: BotId; readonly requestFingerprint: string };
type UpdateExpectation = Pick<BotUpdateInput, "expectedAuthVersion" | "expectedUpdatedAt">;

export const OwnedWorktree = Schema.Struct({
  path: Schema.String,
  threadId: Schema.NullOr(ThreadId),
  projectId: ProjectId,
  identity: Schema.NullOr(Schema.String),
});
export const OwnedAvatarAsset = Schema.Struct({
  assetId: BotAvatarAssetId,
  mimeType: Schema.Literals(["image/png", "image/webp"]),
});
const DeletionSnapshot = Schema.Struct({
  bot: BotRecord,
  home: Schema.Struct({
    path: Schema.String,
    identity: Schema.NullOr(Schema.String),
  }),
  ownedThreads: Schema.Array(ThreadId),
  assignedThreads: Schema.Array(ThreadId),
  avatarAssets: Schema.Array(OwnedAvatarAsset),
  avatarDirectoryIdentity: Schema.NullOr(Schema.String),
  privateSkillPaths: Schema.Array(Schema.String),
  ownedWorktrees: Schema.Array(OwnedWorktree),
});
export type DeletionSnapshot = typeof DeletionSnapshot.Type;
export type OwnedWorktree = typeof OwnedWorktree.Type;
export type OwnedAvatarAsset = typeof OwnedAvatarAsset.Type;
const decodeDeletionSnapshot = Schema.decodeEffect(Schema.fromJsonString(DeletionSnapshot));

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
    readonly projectAuthorizations: (botId: BotId) => Query<readonly BotProjectAuthorization[]>;
    readonly isProjectAuthorized: (botId: BotId, projectId: ProjectId) => Query<boolean>;
    readonly activeProjectAuthorizationRevision: (
      botId: BotId,
      projectId: ProjectId,
    ) => Query<string | null>;
    readonly authorizeProject: (
      botId: BotId,
      projectId: ProjectId,
      at: string,
    ) => Query<BotProjectAuthorization>;
    readonly revokeProject: (
      botId: BotId,
      projectId: ProjectId,
      at: string,
    ) => Query<BotProjectAuthorization>;
    readonly finishProjectRevocation: (botId: BotId, projectId: ProjectId) => Query<void>;
    readonly projectRevocationVersion: (botId: BotId) => Query<number>;
    readonly pendingProjectRevocations: Query<readonly BotProjectAuthorization[]>;
    readonly recordOwnedWorktree: (input: {
      path: string;
      identity?: string | null;
      botId: BotId;
      projectId: ProjectId;
      chatId: BotChatId;
      threadId: ThreadId;
      createdAt: string;
    }) => Query<void>;
    readonly createDeletionReport: (
      report: BotDeletionReport,
      snapshot: DeletionSnapshot,
    ) => Query<void>;
    readonly updateDeletionReport: (report: BotDeletionReport) => Query<void>;
    readonly deletionSnapshot: (jobId: string) => Query<DeletionSnapshot>;
    readonly pendingDeletionReports: Query<readonly BotDeletionReport[]>;
    readonly deletionWorktrees: (botId: BotId) => Query<readonly OwnedWorktree[]>;
    readonly deletionThreads: (botId: BotId) => Query<readonly ThreadId[]>;
    readonly deletionAvatars: (botId: BotId) => Query<readonly OwnedAvatarAsset[]>;
    readonly reclaimAvatarRows: (botId: BotId) => Query<void>;
    readonly hasAvatar: (assetId: OwnedAvatarAsset["assetId"]) => Query<boolean>;
    readonly forgetOwnedWorktree: (botId: BotId, path: string) => Query<void>;
    readonly fenceDeletion: (bot: BotRecord) => Query<void>;
    readonly sealDeletionThreads: (botId: BotId) => Query<void>;
    readonly isDeletingOrDeleted: (botId: BotId) => Query<boolean>;
    readonly listDeletionReports: (filter: {
      botId?: BotId;
      jobId?: string;
    }) => Query<readonly BotDeletionReport[]>;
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
    readonly deletedThreadOwner: (
      threadId: ThreadId,
    ) => Query<{ botId: BotId | null; draining: number } | undefined>;
    readonly listChats: (botId: BotId) => Query<ReadonlyArray<StoredBotChat>>;
    readonly pendingJobDrains: (botId: BotId) => Query<ReadonlyArray<StoredBotChat>>;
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
    readonly recordThreadLaunch: (
      threadId: ThreadId,
      botId: BotId,
      commandId: CommandId,
    ) => Query<void>;
    readonly hasThreadLaunch: (
      threadId: ThreadId,
      botId: BotId,
      commandId: CommandId,
    ) => Query<boolean>;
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
    readonly permissionEpoch: (thread: ThreadId) => Query<number>;
    readonly permissionTeardownPending: (thread: ThreadId) => Query<boolean>;
    readonly advancePermissionEpoch: (thread: ThreadId, teardown: boolean) => Query<void>;
    readonly finishPermissionTeardown: (thread: ThreadId) => Query<void>;
    readonly codeyProcess: (
      thread: ThreadId,
    ) => Query<{ launchId: string; pgid: number; leaderIdentity: string | null } | undefined>;
    readonly recordCodeyProcess: (
      thread: ThreadId,
      launchId: string,
      pgid: number,
      leaderIdentity?: string,
    ) => Query<void>;
    readonly forgetCodeyProcess: (thread: ThreadId, launchId: string) => Query<void>;
    readonly insertChat: (chat: StoredBotChat) => Query<void>;
    readonly updateChat: (chat: StoredBotChat) => Query<void>;
    readonly updateChatRuntime: (chat: StoredBotChat, updateCeiling: boolean) => Query<void>;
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
        [12, multiProjectMigration],
        [13, deletionFenceMigration],
        [14, jobCoordinationMigration],
        [15, threadLaunchMigration],
        [16, homeModelSyncMigration],
        [17, homeThreadReferencesMigration],
        [18, accessScopeMigration],
        [19, permissionEpochMigration],
        [20, codeyProcessesMigration],
        [21, botJobCoordinationMigration],
        [22, normalizeBlockedHomeReportsMigration],
        [23, latestJobResultIndexMigration],
        [24, fenceNonDrainReceiptsMigration],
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
      auth_version AS authVersion, created_at AS createdAt, updated_at AS updatedAt,
      access_scope AS accessScope, access_scope_granted_at AS accessScopeGrantedAt,
      access_scope_revoked_at AS accessScopeRevokedAt, access_scope_epoch AS accessScopeEpoch,
      host_access_revoking AS hostAccessRevoking, host_access_error AS hostAccessError
    FROM y3_bot_bots
  `;
  const selectChats = sql`
    SELECT id, bot_id AS botId, kind, title, thread_id AS threadId, project_id AS projectId,
      workspace_label AS workspaceLabel, frozen_model_selection AS frozenModelSelection,
      home_model_sync_pending AS homeModelSyncPending,
      latest_message_preview AS latestMessagePreview, latest_activity_at AS latestActivityAt,
      permission_ceiling AS permissionCeiling, status, last_read_at AS lastReadAt,
      revocation_generation AS revocationGeneration,
      job_control AS jobControl, job_control_generation AS jobControlGeneration,
      job_drain_pending AS jobDrainPending, latest_progress_text AS latestProgressText,
      latest_progress_at AS latestProgressAt,
      detached_at AS detachedAt, authority_epoch AS authorityEpoch,
      created_at AS createdAt, updated_at AS updatedAt, archived_at AS archivedAt
    FROM y3_bot_chats
  `;
  const selectRevisions = sql`
    SELECT revision_id AS revisionId, path, version, author, summary, content,
      scope_project_id AS projectId, rolled_back_from_version AS rolledBackFromVersion, created_at AS createdAt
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
      Effect.map((rows) =>
        rows.map(
          ({
            accessScopeGrantedAt,
            accessScopeRevokedAt,
            hostAccessRevoking,
            hostAccessError,
            ...row
          }): BotRecord => ({
            ...row,
            ...(accessScopeGrantedAt === null ? {} : { accessScopeGrantedAt }),
            ...(accessScopeRevokedAt === null ? {} : { accessScopeRevokedAt }),
            ...(hostAccessRevoking === 0 ? {} : { hostAccessRevoking: true }),
            ...(hostAccessError === null ? {} : { hostAccessError }),
          }),
        ),
      ),
    );
  const chatRows = (statement: Rows) =>
    statement.pipe(
      Effect.flatMap((rows) =>
        decodeChats(
          rows.map(({ projectId, detachedAt, authorityEpoch, homeModelSyncPending, ...row }) => ({
            ...row,
            jobDrainPending: row.jobDrainPending === 1,
            ...(homeModelSyncPending === 1 ? { homeModelSyncPending: true } : {}),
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
          rows.map(({ summary, rolledBackFromVersion, projectId, ...row }) => ({
            ...(projectId === null ? {} : { projectId }),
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
    access_scope: bot.accessScope,
    access_scope_epoch: bot.accessScopeEpoch,
    access_scope_granted_at: bot.accessScopeGrantedAt ?? null,
    access_scope_revoked_at: bot.accessScopeRevokedAt ?? null,
    host_access_revoking: bot.hostAccessRevoking === true ? 1 : 0,
    host_access_error: bot.hostAccessError ?? null,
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
    home_model_sync_pending: chat.homeModelSyncPending ? 1 : 0,
    permission_ceiling: chat.permissionCeiling,
    status: chat.status,
    last_read_at: chat.lastReadAt,
    created_at: chat.createdAt,
    updated_at: chat.updatedAt,
    archived_at: chat.archivedAt,
    detached_at: chat.detachedAt ?? null,
    authority_epoch: chat.authorityEpoch ?? null,
  });

  const authorizationColumns = sql`bot_id AS botId, project_id AS projectId,
    authorized_at AS authorizedAt, updated_at AS updatedAt, revoked_at AS revokedAt`;
  type AuthorizationRow = Omit<BotProjectAuthorization, "revokedAt"> & { revokedAt: string | null };
  const authorization = ({ revokedAt, ...row }: AuthorizationRow): BotProjectAuthorization =>
    revokedAt === null ? row : { ...row, revokedAt };
  const decodeReports = Schema.decodeUnknownEffect(
    Schema.Array(
      Schema.Struct({
        ...BotDeletionReport.fields,
        preservedWorktrees: Schema.fromJsonString(BotDeletionReport.fields.preservedWorktrees),
        completedSteps: Schema.fromJsonString(BotDeletionReport.fields.completedSteps),
      }),
    ),
  );

  const deletionReportColumns = sql`job_id AS jobId, bot_id AS botId, status,
    preserved_worktrees_json AS preservedWorktrees, completed_steps_json AS completedSteps,
    last_error AS lastError, updated_at AS updatedAt`;
  const ownedThreads = (id: BotId) => sql`
    SELECT chat.thread_id AS threadId, chat.id AS chatId FROM y3_bot_chats chat
      JOIN y3_bot_owned_threads owned ON owned.thread_id = chat.thread_id
      WHERE chat.bot_id = ${id} AND chat.kind <> 'assigned'
    UNION
    SELECT worker.worker_thread_id, worker.chat_id FROM y3_bot_workers worker
      JOIN y3_bot_owned_threads owned ON owned.thread_id = worker.worker_thread_id
      WHERE worker.bot_id = ${id}`;
  const tombstoneThreads = (id: BotId, at: string, draining: boolean) => sql`
    INSERT OR IGNORE INTO y3_bot_deleted_threads (threadId, botId, chatId, deletedAt, draining)
    SELECT threadId, ${id}, chatId, ${at}, ${draining ? 1 : 0} FROM (${ownedThreads(id)})`;

  return BotStore.of({
    pendingProjectRevocations: sql<AuthorizationRow>`SELECT ${authorizationColumns}
      FROM y3_bot_project_authorizations a WHERE cleanup_pending = 1
        AND NOT EXISTS (SELECT 1 FROM y3_deleted_bots WHERE bot_id = a.bot_id)
      ORDER BY bot_id, project_id`.pipe(
      Effect.map((rows) => rows.map(authorization)),
      mapStorageError,
    ),
    recordOwnedWorktree: Effect.fn("BotStore.recordOwnedWorktree")(
      (input: Parameters<BotStore["Service"]["recordOwnedWorktree"]>[0]) =>
        sql`INSERT OR IGNORE INTO y3_bot_owned_worktrees (worktree_path, bot_id, project_id, chat_id, thread_id, created_at, directory_identity)
        VALUES (${input.path}, ${input.botId}, ${input.projectId}, ${input.chatId}, ${input.threadId}, ${input.createdAt}, ${input.identity ?? null})`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    projectAuthorizations: Effect.fn("BotStore.projectAuthorizations")(function* (botId: BotId) {
      const rows = yield* sql<AuthorizationRow>`SELECT ${authorizationColumns}
        FROM y3_bot_project_authorizations WHERE bot_id = ${botId} AND revoked_at IS NULL ORDER BY project_id`;
      return rows.map(authorization);
    }, mapStorageError),
    isProjectAuthorized: Effect.fn("BotStore.isProjectAuthorized")(function* (
      botId: BotId,
      projectId: ProjectId,
    ) {
      const [row] = yield* sql`SELECT 1 FROM y3_bot_project_authorizations
        WHERE bot_id = ${botId} AND project_id = ${projectId} AND revoked_at IS NULL`;
      return row !== undefined;
    }, mapStorageError),
    activeProjectAuthorizationRevision: Effect.fn("BotStore.activeProjectAuthorizationRevision")(
      function* (botId: BotId, projectId: ProjectId) {
        const [row] = yield* sql<{ authorizedAt: string }>`SELECT authorized_at AS authorizedAt
        FROM y3_bot_project_authorizations WHERE bot_id = ${botId} AND project_id = ${projectId} AND revoked_at IS NULL`;
        return row?.authorizedAt ?? null;
      },
      mapStorageError,
    ),
    authorizeProject: Effect.fn("BotStore.authorizeProject")(function* (
      botId: BotId,
      projectId: ProjectId,
      at: string,
    ) {
      const [previous] = yield* sql<AuthorizationRow>`SELECT ${authorizationColumns}
        FROM y3_bot_project_authorizations WHERE bot_id = ${botId} AND project_id = ${projectId}`.pipe(
        mapStorageError,
      );
      const revision =
        previous?.revokedAt == null
          ? at
          : nextBotUpdatedAt(
              previous.authorizedAt > previous.revokedAt
                ? previous.authorizedAt
                : previous.revokedAt,
              at,
            );
      const [row] = yield* sql<AuthorizationRow>`INSERT INTO y3_bot_project_authorizations
        (bot_id, project_id, authorized_at, updated_at) VALUES (${botId}, ${projectId}, ${revision}, ${revision})
        ON CONFLICT (bot_id, project_id) DO UPDATE SET
          authorized_at = CASE WHEN revoked_at IS NULL THEN authorized_at ELSE excluded.authorized_at END,
          updated_at = CASE WHEN revoked_at IS NULL THEN updated_at ELSE excluded.updated_at END,
          revoked_at = NULL WHERE cleanup_pending = 0 RETURNING ${authorizationColumns}`.pipe(
        mapStorageError,
      );
      if (row === undefined)
        return yield* new Y3BotsError({
          code: "conflict",
          botId,
          detail: "Finish revoking the project before authorizing it again.",
        });
      return authorization(row);
    }),
    revokeProject: Effect.fn("BotStore.revokeProject")(
      function* (botId: BotId, projectId: ProjectId, at: string) {
        const [revoked] = yield* sql<AuthorizationRow>`UPDATE y3_bot_project_authorizations
        SET revoked_at = ${at}, updated_at = ${at}, cleanup_pending = 1
        WHERE bot_id = ${botId} AND project_id = ${projectId} AND revoked_at IS NULL RETURNING ${authorizationColumns}`;
        if (revoked !== undefined) {
          yield* sql`UPDATE y3_bot_bots SET project_revocation_version = project_revocation_version + 1,
          updated_at = ${at} WHERE id = ${botId}`;
          yield* sql`UPDATE y3_bot_home_wakeups SET status = 'dropped', updated_at = ${at}
            WHERE bot_id = ${botId} AND status IN ('pending', 'dispatched', 'completed') AND delivered_at IS NULL AND source_chat_id IN (
              SELECT id FROM y3_bot_chats WHERE bot_id = ${botId} AND project_id = ${projectId}
            )`;
          return authorization(revoked);
        }
        const [existing] =
          yield* sql<AuthorizationRow>`SELECT ${authorizationColumns} FROM y3_bot_project_authorizations
        WHERE bot_id = ${botId} AND project_id = ${projectId}`;
        if (existing === undefined) return yield* new Y3BotsError({ code: "not_found", botId });
        return authorization(existing);
      },
      (effect) =>
        effect.pipe(
          sql.withTransaction,
          Effect.mapError((error) =>
            SqlError.isSqlError(error) ? new Y3BotsError({ code: "internal" }) : error,
          ),
        ),
    ),
    finishProjectRevocation: Effect.fn("BotStore.finishProjectRevocation")(
      (botId: BotId, projectId: ProjectId) =>
        sql`UPDATE y3_bot_project_authorizations SET cleanup_pending = 0 WHERE bot_id = ${botId} AND project_id = ${projectId}`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    projectRevocationVersion: Effect.fn("BotStore.projectRevocationVersion")(function* (
      botId: BotId,
    ) {
      const [row] = yield* sql<{
        version: number;
      }>`SELECT project_revocation_version AS version FROM y3_bot_bots WHERE id = ${botId}`;
      return row?.version ?? 0;
    }, mapStorageError),
    createDeletionReport: Effect.fn("BotStore.createDeletionReport")(
      (report: BotDeletionReport, snapshot: DeletionSnapshot) =>
        sql`INSERT INTO y3_bot_deletion_jobs (job_id, bot_id, status, snapshot_json, preserved_worktrees_json,
        completed_steps_json, last_error, created_at, updated_at)
      VALUES (${report.jobId}, ${report.botId}, ${report.status}, ${JSON.stringify(snapshot)}, ${JSON.stringify(report.preservedWorktrees)},
        ${JSON.stringify(report.completedSteps)}, ${report.lastError ?? null}, ${report.updatedAt}, ${report.updatedAt})`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    updateDeletionReport: Effect.fn("BotStore.updateDeletionReport")(
      (report: BotDeletionReport) =>
        sql`UPDATE y3_bot_deletion_jobs SET status = ${report.status}, preserved_worktrees_json = ${JSON.stringify(report.preservedWorktrees)},
        completed_steps_json = ${JSON.stringify(report.completedSteps)}, last_error = ${report.lastError ?? null}, updated_at = ${report.updatedAt}
        WHERE job_id = ${report.jobId} AND bot_id = ${report.botId}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    deletionSnapshot: Effect.fn("BotStore.deletionSnapshot")(function* (jobId: string) {
      const [row] = yield* sql<{ snapshot: string }>`SELECT snapshot_json AS snapshot
        FROM y3_bot_deletion_jobs WHERE job_id = ${jobId}`;
      if (row === undefined) return yield* new Y3BotsError({ code: "not_found" });
      return yield* decodeDeletionSnapshot(row.snapshot);
    }, mapStorageError),
    pendingDeletionReports: sql`SELECT ${deletionReportColumns} FROM y3_bot_deletion_jobs
      WHERE status <> 'completed' ORDER BY created_at, job_id`.pipe(
      Effect.flatMap(decodeReports),
      mapStorageError,
    ),
    deletionWorktrees: Effect.fn("BotStore.deletionWorktrees")(
      (botId: BotId) => sql<OwnedWorktree>`SELECT worktree_path AS path, thread_id AS threadId,
        project_id AS projectId, directory_identity AS identity FROM y3_bot_owned_worktrees
        WHERE bot_id = ${botId} ORDER BY worktree_path`,
      mapStorageError,
    ),
    deletionThreads: Effect.fn("BotStore.deletionThreads")(
      (botId: BotId) =>
        sql<{ threadId: ThreadId }>`SELECT DISTINCT threadId FROM (${ownedThreads(botId)})
        ORDER BY threadId`.pipe(Effect.map((rows) => rows.map(({ threadId }) => threadId))),
      mapStorageError,
    ),
    deletionAvatars: Effect.fn("BotStore.deletionAvatars")(
      (botId: BotId) => sql<OwnedAvatarAsset>`SELECT asset_id AS assetId, mime_type AS mimeType
        FROM y3_bot_avatar_assets WHERE bot_id = ${botId} ORDER BY asset_id`,
      mapStorageError,
    ),
    reclaimAvatarRows: Effect.fn("BotStore.reclaimAvatarRows")(
      function* (botId: BotId) {
        yield* sql`DELETE FROM y3_bot_avatar_history WHERE bot_id = ${botId}`;
        yield* sql`DELETE FROM y3_bot_avatar_proposals WHERE bot_id = ${botId}`;
        yield* sql`DELETE FROM y3_bot_create_proposals WHERE source_thread_id IN (
        SELECT threadId FROM y3_bot_deleted_threads WHERE botId = ${botId}
      )`;
        yield* sql`UPDATE y3_bot_avatar_assets AS asset SET bot_id = NULL
        WHERE bot_id = ${botId} AND (
          EXISTS (SELECT 1 FROM y3_bot_bots b WHERE b.id <> ${botId}
            AND json_extract(b.avatar, '$.assetId') = asset.asset_id)
          OR EXISTS (SELECT 1 FROM y3_bot_role_presets r
            WHERE json_extract(r.record, '$.avatar.assetId') = asset.asset_id)
          OR EXISTS (SELECT 1 FROM y3_bot_avatar_history h
            WHERE h.next_asset_id = asset.asset_id
              OR json_extract(h.previous_avatar, '$.assetId') = asset.asset_id)
          OR EXISTS (SELECT 1 FROM y3_bot_avatar_proposals p, json_tree(p.record) j
            WHERE j.key = 'assetId' AND j.value = asset.asset_id)
          OR EXISTS (SELECT 1 FROM y3_bot_create_proposals p, json_tree(p.record) j
            WHERE j.key = 'assetId' AND j.value = asset.asset_id)
        )`;
        yield* sql`DELETE FROM y3_bot_avatar_assets WHERE bot_id = ${botId}`;
      },
      sql.withTransaction,
      mapStorageError,
    ),
    hasAvatar: Effect.fn("BotStore.hasAvatar")(
      (assetId: OwnedAvatarAsset["assetId"]) =>
        sql`SELECT 1 FROM y3_bot_avatar_assets WHERE asset_id = ${assetId}`.pipe(
          Effect.map((rows) => rows.length > 0),
        ),
      mapStorageError,
    ),
    forgetOwnedWorktree: Effect.fn("BotStore.forgetOwnedWorktree")(
      (botId: BotId, path: string) =>
        sql`DELETE FROM y3_bot_owned_worktrees
        WHERE bot_id = ${botId} AND worktree_path = ${path}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    fenceDeletion: Effect.fn("BotStore.fenceDeletion")(
      function* (bot: BotRecord) {
        yield* sql`INSERT OR IGNORE INTO y3_deleted_bots (bot_id, deleted_at) VALUES (${bot.id}, ${bot.updatedAt})`;
        yield* tombstoneThreads(bot.id, bot.updatedAt, true);
        yield* sql`UPDATE y3_bot_bots SET status = 'archived', auth_version = ${bot.authVersion},
        updated_at = ${bot.updatedAt} WHERE id = ${bot.id}`;
      },
      sql.withTransaction,
      mapStorageError,
    ),
    sealDeletionThreads: Effect.fn("BotStore.sealDeletionThreads")(
      (botId: BotId) =>
        sql`UPDATE y3_bot_deleted_threads SET draining = 0 WHERE botId = ${botId}`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    isDeletingOrDeleted: Effect.fn("BotStore.isDeletingOrDeleted")(
      (botId: BotId) =>
        sql`SELECT 1 FROM y3_deleted_bots WHERE bot_id = ${botId}`.pipe(
          Effect.map((rows) => rows.length > 0),
        ),
      mapStorageError,
    ),
    listDeletionReports: Effect.fn("BotStore.listDeletionReports")(function* ({
      botId,
      jobId,
    }: {
      botId?: BotId;
      jobId?: string;
    }) {
      const rows = yield* sql`SELECT ${deletionReportColumns} FROM y3_bot_deletion_jobs
        WHERE (${botId ?? null} IS NULL OR bot_id = ${botId ?? null})
          AND (${jobId ?? null} IS NULL OR job_id = ${jobId ?? null})
        ORDER BY updated_at DESC, job_id`;
      return yield* decodeReports(rows);
    }, mapStorageError),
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
          sql`${selectBots} WHERE (${includeArchived ? 1 : 0} OR status != 'archived')
          AND NOT EXISTS (SELECT 1 FROM y3_deleted_bots WHERE bot_id = y3_bot_bots.id)
          ORDER BY created_at, id`,
        ),
      mapStorageError,
    ),
    find: Effect.fn("BotStore.find")(
      (id: BotId) =>
        botRows(sql`${selectBots} WHERE id = ${id}
          AND NOT EXISTS (SELECT 1 FROM y3_deleted_bots WHERE bot_id = ${id})`).pipe(
          Effect.map((rows) => rows[0]),
        ),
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
          bot.backingProjectId === `${BOT_BACKING_PROJECT_PREFIX}${id}` &&
          bot.backingProjectId !== bot.projectId
        ) {
          const [row] = yield* sql<{ projectId: ProjectId }>`
            INSERT OR IGNORE INTO y3_bot_deleted_backing_projects (projectId, botId, botName, deletedAt)
            SELECT ${bot.backingProjectId}, ${id}, ${bot.name}, ${deletedAt}
            WHERE NOT EXISTS (
              SELECT 1 FROM y3_bot_bots WHERE project_id = ${bot.backingProjectId}
            )
            RETURNING projectId
          `;
          deletedBackingProjectId = row?.projectId;
        }
        yield* sql`INSERT OR IGNORE INTO y3_deleted_bots (bot_id, deleted_at) VALUES (${id}, ${deletedAt})`;
        yield* tombstoneThreads(id, deletedAt, false);
        yield* sql`UPDATE y3_bot_deleted_threads SET draining = 0 WHERE botId = ${id}`;
        yield* sql`DELETE FROM y3_bot_owned_threads WHERE thread_id IN (
          SELECT threadId FROM y3_bot_deleted_threads WHERE botId = ${id}
        )`;
        yield* sql`DELETE FROM y3_bot_project_authorizations WHERE bot_id = ${id}`;
        yield* sql`DELETE FROM y3_bot_home_job_reports WHERE bot_id = ${id}`;
        yield* sql`DELETE FROM y3_bot_home_wakeups WHERE bot_id = ${id}`;
        yield* sql`DELETE FROM y3_bot_job_control_receipts WHERE bot_id = ${id}`;
        yield* sql`DELETE FROM y3_bot_job_host_grants WHERE bot_id = ${id}`;
        yield* sql`DELETE FROM y3_bot_job_launch_receipts WHERE bot_id = ${id}`;
        yield* sql`DELETE FROM y3_bot_chat_deletion_jobs WHERE bot_id = ${id}`;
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
          draining: number;
        }>`SELECT botId, draining FROM y3_bot_deleted_threads WHERE threadId = ${threadId}`.pipe(
          Effect.map((rows) => rows[0]),
        ),
      mapStorageError,
    ),
    pendingJobDrains: Effect.fn("BotStore.pendingJobDrains")(
      (botId: BotId) =>
        chatRows(
          sql`${selectChats} WHERE bot_id = ${botId} AND kind = 'job' AND job_drain_pending = 1`,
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
        sql`SELECT 1 FROM y3_bot_owned_threads WHERE thread_id = ${threadId}
          UNION ALL SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = ${threadId}`.pipe(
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
    recordThreadLaunch: Effect.fn("BotStore.recordThreadLaunch")(
      (threadId: ThreadId, botId: BotId, commandId: CommandId) =>
        sql`INSERT INTO y3_bot_owned_threads (thread_id, launch_bot_id, launch_command_id)
          VALUES (${threadId}, ${botId}, ${commandId})
          ON CONFLICT (thread_id) DO UPDATE SET launch_bot_id = excluded.launch_bot_id,
            launch_command_id = excluded.launch_command_id
          WHERE launch_command_id IS NULL`.pipe(Effect.asVoid),
      mapStorageError,
    ),
    hasThreadLaunch: Effect.fn("BotStore.hasThreadLaunch")(
      (threadId: ThreadId, botId: BotId, commandId: CommandId) =>
        sql`SELECT 1 FROM y3_bot_owned_threads WHERE thread_id = ${threadId}
          AND launch_bot_id = ${botId} AND launch_command_id = ${commandId}`.pipe(
          Effect.map((rows) => rows.length > 0),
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
    permissionEpoch: Effect.fn("BotStore.permissionEpoch")(function* (threadId) {
      const [row] = yield* sql<{
        epoch: number;
        pending: number;
      }>`SELECT epoch, teardown_pending AS pending
        FROM y3_bot_permission_epochs WHERE thread_id = ${threadId}`.pipe(mapStorageError);
      if (row?.pending === 1)
        return yield* new Y3BotsError({
          code: "unavailable",
          reason: "host_access_teardown_unconfirmed",
        });
      return row?.epoch ?? 0;
    }),
    permissionTeardownPending: Effect.fn("BotStore.permissionTeardownPending")(
      function* (threadId) {
        const [row] = yield* sql<{ pending: number }>`SELECT teardown_pending AS pending
        FROM y3_bot_permission_epochs WHERE thread_id = ${threadId}`.pipe(mapStorageError);
        return row?.pending === 1;
      },
    ),
    advancePermissionEpoch: Effect.fn("BotStore.advancePermissionEpoch")(
      (threadId, teardown) =>
        sql`INSERT INTO y3_bot_permission_epochs (thread_id, epoch, teardown_pending)
        VALUES (${threadId}, 1, ${teardown ? 1 : 0}) ON CONFLICT (thread_id) DO UPDATE SET
        epoch = epoch + 1, teardown_pending = MAX(teardown_pending, excluded.teardown_pending)`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    finishPermissionTeardown: Effect.fn("BotStore.finishPermissionTeardown")(
      (threadId) =>
        sql`UPDATE y3_bot_permission_epochs SET teardown_pending = 0 WHERE thread_id = ${threadId}`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    codeyProcess: Effect.fn("BotStore.codeyProcess")(
      (threadId) =>
        sql<{
          launchId: string;
          pgid: number;
          leaderIdentity: string | null;
        }>`SELECT launch_id AS launchId, pgid, leader_identity AS leaderIdentity
          FROM y3_bot_codey_processes WHERE thread_id = ${threadId}`.pipe(
          Effect.map((rows) => rows[0]),
        ),
      mapStorageError,
    ),
    recordCodeyProcess: Effect.fn("BotStore.recordCodeyProcess")(
      (threadId, launchId, pgid, leaderIdentity) =>
        sql`INSERT INTO y3_bot_codey_processes (thread_id, launch_id, pgid, leader_identity)
          VALUES (${threadId}, ${launchId}, ${pgid}, ${leaderIdentity ?? null})`.pipe(
          Effect.asVoid,
        ),
      mapStorageError,
    ),
    forgetCodeyProcess: Effect.fn("BotStore.forgetCodeyProcess")(
      (threadId, launchId) =>
        sql`DELETE FROM y3_bot_codey_processes WHERE thread_id = ${threadId}
          AND launch_id = ${launchId}`.pipe(Effect.asVoid),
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
    updateChatRuntime: Effect.fn("BotStore.updateChatRuntime")(
      (chat: StoredBotChat, updateCeiling: boolean) =>
        sql`UPDATE y3_bot_chats SET frozen_model_selection = ${JSON.stringify(chat.frozenModelSelection)},
          updated_at = ${chat.updatedAt}${updateCeiling ? sql`, permission_ceiling = ${chat.permissionCeiling}` : sql``}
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
          scope_project_id AS projectId, revision_id AS currentRevision, created_at AS updatedAt, length(CAST(content AS BLOB)) AS sizeBytes
        FROM y3_bot_memory_revisions AS r WHERE bot_id = ${botId}
          AND version = (SELECT MAX(version) FROM y3_bot_memory_revisions WHERE bot_id = r.bot_id AND path = r.path)
        ORDER BY path
      `.pipe(
          Effect.flatMap((rows) =>
            decodeMemoryFiles(
              rows.map(({ projectId, ...row }) => ({
                ...row,
                ...(projectId === null ? {} : { projectId }),
              })),
            ),
          ),
        ),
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
          scope_project_id: revision.projectId ?? null,
          rolled_back_from_version: revision.rolledBackFromVersion ?? null,
          created_at: revision.createdAt,
        })}`.pipe(Effect.asVoid),
      mapStorageError,
    ),
  });
});

export const layer = Layer.effect(BotStore, make);
