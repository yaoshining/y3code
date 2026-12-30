import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_bot_role_presets (
    id TEXT PRIMARY KEY, record TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE y3_bot_image_gen_config (
    id INTEGER PRIMARY KEY CHECK (id = 1), record TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE y3_bot_avatar_assets (
    asset_id TEXT PRIMARY KEY,
    bot_id TEXT REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('applied', 'candidate', 'upload', 'preset')),
    mime_type TEXT NOT NULL CHECK (mime_type IN ('image/png', 'image/webp')),
    filename TEXT NOT NULL UNIQUE,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    created_at TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE y3_bot_avatar_proposals (
    id TEXT PRIMARY KEY,
    bot_id TEXT REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
    record TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX y3_bot_avatar_proposals_bot ON y3_bot_avatar_proposals(bot_id)`;
  yield* sql`CREATE TABLE y3_bot_avatar_history (
    bot_id TEXT PRIMARY KEY REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
    proposal_id TEXT NOT NULL,
    previous_avatar TEXT NOT NULL,
    next_asset_id TEXT NOT NULL,
    applied_updated_at TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE y3_bot_create_proposals (
    id TEXT PRIMARY KEY, source_thread_id TEXT NOT NULL, record TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX y3_bot_create_proposals_thread ON y3_bot_create_proposals(source_thread_id)`;
});
