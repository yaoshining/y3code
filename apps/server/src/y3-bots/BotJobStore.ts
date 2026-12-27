import {
  BotHomeJobReport,
  Y3BotsError,
  type BotChatId,
  type BotId,
  type BotRunId,
  type CommandId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeReports = Schema.decodeUnknownEffect(Schema.Array(BotHomeJobReport));
const internal = () => new Y3BotsError({ code: "internal" });

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const receipt = Effect.fn("BotJobStore.receipt")(function* (botId: BotId, key: string) {
    const [row] = yield* sql<{ chatId: BotChatId; runId: BotRunId; commandId: CommandId }>`
      SELECT chat_id AS chatId, run_id AS runId, command_id AS commandId
      FROM y3_bot_job_launch_receipts WHERE bot_id = ${botId} AND idempotency_key = ${key}`;
    return row;
  }, Effect.mapError(internal));
  const saveReceipt = Effect.fn("BotJobStore.saveReceipt")(function* (
    botId: BotId,
    key: string,
    run: NonNullable<Effect.Success<ReturnType<typeof receipt>>> & { createdAt: string },
  ) {
    yield* sql`INSERT INTO y3_bot_job_launch_receipts (bot_id, idempotency_key, chat_id, run_id, command_id, created_at)
      VALUES (${botId}, ${key}, ${run.chatId}, ${run.runId}, ${run.commandId}, ${run.createdAt})`;
  }, Effect.mapError(internal));
  const report = Effect.fn("BotJobStore.report")(function* (row: BotHomeJobReport) {
    yield* sql`INSERT INTO y3_bot_home_job_reports ${sql.insert({
      report_id: row.reportId,
      bot_id: row.botId,
      job_chat_id: row.jobChatId,
      job_title: row.jobTitle,
      project_id: row.projectId ?? null,
      run_id: row.runId,
      event_kind: row.eventKind,
      dedupe_key: row.reportId,
      summary: row.summary,
      pending_request_id: row.pendingRequestId ?? null,
      created_at: row.createdAt,
    })} ON CONFLICT(dedupe_key) DO NOTHING`;
  }, Effect.mapError(internal));
  const listReports = Effect.fn("BotJobStore.listReports")(function* (botId: BotId) {
    const rows = yield* sql`SELECT report_id AS reportId, bot_id AS botId, job_chat_id AS jobChatId,
      job_title AS jobTitle, project_id AS projectId, run_id AS runId, event_kind AS eventKind,
      summary, pending_request_id AS pendingRequestId, created_at AS createdAt
      FROM y3_bot_home_job_reports WHERE bot_id = ${botId} ORDER BY created_at DESC, rowid DESC LIMIT 50`;
    return yield* decodeReports(
      rows.map(({ projectId, pendingRequestId, ...row }) => ({
        ...row,
        ...(projectId === null ? {} : { projectId }),
        ...(pendingRequestId === null ? {} : { pendingRequestId }),
      })),
    );
  }, Effect.mapError(internal));
  return { receipt, saveReceipt, report, listReports };
});
