import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_deleted_bots (bot_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO y3_deleted_bots
    SELECT botId, deletedAt FROM y3_bot_deleted_backing_projects
    UNION ALL SELECT bot_id, updated_at FROM y3_bot_deletion_jobs WHERE status = 'completed'`;
  yield* sql`CREATE INDEX y3_bot_deletion_jobs_bot_id ON y3_bot_deletion_jobs (bot_id)`;
  yield* sql`CREATE TRIGGER y3_bot_reject_tombstone_reuse BEFORE INSERT ON y3_bot_bots
    WHEN EXISTS (SELECT 1 FROM y3_deleted_bots WHERE bot_id = NEW.id)
    BEGIN SELECT RAISE(ABORT, 'This Bot was permanently deleted.'); END`;
  yield* sql`ALTER TABLE y3_bot_deleted_threads ADD COLUMN draining INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_owned_worktrees ADD COLUMN directory_identity TEXT`;
  yield* sql`DROP TRIGGER y3_bot_reject_deleted_thread_event`;
  yield* sql`DROP TRIGGER y3_bot_reject_deleted_thread_receipt`;
  // A fenced thread still needs provider and checkpoint settlement writes until it has drained.
  yield* sql`CREATE TRIGGER y3_bot_reject_deleted_thread_event
    BEFORE INSERT ON orchestration_events
    WHEN NEW.aggregate_kind = 'thread' AND EXISTS (
      SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = NEW.stream_id
        AND (draining = 0 OR NEW.event_type IN ('thread.created', 'thread.visit-recorded')
          OR (NEW.event_type = 'run.updated' AND NOT EXISTS (
            SELECT 1 FROM orchestration_v2_projection_runs
            WHERE thread_id = NEW.stream_id AND run_id = json_extract(NEW.payload_json, '$.id')
          )))
    )
    BEGIN SELECT RAISE(ABORT, 'This thread is read-only because its Bot was permanently deleted.'); END`;
  yield* sql`CREATE TRIGGER y3_bot_reject_deleted_thread_receipt
    BEFORE INSERT ON orchestration_command_receipts
    WHEN NEW.aggregate_kind = 'thread' AND EXISTS (
      SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = NEW.aggregate_id AND draining = 0
    )
    BEGIN SELECT RAISE(ABORT, 'This thread is read-only because its Bot was permanently deleted.'); END`;
});
