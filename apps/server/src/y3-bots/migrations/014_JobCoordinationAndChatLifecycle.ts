import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN source TEXT NOT NULL DEFAULT 'automation'`;
  yield* sql`UPDATE y3_bot_runs SET source = CASE WHEN worker_id IS NOT NULL THEN 'worker'
    WHEN automation_id IS NULL THEN 'manual' ELSE 'automation' END`;
  yield* sql`ALTER TABLE y3_bot_automations ADD COLUMN needs_retarget INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE TABLE y3_bot_job_launch_receipts (
    bot_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, chat_id TEXT NOT NULL,
    run_id TEXT NOT NULL, command_id TEXT NOT NULL, created_at TEXT NOT NULL,
    PRIMARY KEY (bot_id, idempotency_key)
  )`;
  yield* sql`CREATE TABLE y3_bot_home_job_reports (
    report_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, job_chat_id TEXT NOT NULL,
    job_title TEXT NOT NULL, project_id TEXT, run_id TEXT NOT NULL, event_kind TEXT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE, summary TEXT NOT NULL, pending_request_id TEXT,
    created_at TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX y3_bot_home_job_reports_bot ON y3_bot_home_job_reports (bot_id, created_at DESC)`;
  yield* sql`CREATE TABLE y3_bot_chat_deletion_jobs (
    deletion_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL, chat_id TEXT NOT NULL,
    client_request_id TEXT NOT NULL, status TEXT NOT NULL, snapshot_json TEXT NOT NULL,
    preserved_worktrees_json TEXT NOT NULL, completed_steps_json TEXT NOT NULL,
    last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (bot_id, chat_id)
  )`;
});
