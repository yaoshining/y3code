import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE y3_bot_home_job_reports SET event_kind = 'failed' WHERE event_kind = 'blocked'`;
});
