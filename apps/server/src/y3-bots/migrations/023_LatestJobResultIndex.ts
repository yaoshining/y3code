import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS y3_bot_runs_latest_job_result
    ON y3_bot_runs (bot_id, chat_id, COALESCE(finished_at, updated_at) DESC)
    WHERE worker_id IS NULL AND status IN ('completed', 'failed', 'stopped', 'skipped')`;
});
