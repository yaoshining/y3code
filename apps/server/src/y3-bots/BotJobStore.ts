import {
  BotHomeJobReport,
  Y3BotsError,
  type BotChatId,
  type BotRunId,
  type BotRecord,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { EffectOutboxV2 } from "../orchestration-v2/EffectOutbox.ts";

export const retireJobResponses = Effect.fn("BotJobStore.retireJobResponses")(
  function* (outbox: EffectOutboxV2["Service"], threadId: ThreadId) {
    const ids = yield* outbox.cancelUnsettled({
      threadId,
      effectTypes: ["runtime-request.respond"],
      reason: "Job execution authority changed",
    });
    yield* outbox.signalCancellations(ids);
  },
  Effect.catch((cause) => Effect.logWarning("Could not retire fenced Job responses", { cause })),
);

const decodeReports = Schema.decodeUnknownEffect(Schema.Array(BotHomeJobReport));
const internal = () => new Y3BotsError({ code: "internal" });
export const HOME_WAKEUP_COMMAND_PREFIX = "y3-bot-job-milestone-wakeup:";
export const HOME_COORDINATION_CYCLE_LIMIT = 2;
export const HOME_WAKEUP_COALESCE_MS = 2_000;
export type HomeOrigin = { readonly messageId: MessageId; readonly cycleIndex: number };
export const HomeWakeupSources = Context.Reference<Effect.Effect<boolean, Y3BotsError> | undefined>(
  "y3/bots/HomeWakeupSources",
  { defaultValue: () => undefined },
);
export type HomeWakeupSourceAuthority = {
  readonly generation: number;
  readonly projectAuthorizedAt: string | null;
};
type WakeupRow = HomeWakeupSourceAuthority & {
  readonly id: string;
  readonly originatingHomeMessageId: MessageId | null;
  readonly eventKind: BotHomeJobReport["eventKind"] | "blocked";
  readonly sourceChatId: BotChatId;
  readonly cycleIndex: number;
  readonly commandId: CommandId | null;
  readonly messageId: MessageId | null;
};

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const receipt = Effect.fn("BotJobStore.receipt")(function* (botId: BotId, key: string) {
    const [row] = yield* sql<{
      chatId: BotChatId;
      runId: BotRunId;
      commandId: CommandId;
      requestFingerprint: string | null;
    }>`
      SELECT chat_id AS chatId, run_id AS runId, command_id AS commandId, request_fingerprint AS requestFingerprint
      FROM y3_bot_job_launch_receipts WHERE bot_id = ${botId} AND idempotency_key = ${key}`;
    return row;
  }, Effect.mapError(internal));
  const saveReceipt = Effect.fn("BotJobStore.saveReceipt")(function* (
    botId: BotId,
    key: string,
    run: NonNullable<Effect.Success<ReturnType<typeof receipt>>> & { createdAt: string },
  ) {
    yield* sql`INSERT INTO y3_bot_job_launch_receipts (bot_id, idempotency_key, chat_id, run_id, command_id, created_at, request_fingerprint)
      VALUES (${botId}, ${key}, ${run.chatId}, ${run.runId}, ${run.commandId}, ${run.createdAt}, ${run.requestFingerprint})`;
  }, Effect.mapError(internal));
  const report = Effect.fn("BotJobStore.report")(function* (
    row: BotHomeJobReport,
    wakeup?: {
      readonly homeChatId: BotChatId;
      readonly origin: HomeOrigin;
      readonly eligibleAt: string;
    },
  ) {
    const inserted = yield* sql`INSERT INTO y3_bot_home_job_reports ${sql.insert({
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
      blocked_reason: row.blockedReason ?? null,
      created_at: row.createdAt,
    })} ON CONFLICT(dedupe_key) DO NOTHING RETURNING report_id`;
    if (inserted.length === 0 || wakeup === undefined) return;
    const eventKind = row.blockedReason === undefined ? row.eventKind : "blocked";
    yield* sql`INSERT INTO y3_bot_home_wakeups (
      id, bot_id, home_chat_id, originating_home_message_id, source_chat_id, source_run_id,
      source_job_generation, source_project_authorized_at, event_kind, dedupe_key, summary,
      status, eligible_at, cycle_index, created_at, updated_at
    ) SELECT ${row.reportId}, ${row.botId}, ${wakeup.homeChatId}, ${wakeup.origin.messageId},
      chat.id, ${row.runId}, chat.job_control_generation, auth.authorized_at,
      ${eventKind}, ${row.reportId}, ${eventKind}, 'pending', ${wakeup.eligibleAt},
      ${wakeup.origin.cycleIndex + 1}, ${row.createdAt}, ${row.createdAt}
      FROM y3_bot_chats chat JOIN y3_bot_bots bot ON bot.id = chat.bot_id
      LEFT JOIN y3_bot_project_authorizations auth ON auth.bot_id = bot.id
        AND auth.project_id = chat.project_id AND auth.revoked_at IS NULL
        AND chat.project_id <> bot.backing_project_id
      WHERE bot.id = ${row.botId} AND chat.id = ${row.jobChatId} AND chat.kind = 'job'
        AND chat.status = 'active' AND chat.job_control = 'open'
        AND (chat.project_id = bot.backing_project_id OR auth.authorized_at IS NOT NULL)
      ON CONFLICT(dedupe_key) DO NOTHING`;
    yield* sql`UPDATE y3_bot_home_wakeups SET status = 'dropped', updated_at = ${row.createdAt}
      WHERE id IN (SELECT id FROM y3_bot_home_wakeups WHERE bot_id = ${row.botId} AND status = 'pending'
        ORDER BY rowid DESC LIMIT -1 OFFSET 48)`;
  }, Effect.mapError(internal));
  const reportedRequests = Effect.fn("BotJobStore.reportedRequests")(function* (runId: BotRunId) {
    const rows = yield* sql<{ id: string }>`SELECT pending_request_id AS id
      FROM y3_bot_home_job_reports WHERE run_id = ${runId} AND event_kind = 'needs_you' AND pending_request_id IS NOT NULL`;
    return new Set(rows.map(({ id }) => id));
  }, Effect.mapError(internal));
  const listReports = Effect.fn("BotJobStore.listReports")(function* (botId: BotId) {
    const rows = yield* sql`SELECT report_id AS reportId, bot_id AS botId, job_chat_id AS jobChatId,
      job_title AS jobTitle, project_id AS projectId, run_id AS runId,
      CASE WHEN event_kind = 'blocked' THEN 'failed' ELSE event_kind END AS eventKind,
      summary, pending_request_id AS pendingRequestId, blocked_reason AS blockedReason, created_at AS createdAt
      FROM y3_bot_home_job_reports WHERE bot_id = ${botId} ORDER BY created_at DESC, rowid DESC LIMIT 50`;
    return yield* decodeReports(
      rows.map(({ projectId, pendingRequestId, blockedReason, ...row }) => ({
        ...(blockedReason === null ? {} : { blockedReason }),
        ...row,
        ...(projectId === null ? {} : { projectId }),
        ...(pendingRequestId === null ? {} : { pendingRequestId }),
      })),
    );
  }, Effect.mapError(internal));
  const wakeupColumns = sql`id, event_kind AS eventKind, source_chat_id AS sourceChatId, cycle_index AS cycleIndex,
    originating_home_message_id AS originatingHomeMessageId, command_id AS commandId, message_id AS messageId,
    source_job_generation AS generation, source_project_authorized_at AS projectAuthorizedAt`;
  const claimWakeups = Effect.fn("BotJobStore.claimWakeups")(
    function* (bot: BotRecord, at: string) {
      const claimed = yield* sql<WakeupRow>`SELECT ${wakeupColumns} FROM y3_bot_home_wakeups
      WHERE bot_id = ${bot.id} AND home_chat_id = ${bot.homeChatId} AND status = 'dispatched' ORDER BY rowid`;
      if (claimed.length > 0) return claimed;
      const pending = yield* sql<
        WakeupRow & { eligibleAt: string }
      >`SELECT ${wakeupColumns}, eligible_at AS eligibleAt
      FROM y3_bot_home_wakeups WHERE bot_id = ${bot.id} AND home_chat_id = ${bot.homeChatId} AND status = 'pending'
      ORDER BY rowid LIMIT 12`;
      const first = pending[0];
      if (first === undefined || first.eligibleAt > at) return [];
      const [last] = yield* sql<{
        updatedAt: string;
      }>`SELECT updated_at AS updatedAt FROM y3_bot_home_wakeups
        WHERE home_chat_id = ${bot.homeChatId} AND status = 'completed' ORDER BY updated_at DESC LIMIT 1`;
      if (
        last !== undefined &&
        Date.parse(at) - Date.parse(last.updatedAt) < HOME_WAKEUP_COALESCE_MS
      )
        return [];
      const origins = new Set(pending.map((row) => row.originatingHomeMessageId));
      const [previous] = yield* sql<{
        cycle: number | null;
      }>`SELECT MAX(cycle_index) AS cycle FROM y3_bot_home_wakeups
      WHERE home_chat_id = ${bot.homeChatId} AND status IN ('dispatched', 'completed')
        AND originating_home_message_id IN ${sql.in([...origins])}`;
      const cycleIndex = Math.max(
        ...pending.map((row) => row.cycleIndex),
        (previous?.cycle ?? 0) + 1,
        origins.size === 1 ? 1 : HOME_COORDINATION_CYCLE_LIMIT + 1,
      );
      const commandId = CommandId.make(`${HOME_WAKEUP_COMMAND_PREFIX}${yield* random.uuidV4()}`);
      const messageId = MessageId.make(commandId);
      yield* sql`UPDATE y3_bot_home_wakeups SET status = 'dispatched', command_id = ${commandId},
      message_id = ${messageId}, cycle_index = ${cycleIndex}, updated_at = ${at}
      WHERE id IN ${sql.in(pending.map(({ id }) => id))}`;
      return pending.map((row) => ({ ...row, commandId, messageId, cycleIndex }));
    },
    sql.withTransaction,
    Effect.mapError(internal),
  );
  const hasPendingWakeup = Effect.fn("BotJobStore.hasPendingWakeup")(function* (botId: BotId) {
    const rows = yield* sql`SELECT 1 FROM y3_bot_home_wakeups WHERE bot_id = ${botId}
      AND status IN ('pending', 'dispatched') LIMIT 1`;
    return rows.length !== 0;
  }, Effect.mapError(internal));
  const dropWakeups = Effect.fn("BotJobStore.dropWakeups")(
    (botId: BotId, at: string, chatId?: BotChatId) =>
      sql`UPDATE y3_bot_home_wakeups SET status = 'dropped', updated_at = ${at}
      WHERE bot_id = ${botId} AND status IN ('pending', 'dispatched', 'completed') AND delivered_at IS NULL
        ${chatId === undefined ? sql`` : sql`AND source_chat_id = ${chatId}`}`.pipe(Effect.asVoid),
    Effect.mapError(internal),
  );
  const finishWakeup = Effect.fn("BotJobStore.finishWakeup")(
    (commandId: CommandId, at: string, status: "completed" | "dropped", structured = false) =>
      sql`UPDATE y3_bot_home_wakeups SET status = ${status}, updated_at = ${at}
      ${structured ? sql`, summary = event_kind, accepted_at = ${at}` : sql``}
      WHERE command_id = ${commandId} AND status = 'dispatched'`.pipe(Effect.asVoid),
    Effect.mapError(internal),
  );
  const wakeupForMessage = Effect.fn("BotJobStore.wakeupForMessage")(function* (
    homeChatId: BotChatId,
    messageId: MessageId,
  ) {
    if (!messageId.startsWith(HOME_WAKEUP_COMMAND_PREFIX)) return undefined;
    const [row] = yield* sql<
      WakeupRow & { status: "dispatched" | "completed" | "dropped" }
    >`SELECT ${wakeupColumns}, status
      FROM y3_bot_home_wakeups WHERE home_chat_id = ${homeChatId} AND message_id = ${messageId}
          ORDER BY status = 'dropped', rowid LIMIT 1`;
    return row === undefined ? undefined : { ...row, origin: "job_milestone_wakeup" as const };
  }, Effect.mapError(internal));
  const wakeupSourcesForMessage = Effect.fn("BotJobStore.wakeupSourcesForMessage")(
    (homeChatId: BotChatId, messageId: MessageId) =>
      sql<HomeWakeupSourceAuthority & { chatId: BotChatId; valid: number }>`SELECT DISTINCT
        source_chat_id AS chatId, source_job_generation AS generation,
        source_project_authorized_at AS projectAuthorizedAt,
        (status = 'dispatched' OR (status = 'completed' AND summary = event_kind)) AS valid
      FROM y3_bot_home_wakeups WHERE home_chat_id = ${homeChatId} AND message_id = ${messageId}
        AND (status = 'dispatched' OR accepted_at IS NOT NULL)`,
    Effect.mapError(internal),
  );
  const dropWakeupDelivery = Effect.fn("BotJobStore.dropWakeupDelivery")(
    (homeChatId: BotChatId, messageId: MessageId, at: string) =>
      sql`UPDATE y3_bot_home_wakeups SET status = 'dropped', updated_at = ${at}
        WHERE home_chat_id = ${homeChatId} AND message_id = ${messageId}
          AND status = 'completed' AND delivered_at IS NULL`.pipe(Effect.asVoid),
    Effect.mapError(internal),
  );
  const markWakeupDelivered = Effect.fn("BotJobStore.markWakeupDelivered")(
    (messageId: MessageId, at: string) =>
      sql`UPDATE y3_bot_home_wakeups SET delivered_at = ${at}
        WHERE message_id = ${messageId} AND status = 'completed' AND delivered_at IS NULL`.pipe(
        Effect.asVoid,
      ),
    Effect.mapError(internal),
  );
  const controlReceipt = Effect.fn("BotJobStore.controlReceipt")(function* (
    botId: BotId,
    key: string,
  ) {
    const [row] = yield* sql<{
      fingerprint: string;
      generation: number;
    }>`SELECT request_fingerprint AS fingerprint, generation
      FROM y3_bot_job_control_receipts WHERE bot_id = ${botId} AND idempotency_key = ${key}`;
    return row;
  }, Effect.mapError(internal));
  const saveControlReceipt = Effect.fn("BotJobStore.saveControlReceipt")(
    (botId: BotId, key: string, fingerprint: string, generation: number) =>
      sql`INSERT INTO y3_bot_job_control_receipts ${sql.insert({
        bot_id: botId,
        idempotency_key: key,
        request_fingerprint: fingerprint,
        generation,
      })}`.pipe(Effect.asVoid),
    Effect.mapError(internal),
  );
  return {
    receipt,
    saveReceipt,
    report,
    reportedRequests,
    listReports,
    claimWakeups,
    hasPendingWakeup,
    dropWakeups,
    finishWakeup,
    wakeupForMessage,
    wakeupSourcesForMessage,
    dropWakeupDelivery,
    markWakeupDelivered,
    controlReceipt,
    saveControlReceipt,
  };
});
