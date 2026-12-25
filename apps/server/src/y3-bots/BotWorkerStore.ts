import {
  BotRunId,
  BotToolAllowlist,
  BotWorker,
  CommandId,
  type BotClientRequestId,
  type BotId,
  type BotWorkerId,
  type NodeId,
  type ThreadId,
  Y3BotsError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const WorkerToolAllowlist = Schema.fromJsonString(BotToolAllowlist);
const encodeToolAllowlist = Schema.encodeEffect(WorkerToolAllowlist);
const WorkerRow = Schema.Struct({
  ...BotWorker.fields,
  autonomousRunId: Schema.NullOr(BotRunId),
  authVersion: Schema.Int,
  toolAllowlist: WorkerToolAllowlist,
  commandId: Schema.NullOr(CommandId),
});
export type StoredBotWorker = typeof WorkerRow.Type;
const decode = Schema.decodeUnknownEffect(Schema.Array(WorkerRow));
const failed = () => new Y3BotsError({ code: "internal" });

export const makeWorkerStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const select = sql`
    SELECT id, bot_id AS botId, chat_id AS chatId, origin_thread_id AS originThreadId,
      task_id AS taskId, worker_thread_id AS workerThreadId, title,
      provider_instance_id AS providerInstanceId, model, worktree_path AS worktreePath,
      branch, pr_url AS prUrl, permission_ceiling AS permissionCeiling, status,
      waiting_reason AS waitingReason, summary, reported_back_at AS reportedBackAt,
      created_at AS createdAt, updated_at AS updatedAt,
      autonomous_run_id AS autonomousRunId, auth_version AS authVersion, command_id AS commandId,
      tool_allowlist AS toolAllowlist
    FROM y3_bot_workers
  `;
  return {
    list: Effect.fn("BotWorkerStore.list")(function* (botId: BotId, activeOnly = false) {
      const active = activeOnly ? sql`AND status IN ('queued', 'running', 'needs_you')` : sql``;
      return yield* decode(
        yield* sql`${select} WHERE bot_id = ${botId} ${active} ORDER BY created_at DESC, id DESC`,
      );
    }, Effect.mapError(failed)),
    find: Effect.fn("BotWorkerStore.find")(function* (botId: BotId, id: BotWorkerId) {
      const [row] = yield* decode(yield* sql`${select} WHERE bot_id = ${botId} AND id = ${id}`);
      return row;
    }, Effect.mapError(failed)),
    findByRequest: Effect.fn("BotWorkerStore.findByRequest")(function* (
      botId: BotId,
      request: BotClientRequestId,
    ) {
      const [row] = yield* decode(
        yield* sql`${select} WHERE bot_id = ${botId} AND request_id = ${request}`,
      );
      return row;
    }, Effect.mapError(failed)),
    findByThread: Effect.fn("BotWorkerStore.findByThread")(function* (threadId: ThreadId) {
      const [row] = yield* decode(yield* sql`${select} WHERE worker_thread_id = ${threadId}`);
      return row;
    }, Effect.mapError(failed)),
    findByTask: Effect.fn("BotWorkerStore.findByTask")(function* (taskId: NodeId) {
      const [row] = yield* decode(yield* sql`${select} WHERE task_id = ${taskId}`);
      return row;
    }, Effect.mapError(failed)),
    insert: Effect.fn("BotWorkerStore.insert")(function* (
      worker: StoredBotWorker,
      request: BotClientRequestId,
    ) {
      const toolAllowlist = yield* encodeToolAllowlist(worker.toolAllowlist);
      yield* sql`INSERT INTO y3_bot_workers ${sql.insert({
        id: worker.id,
        bot_id: worker.botId,
        chat_id: worker.chatId,
        origin_thread_id: worker.originThreadId,
        provider_instance_id: worker.providerInstanceId,
        title: worker.title,
        model: worker.model,
        permission_ceiling: worker.permissionCeiling,
        status: worker.status,
        waiting_reason: worker.waitingReason,
        request_id: request,
        worker_thread_id: worker.workerThreadId,
        command_id: worker.commandId,
        autonomous_run_id: worker.autonomousRunId,
        auth_version: worker.authVersion,
        tool_allowlist: toolAllowlist,
        created_at: worker.createdAt,
        updated_at: worker.updatedAt,
      })}`;
    }, Effect.mapError(failed)),
    updateAuthority: Effect.fn("BotWorkerStore.updateAuthority")(function* (
      worker: StoredBotWorker,
    ) {
      const toolAllowlist = yield* encodeToolAllowlist(worker.toolAllowlist);
      yield* sql`UPDATE y3_bot_workers SET tool_allowlist = ${toolAllowlist},
        permission_ceiling = ${worker.permissionCeiling}, updated_at = ${worker.updatedAt}
        WHERE id = ${worker.id}`;
    }, Effect.mapError(failed)),
    update: Effect.fn("BotWorkerStore.update")(function* (worker: StoredBotWorker) {
      yield* sql`UPDATE y3_bot_workers SET ${sql.update({
        worker_thread_id: worker.workerThreadId,
        task_id: worker.taskId,
        worktree_path: worker.worktreePath,
        branch: worker.branch,
        pr_url: worker.prUrl,
        status: worker.status,
        waiting_reason: worker.waitingReason,
        summary: worker.summary,
        reported_back_at: worker.reportedBackAt,
        updated_at: worker.updatedAt,
      })} WHERE id = ${worker.id}`;
    }, Effect.mapError(failed)),
  };
});
