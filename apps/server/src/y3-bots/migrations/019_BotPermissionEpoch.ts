import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_bot_permission_epochs (
    thread_id TEXT PRIMARY KEY,
    epoch INTEGER NOT NULL,
    teardown_pending INTEGER NOT NULL
  )`;
});
