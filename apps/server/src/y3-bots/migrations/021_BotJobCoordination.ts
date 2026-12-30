import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_codey_processes ADD COLUMN leader_identity TEXT`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN job_control TEXT NOT NULL DEFAULT 'open'`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN job_control_generation INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN job_drain_pending INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN latest_progress_text TEXT`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN latest_progress_at TEXT`;
  yield* sql`CREATE INDEX y3_bot_chats_pending_job_drain ON y3_bot_chats (bot_id)
    WHERE kind = 'job' AND job_drain_pending = 1`;
  yield* sql`ALTER TABLE y3_bot_job_launch_receipts ADD COLUMN request_fingerprint TEXT`;
  yield* sql`ALTER TABLE y3_bot_home_job_reports ADD COLUMN blocked_reason TEXT`;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN originating_home_message_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN home_cycle_index INTEGER`;
  yield* sql`CREATE TABLE y3_bot_home_wakeups (
    id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, home_chat_id TEXT NOT NULL,
    originating_home_message_id TEXT, source_chat_id TEXT NOT NULL, source_run_id TEXT,
    source_job_generation INTEGER NOT NULL, source_project_authorized_at TEXT,
    event_kind TEXT NOT NULL CHECK (event_kind IN ('completed', 'failed', 'blocked', 'needs_you')),
    dedupe_key TEXT NOT NULL UNIQUE, summary TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'dispatched', 'completed', 'dropped')),
    eligible_at TEXT NOT NULL, command_id TEXT, message_id TEXT, accepted_at TEXT, delivered_at TEXT,
    cycle_index INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX y3_bot_home_job_reports_requests ON y3_bot_home_job_reports (run_id, event_kind)`;
  yield* sql`CREATE INDEX y3_bot_home_wakeups_command ON y3_bot_home_wakeups (command_id)`;
  yield* sql`CREATE INDEX y3_bot_home_wakeups_cooldown ON y3_bot_home_wakeups (home_chat_id, status, updated_at DESC)`;
  yield* sql`CREATE INDEX y3_bot_home_wakeups_pending ON y3_bot_home_wakeups (bot_id, status, eligible_at)`;
  yield* sql`CREATE INDEX y3_bot_home_wakeups_message ON y3_bot_home_wakeups (home_chat_id, message_id)`;
  yield* sql`CREATE INDEX y3_bot_home_wakeups_origin ON y3_bot_home_wakeups (home_chat_id, originating_home_message_id, cycle_index)`;
  yield* sql`CREATE TABLE y3_bot_job_host_grants (
    request_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    source_message_id TEXT, reason TEXT NOT NULL, task_prompt TEXT NOT NULL, request_fingerprint TEXT NOT NULL DEFAULT '',
    idempotency_key TEXT NOT NULL, target_run_id TEXT, expected_job_generation INTEGER NOT NULL,
    scope_epoch INTEGER NOT NULL, state TEXT NOT NULL CHECK (state IN ('requested', 'granted', 'revoking', 'closed')),
    close_reason TEXT, server_boot_id TEXT NOT NULL, requested_at TEXT NOT NULL, expires_at TEXT NOT NULL,
    confirmed_at TEXT, revoked_at TEXT, closed_at TEXT,
    teardown_unconfirmed INTEGER NOT NULL DEFAULT 0, UNIQUE (chat_id, idempotency_key)
  )`;
  yield* sql`CREATE UNIQUE INDEX y3_bot_job_host_grants_one_open ON y3_bot_job_host_grants (chat_id)
    WHERE state <> 'closed'`;
  yield* sql`CREATE INDEX y3_bot_job_host_grants_open_by_bot ON y3_bot_job_host_grants (bot_id)
    WHERE state <> 'closed'`;
  yield* sql`CREATE TABLE y3_bot_message_response_authority (
    thread_id TEXT NOT NULL, message_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    generation INTEGER NOT NULL, permission_epoch INTEGER NOT NULL,
    PRIMARY KEY (thread_id, message_id)
  )`;
  yield* sql`CREATE TABLE y3_bot_job_control_receipts (
    bot_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, request_fingerprint TEXT NOT NULL,
    generation INTEGER NOT NULL, PRIMARY KEY (bot_id, idempotency_key)
  )`;
});
