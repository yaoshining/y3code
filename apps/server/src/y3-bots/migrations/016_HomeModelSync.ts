import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_chats ADD COLUMN home_model_sync_pending INTEGER NOT NULL DEFAULT 0`;
});
