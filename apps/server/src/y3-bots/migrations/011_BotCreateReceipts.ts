import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Receipts must outlive permanent Bot deletion.
  yield* sql`
    CREATE TABLE y3_bot_create_receipts (
      client_request_id TEXT PRIMARY KEY NOT NULL,
      request_fingerprint TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
});
