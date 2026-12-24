import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN latest_message_preview TEXT`;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN latest_activity_at TEXT`;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN request_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN command_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN autonomous_run_id TEXT`;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN auth_version INTEGER NOT NULL DEFAULT 0`;
  yield* sql`CREATE UNIQUE INDEX y3_bot_worker_request ON y3_bot_workers(bot_id, request_id)`;
});
