import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_bot_skill_authorizations (
    bot_id TEXT PRIMARY KEY REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
    pins TEXT NOT NULL
  )`;
});
