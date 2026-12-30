import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_bot_owned_threads (thread_id TEXT PRIMARY KEY NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO y3_bot_owned_threads(thread_id) SELECT thread_id FROM y3_bot_chats`;
  yield* sql`INSERT OR IGNORE INTO y3_bot_owned_threads(thread_id) SELECT worker_thread_id FROM y3_bot_workers WHERE worker_thread_id IS NOT NULL`;
  yield* sql`CREATE TABLE y3_bot_native_message_authorizations (
    thread_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    chat_id TEXT NOT NULL REFERENCES y3_bot_chats(id) ON DELETE CASCADE,
    auth_version INTEGER NOT NULL,
    PRIMARY KEY (thread_id, message_id)
  )`;
  yield* sql`CREATE INDEX y3_bot_native_message_chat ON y3_bot_native_message_authorizations(chat_id)`;
});
