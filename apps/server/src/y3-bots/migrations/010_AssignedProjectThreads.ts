import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Renaming the parent retargets the old FKs. Rebuild the children against the new
  // parent before dropping the old one; DROP with live children would cascade.
  const children = ["y3_bot_workers", "y3_bot_runs", "y3_bot_native_message_authorizations"];
  const definitions = yield* sql<{ tbl_name: string; type: string; sql: string }>`
    SELECT tbl_name, type, sql FROM sqlite_schema
    WHERE tbl_name IN ${sql.in(children)} AND sql IS NOT NULL
  `;
  yield* sql`ALTER TABLE y3_bot_chats RENAME TO y3_bot_chats_009`;
  yield* sql`
    CREATE TABLE y3_bot_chats (
      id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      project_id TEXT,
      workspace_label TEXT NOT NULL,
      frozen_model_selection TEXT NOT NULL,
      permission_ceiling TEXT NOT NULL,
      status TEXT NOT NULL,
      last_read_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT,
      latest_message_preview TEXT,
      latest_activity_at TEXT,
      revocation_generation INTEGER NOT NULL DEFAULT 0,
      detached_at TEXT,
      authority_epoch INTEGER,
      CHECK (kind = 'assigned' OR (detached_at IS NULL AND authority_epoch IS NULL)),
      CHECK (kind <> 'assigned' OR (authority_epoch IS NOT NULL AND authority_epoch > 0))
    )
  `;
  yield* sql`
    INSERT INTO y3_bot_chats (
      id, bot_id, kind, title, thread_id, project_id, workspace_label, frozen_model_selection,
      permission_ceiling, status, last_read_at, created_at, updated_at, archived_at,
      latest_message_preview, latest_activity_at, revocation_generation
    ) SELECT id, bot_id, kind, title, thread_id, project_id, workspace_label,
      frozen_model_selection, permission_ceiling, status, last_read_at, created_at, updated_at,
      archived_at, latest_message_preview, latest_activity_at, revocation_generation
      FROM y3_bot_chats_009
  `;
  for (const child of children) {
    const old = sql(`${child}_009`);
    const current = sql(child);
    const definition = definitions.find(
      (entry) => entry.tbl_name === child && entry.type === "table",
    );
    if (definition === undefined)
      return yield* Effect.die(new Error(`Missing Bot table: ${child}`));
    yield* sql`ALTER TABLE ${current} RENAME TO ${old}`;
    yield* sql.unsafe(definition.sql);
    yield* sql`INSERT INTO ${current} SELECT * FROM ${old}`;
    yield* sql`DROP TABLE ${old}`;
    for (const index of definitions.filter(
      (entry) => entry.tbl_name === child && entry.type === "index",
    )) {
      yield* sql.unsafe(index.sql);
    }
  }
  yield* sql`DROP TABLE y3_bot_chats_009`;
  yield* sql`CREATE UNIQUE INDEX y3_bot_one_home ON y3_bot_chats(bot_id) WHERE kind = 'home'`;
  yield* sql`CREATE INDEX y3_bot_chats_by_bot ON y3_bot_chats(bot_id, created_at, id)`;
  yield* sql`CREATE UNIQUE INDEX y3_bot_active_chat_by_thread ON y3_bot_chats(thread_id)
    WHERE kind <> 'assigned' OR detached_at IS NULL`;
  yield* sql`CREATE TABLE IF NOT EXISTS y3_bot_thread_authority (
    thread_id TEXT PRIMARY KEY NOT NULL,
    authority_epoch INTEGER NOT NULL CHECK (authority_epoch > 0),
    restore_json TEXT
  )`;
  yield* sql`CREATE TABLE IF NOT EXISTS y3_bot_thread_authority_receipts (
    thread_id TEXT NOT NULL REFERENCES y3_bot_thread_authority(thread_id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    input_json TEXT NOT NULL,
    result_json TEXT NOT NULL,
    PRIMARY KEY (thread_id, request_id)
  )`;
});
