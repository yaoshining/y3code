import {
  BotAutomation,
  BotRun,
  type BotWorkerId,
  type BotListRunsInput,
  Y3BotsError,
  type BotAutomationId,
  type BotOccurrenceId,
  type BotRunId,
} from "@t3tools/contracts/y3Bots";
import { CommandId, MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import type { BotId } from "@t3tools/contracts/botIds";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const StoredRun = Schema.Struct({
  ...BotRun.fields,
  commandId: CommandId,
  messageId: MessageId,
  turnsUsed: Schema.Int,
  originatingHomeMessageId: Schema.optionalKey(Schema.NullOr(MessageId)),
  homeCycleIndex: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  nativeRunId: Schema.optionalKey(RunId),
  publishedAt: Schema.optionalKey(BotRun.fields.updatedAt),
  configSnapshot: Schema.fromJsonString(BotRun.fields.configSnapshot),
});
export type StoredBotRun = typeof StoredRun.Type;
const automationFields = BotAutomation.members[0].fields;
const StoredAutomation = Schema.Struct({
  ...automationFields,
  enabled: Schema.Literals([0, 1]),
  needsRetarget: Schema.Literals([0, 1]),
  scheduleKind: Schema.Literals(["once", "recurring"]),
  schedule: Schema.fromJsonString(
    Schema.Union(BotAutomation.members.map((member) => member.fields.schedule)),
  ),
  bounds: Schema.fromJsonString(automationFields.bounds),
  destination: Schema.Literals(["home", "job_chat"]),
  jobChatId: Schema.NullOr(Schema.String),
  jobChatTitle: Schema.NullOr(Schema.String),
  cursorAt: Schema.NullOr(automationFields.updatedAt),
});
const encodeSchedule = Schema.encodeEffect(StoredAutomation.fields.schedule);
const encodeBounds = Schema.encodeEffect(StoredAutomation.fields.bounds);
const encodeConfig = Schema.encodeEffect(StoredRun.fields.configSnapshot);
const parseAutomation = Schema.decodeUnknownEffect(BotAutomation);
const parseAutomations = Schema.decodeUnknownEffect(Schema.Array(StoredAutomation));
const parseRuns = Schema.decodeUnknownEffect(Schema.Array(StoredRun));
const storageError = () => new Y3BotsError({ code: "internal" });

export const makeRunStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const automationSelect = sql`
    SELECT id, bot_id AS botId, name, prompt, schedule_kind AS scheduleKind,
      schedule_json AS schedule, timezone, destination, job_chat_id AS jobChatId,
      job_chat_title AS jobChatTitle, enabled, needs_retarget AS needsRetarget, bounds_json AS bounds,
      offline_policy AS offlinePolicy, next_run_at AS nextRunAt, last_run_at AS lastRunAt,
      last_run_status AS lastRunStatus, cursor_at AS cursorAt, created_at AS createdAt,
      updated_at AS updatedAt FROM y3_bot_automations
  `;
  const runSelect = sql`
    SELECT id, bot_id AS botId, automation_id AS automationId, chat_id AS chatId,
      target_thread_id AS targetThreadId, trigger_kind AS triggerKind, source,
      occurrence_id AS occurrenceId, title, command_id AS commandId, COALESCE(root_message_id, message_id) AS messageId,
      status, waiting_reason AS waitingReason, config_snapshot_json AS configSnapshot,
      result_summary AS resultSummary, error_message AS errorMessage, turns_used AS turnsUsed,
      started_at AS startedAt, finished_at AS finishedAt, created_at AS createdAt,
      updated_at AS updatedAt, worker_id AS workerId, native_run_id AS nativeRunId,
      published_at AS publishedAt, originating_home_message_id AS originatingHomeMessageId,
      home_cycle_index AS homeCycleIndex FROM y3_bot_runs
  `;
  const listAutomations = Effect.fn("BotRunStore.listAutomations")(function* (botId: BotId) {
    const rows = yield* parseAutomations(
      yield* sql`${automationSelect} WHERE bot_id = ${botId} ORDER BY created_at, id`,
    );
    return yield* Effect.forEach(
      rows,
      ({ jobChatId, jobChatTitle, destination, enabled, needsRetarget, cursorAt, ...rest }) =>
        parseAutomation({
          ...rest,
          enabled: enabled === 1,
          ...(needsRetarget === 1 ? { needsRetarget: true } : {}),
          destination:
            destination === "home"
              ? { type: destination }
              : {
                  type: destination,
                  ...(jobChatId === null ? {} : { jobChatId }),
                  ...(jobChatTitle === null ? {} : { jobChatTitle }),
                },
        }).pipe(Effect.map((automation) => ({ ...automation, cursorAt }))),
    );
  }, Effect.mapError(storageError));
  const saveAutomation = Effect.fn("BotRunStore.saveAutomation")(function* (
    automation: BotAutomation & { readonly cursorAt: string | null },
  ) {
    const values = {
      id: automation.id,
      bot_id: automation.botId,
      name: automation.name,
      prompt: automation.prompt,
      schedule_kind: automation.scheduleKind,
      schedule_json: yield* encodeSchedule(automation.schedule),
      timezone: automation.timezone,
      destination: automation.destination.type,
      job_chat_id:
        automation.destination.type === "job_chat"
          ? (automation.destination.jobChatId ?? null)
          : null,
      job_chat_title:
        automation.destination.type === "job_chat"
          ? (automation.destination.jobChatTitle ?? null)
          : null,
      enabled: automation.enabled ? 1 : 0,
      needs_retarget: automation.needsRetarget ? 1 : 0,
      bounds_json: yield* encodeBounds(automation.bounds),
      offline_policy: automation.offlinePolicy,
      next_run_at: automation.nextRunAt,
      last_run_at: automation.lastRunAt,
      last_run_status: automation.lastRunStatus,
      cursor_at: automation.cursorAt,
      created_at: automation.createdAt,
      updated_at: automation.updatedAt,
    };
    yield* sql`INSERT INTO y3_bot_automations ${sql.insert(values)} ON CONFLICT(id) DO UPDATE SET ${sql.update(values)}`;
  }, Effect.mapError(storageError));
  const parseRunRows = (rows: readonly Record<string, unknown>[]) =>
    parseRuns(
      rows.map(({ automationId, title, workerId, nativeRunId, publishedAt, ...row }) => ({
        ...(workerId === null ? {} : { workerId }),
        ...(nativeRunId === null ? {} : { nativeRunId }),
        ...(publishedAt === null ? {} : { publishedAt }),
        ...row,
        ...(automationId === null ? {} : { automationId }),
        ...(title === null ? {} : { title }),
      })),
    );
  const findByMessage = Effect.fn("BotRunStore.findByMessage")(function* (
    id: MessageId,
    workerId?: BotWorkerId,
  ) {
    const filter =
      workerId === undefined
        ? sql`message_id = ${id} AND worker_id IS NULL`
        : sql`worker_id = ${workerId} AND root_message_id = ${id}`;
    const [run] = yield* parseRunRows(yield* sql`${runSelect} WHERE ${filter}`);
    return run;
  }, Effect.mapError(storageError));
  const listRuns = Effect.fn("BotRunStore.listRuns")(function* (botId: BotId, activeOnly = false) {
    const statusFilter = activeOnly ? sql`AND status IN ('queued', 'running', 'needs_you')` : sql``;
    const rows =
      yield* sql`${runSelect} WHERE bot_id = ${botId} ${statusFilter} ORDER BY created_at DESC, rowid DESC`;
    return yield* parseRunRows(rows);
  }, Effect.mapError(storageError));
  const insertRun = Effect.fn("BotRunStore.insertRun")(function* (run: StoredBotRun) {
    yield* sql`INSERT INTO y3_bot_runs ${sql.insert({
      id: run.id,
      bot_id: run.botId,
      automation_id: run.automationId ?? null,
      worker_id: run.workerId ?? null,
      native_run_id: run.nativeRunId ?? null,
      published_at: run.publishedAt ?? null,
      started_at: run.startedAt,
      originating_home_message_id: run.originatingHomeMessageId ?? null,
      home_cycle_index: run.homeCycleIndex ?? null,
      chat_id: run.chatId,
      target_thread_id: run.targetThreadId,
      trigger_kind: run.triggerKind,
      source:
        run.source ??
        (run.workerId !== undefined
          ? "worker"
          : run.automationId !== undefined
            ? "automation"
            : "manual"),
      occurrence_id: run.occurrenceId,
      title: run.title ?? null,
      command_id: run.commandId,
      message_id: run.workerId === undefined ? run.messageId : run.id,
      root_message_id: run.workerId === undefined ? null : run.messageId,
      config_snapshot_json: yield* encodeConfig(run.configSnapshot),
      status: run.status,
      waiting_reason: run.waitingReason,
      result_summary: run.resultSummary,
      error_message: run.errorMessage,
      created_at: run.createdAt,
      updated_at: run.updatedAt,
      finished_at: run.finishedAt,
    })}`;
  }, Effect.mapError(storageError));
  const updateRun = Effect.fn("BotRunStore.updateRun")(function* (run: StoredBotRun) {
    yield* sql`UPDATE y3_bot_runs SET ${sql.update({
      status: run.status,
      waiting_reason: run.waitingReason,
      result_summary: run.resultSummary,
      error_message: run.errorMessage,
      turns_used: run.turnsUsed,
      published_at: run.publishedAt ?? null,
      started_at: run.startedAt,
      finished_at: run.finishedAt,
      updated_at: run.updatedAt,
    })} WHERE id = ${run.id}`;
  }, Effect.mapError(storageError));
  return {
    listAutomations,
    saveAutomation,
    listRuns,
    pageRuns: Effect.fn("BotRunStore.pageRuns")(function* (input: BotListRunsInput) {
      const workerScope = input.scope === "worker_followup" ? sql`IS NOT NULL` : sql`IS NULL`;
      const filter = sql`bot_id = ${input.botId} AND worker_id ${workerScope}
        ${input.scope === "automation" ? sql`AND source = 'automation' AND automation_id IS NOT NULL` : sql``}
        ${input.automationId === undefined ? sql`` : sql`AND automation_id = ${input.automationId}`}
        ${input.chatId === undefined ? sql`` : sql`AND chat_id = ${input.chatId}`}`;
      const [cursor] =
        input.cursor === undefined
          ? []
          : yield* sql<{ readonly createdAt: string; readonly position: number }>`
            SELECT created_at AS createdAt, rowid AS position FROM y3_bot_runs
            WHERE ${filter} AND id = ${input.cursor}`.pipe(Effect.mapError(storageError));
      if (input.cursor !== undefined && cursor === undefined)
        return yield* new Y3BotsError({ code: "invalid_input", botId: input.botId });
      const limit = input.limit ?? 30;
      const rows = yield* sql`${runSelect} WHERE ${filter}
        ${cursor === undefined ? sql`` : sql`AND (created_at, rowid) < (${cursor.createdAt}, ${cursor.position})`}
        ORDER BY created_at DESC, rowid DESC LIMIT ${limit + 1}`.pipe(
        Effect.mapError(storageError),
      );
      const items = yield* parseRunRows(rows.slice(0, limit)).pipe(Effect.mapError(storageError));
      return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
    }),
    latestJobResult: Effect.fn("BotRunStore.latestJobResult")(function* (
      botId: BotId,
      chatId: BotRun["chatId"],
    ) {
      const [result] = yield* sql<{ status: string; summary: string; at: string }>`
        SELECT status, COALESCE(result_summary, error_message, status) AS summary,
          COALESCE(finished_at, updated_at) AS at FROM y3_bot_runs
        WHERE bot_id = ${botId} AND chat_id = ${chatId} AND worker_id IS NULL
          AND status IN ('completed', 'failed', 'stopped', 'skipped')
        ORDER BY COALESCE(finished_at, updated_at) DESC, rowid DESC LIMIT 1`;
      return result === undefined
        ? undefined
        : { ...result, summary: result.summary.slice(0, 512) };
    }, Effect.mapError(storageError)),
    latestWorkerPublication: Effect.fn("BotRunStore.latestWorkerPublication")(function* (
      botId: BotId,
    ) {
      const [publication] = yield* sql<{ readonly text: string; readonly at: string }>`
        SELECT result_summary AS text, published_at AS at FROM y3_bot_runs
        WHERE bot_id = ${botId} AND worker_id IS NOT NULL AND published_at IS NOT NULL
          AND result_summary IS NOT NULL AND chat_id IN (
            SELECT id FROM y3_bot_chats WHERE bot_id = ${botId} AND status = 'active'
          )
        ORDER BY published_at DESC, rowid DESC LIMIT 1`;
      return publication;
    }, Effect.mapError(storageError)),
    listWorkerRuns: Effect.fn("BotRunStore.listWorkerRuns")(function* (
      workerId: BotWorkerId,
      latest?: BotRunId,
    ) {
      return yield* parseRunRows(
        yield* sql`${runSelect} WHERE worker_id = ${workerId}
        AND (published_at IS NULL OR id = ${latest ?? null}) ORDER BY rowid`,
      );
    }, Effect.mapError(storageError)),
    findByMessage,
    insertRun,
    updateRun,
    deleteAutomation: Effect.fn("BotRunStore.deleteAutomation")(function* (
      botId: BotId,
      id: BotAutomationId,
    ) {
      yield* sql`DELETE FROM y3_bot_automations WHERE id = ${id} AND bot_id = ${botId}`;
    }, Effect.mapError(storageError)),
    findRun: Effect.fn("BotRunStore.findRun")(function* (botId: BotId, id: BotRunId) {
      const [row] = yield* parseRunRows(
        yield* sql`${runSelect} WHERE bot_id = ${botId} AND id = ${id}`,
      );
      return row;
    }, Effect.mapError(storageError)),
    findOccurrence: Effect.fn("BotRunStore.findOccurrence")(function* (
      botId: BotId,
      id: BotOccurrenceId,
    ) {
      const [row] = yield* parseRunRows(
        yield* sql`${runSelect} WHERE bot_id = ${botId} AND occurrence_id = ${id}`,
      );
      return row;
    }, Effect.mapError(storageError)),
  };
});
