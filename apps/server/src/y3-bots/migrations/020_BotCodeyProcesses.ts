import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_bot_codey_processes (
    thread_id TEXT PRIMARY KEY,
    launch_id TEXT NOT NULL,
    pgid INTEGER NOT NULL CHECK (pgid > 1)
  )`;
});
