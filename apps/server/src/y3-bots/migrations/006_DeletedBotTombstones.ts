import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE y3_bot_deleted_backing_projects (
      projectId TEXT PRIMARY KEY NOT NULL,
      botId TEXT NOT NULL,
      botName TEXT NOT NULL,
      deletedAt TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE y3_bot_deleted_threads (
      threadId TEXT PRIMARY KEY NOT NULL,
      botId TEXT,
      chatId TEXT,
      deletedAt TEXT NOT NULL
    )
  `;
  yield* sql`
    INSERT INTO y3_bot_deleted_threads (threadId, deletedAt)
    SELECT owned.thread_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    FROM y3_bot_owned_threads owned
    WHERE NOT EXISTS (SELECT 1 FROM y3_bot_chats chat WHERE chat.thread_id = owned.thread_id)
      AND NOT EXISTS (
        SELECT 1 FROM y3_bot_workers worker WHERE worker.worker_thread_id = owned.thread_id
      )
  `;
});
