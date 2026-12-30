import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN latest_followup_run_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN authority_revoked INTEGER NOT NULL DEFAULT 0`;
  yield* sql`UPDATE y3_bot_workers SET authority_revoked = 1 WHERE chat_id IN (
    SELECT id FROM y3_bot_chats WHERE status = 'archived'
  )`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN revocation_generation INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN worker_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN root_message_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN native_run_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_runs ADD COLUMN published_at TEXT`;
  yield* sql`CREATE UNIQUE INDEX y3_bot_run_worker_message ON y3_bot_runs(worker_id, root_message_id)
    WHERE worker_id IS NOT NULL`;
  yield* sql`CREATE INDEX y3_bot_unpublished_worker_runs ON y3_bot_runs(bot_id, worker_id)
    WHERE worker_id IS NOT NULL AND published_at IS NULL`;
  yield* sql`CREATE INDEX y3_bot_published_worker_runs ON y3_bot_runs(bot_id, published_at DESC)
    WHERE worker_id IS NOT NULL AND published_at IS NOT NULL`;
  yield* sql`CREATE INDEX y3_bot_unsettled_workers ON y3_bot_workers(bot_id)
    WHERE status IN ('queued', 'running', 'needs_you')`;
});
