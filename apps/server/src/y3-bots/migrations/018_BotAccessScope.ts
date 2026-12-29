import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN access_scope TEXT NOT NULL DEFAULT 'workspace'
    CHECK (access_scope IN ('workspace', 'host'))`;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN access_scope_granted_at TEXT`;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN access_scope_revoked_at TEXT`;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN access_scope_epoch INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN host_access_revoking INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN host_access_error TEXT`;
});
