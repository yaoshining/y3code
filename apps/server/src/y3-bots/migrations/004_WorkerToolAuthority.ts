import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_workers ADD COLUMN tool_allowlist TEXT NOT NULL DEFAULT '{"skills":[],"mcpServers":[]}'`;
});
