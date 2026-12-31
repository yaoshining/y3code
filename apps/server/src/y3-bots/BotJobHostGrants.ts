import {
  type BotChatId,
  type BotJobHostGrantSummary,
  type BotRequestJobHostAccessInput,
  Y3BotsError,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as SqlClient from "effect/sql/SqlClient";

export const JOB_HOST_MESSAGE_PREFIX = "y3-bot-job-host:";
export const jobHostMessageId = (requestId: string) => `${JOB_HOST_MESSAGE_PREFIX}${requestId}`;
export const JOB_HOST_TTL_MS = 15 * 60 * 1000;
export const fingerprintRequest = Effect.fn("BotJobHostGrants.fingerprintRequest")(function* (
  reason: string,
  taskPrompt: string,
) {
  const bytes = new TextEncoder().encode(`${reason.length}:${reason}${taskPrompt}`);
  const digest = yield* Effect.promise(() => crypto.subtle.digest("SHA-256", bytes));
  return Hex.encode(new Uint8Array(digest));
});
export type JobHostCloseReason = NonNullable<BotJobHostGrantSummary["closeReason"]>;

interface GrantRow {
  readonly request_id: string;
  readonly bot_id: BotId;
  readonly chat_id: BotChatId;
  readonly reason: string;
  readonly task_prompt: string;
  readonly request_fingerprint: string;
  readonly target_run_id: RunId | null;
  readonly expected_job_generation: number;
  readonly scope_epoch: number;
  readonly state: BotJobHostGrantSummary["state"];
  readonly close_reason: JobHostCloseReason | null;
  readonly server_boot_id: string;
  readonly requested_at: string;
  readonly expires_at: string;
  readonly confirmed_at: string | null;
  readonly revoked_at: string | null;
  readonly closed_at: string | null;
  readonly teardown_unconfirmed: number;
}

export const summarize = (row: GrantRow, includeReview = false): BotJobHostGrantSummary => ({
  requestId: row.request_id,
  botId: row.bot_id,
  chatId: row.chat_id,
  reason: row.reason,
  ...(includeReview && row.state === "requested"
    ? { taskPrompt: row.task_prompt, intentSummary: row.task_prompt.slice(0, 500).trimEnd() }
    : {}),
  state: row.state,
  ...(row.close_reason === null ? {} : { closeReason: row.close_reason }),
  ...(row.target_run_id === null ? {} : { targetRunId: row.target_run_id }),
  expectedJobGeneration: row.expected_job_generation,
  scopeEpoch: row.scope_epoch,
  requestedAt: row.requested_at,
  expiresAt: row.expires_at,
  ...(row.confirmed_at === null ? {} : { confirmedAt: row.confirmed_at }),
  ...(row.revoked_at === null ? {} : { revokedAt: row.revoked_at }),
  ...(row.closed_at === null ? {} : { closedAt: row.closed_at }),
  teardownUnconfirmed: row.teardown_unconfirmed !== 0,
});

const mapError = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Could not access Job Host grant storage", { cause }),
    ),
    Effect.mapError(() => new Y3BotsError({ code: "internal" })),
  );

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return {
    active: Effect.fn("BotJobHostGrants.active")((chatId: BotChatId) =>
      sql<GrantRow>`SELECT * FROM y3_bot_job_host_grants WHERE chat_id = ${chatId} AND state <> 'closed'`.pipe(
        mapError,
        Effect.map((rows) => rows[0]),
      ),
    ),
    listActive: Effect.fn("BotJobHostGrants.listActive")((botId: BotId) =>
      sql<GrantRow>`SELECT * FROM y3_bot_job_host_grants WHERE bot_id = ${botId} AND state <> 'closed'
        ORDER BY requested_at, request_id`.pipe(mapError),
    ),
    byKey: Effect.fn("BotJobHostGrants.byKey")((chatId: BotChatId, key: string) =>
      sql<GrantRow>`SELECT * FROM y3_bot_job_host_grants WHERE chat_id = ${chatId} AND idempotency_key = ${key}`.pipe(
        mapError,
        Effect.map((rows) => rows[0]),
      ),
    ),
    find: Effect.fn("BotJobHostGrants.find")((requestId: string) =>
      sql<GrantRow>`SELECT * FROM y3_bot_job_host_grants WHERE request_id = ${requestId}`.pipe(
        mapError,
        Effect.map((rows) => rows[0]),
      ),
    ),
    insert: Effect.fn("BotJobHostGrants.insert")(
      (
        input: typeof BotRequestJobHostAccessInput.Type & {
          readonly botId: BotId;
          readonly requestId: string;
          readonly bootId: string;
          readonly sourceMessageId: MessageId;
          readonly requestFingerprint: string;
          readonly generation: number;
          readonly epoch: number;
          readonly requestedAt: string;
          readonly expiresAt: string;
        },
      ) =>
        sql`INSERT INTO y3_bot_job_host_grants (
        request_id, bot_id, chat_id, source_message_id, reason, task_prompt, request_fingerprint, idempotency_key,
        expected_job_generation, scope_epoch, state, server_boot_id, requested_at, expires_at
      ) VALUES (${input.requestId}, ${input.botId}, ${input.chatId}, ${input.sourceMessageId},
        ${input.reason}, ${input.taskPrompt}, ${input.requestFingerprint}, ${input.idempotencyKey}, ${input.generation}, ${input.epoch},
        'requested', ${input.bootId}, ${input.requestedAt}, ${input.expiresAt})`.pipe(
          mapError,
          Effect.asVoid,
        ),
    ),
    grant: Effect.fn("BotJobHostGrants.grant")(
      (requestId: string, runId: RunId, epoch: number, at: string, bootId: string) =>
        sql`UPDATE y3_bot_job_host_grants SET state = 'granted', server_boot_id = ${bootId},
        task_prompt = '', confirmed_at = ${at}, target_run_id = ${runId}, scope_epoch = ${epoch}
        WHERE request_id = ${requestId} AND state = 'requested'`.pipe(mapError, Effect.asVoid),
    ),
    fence: Effect.fn("BotJobHostGrants.fence")(
      (requestId: string, reason: JobHostCloseReason, at: string) =>
        sql`UPDATE y3_bot_job_host_grants SET state = 'revoking', close_reason = ${reason},
        task_prompt = '', revoked_at = ${at}, teardown_unconfirmed = 1, scope_epoch = scope_epoch + 1
        WHERE request_id = ${requestId} AND state = 'granted' RETURNING request_id`.pipe(
          mapError,
          Effect.map((rows) => rows.length > 0),
        ),
    ),
    close: Effect.fn("BotJobHostGrants.close")(
      (requestId: string, reason: JobHostCloseReason, at: string) =>
        sql`UPDATE y3_bot_job_host_grants SET state = 'closed', close_reason = COALESCE(close_reason, ${reason}),
        task_prompt = '', closed_at = ${at}, teardown_unconfirmed = 0
        WHERE request_id = ${requestId} AND state IN ('requested', 'revoking')`.pipe(
          mapError,
          Effect.asVoid,
        ),
    ),
  };
});
