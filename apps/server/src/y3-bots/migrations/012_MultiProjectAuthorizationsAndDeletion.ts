import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE y3_bot_bots ADD COLUMN project_revocation_version INTEGER NOT NULL DEFAULT 0`;
  yield* sql`ALTER TABLE y3_bot_memory_revisions ADD COLUMN scope_project_id TEXT`;
  yield* sql`CREATE TABLE y3_bot_project_authorizations (
    bot_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    authorized_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    revoked_at TEXT,
    cleanup_pending INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bot_id, project_id)
  )`;
  yield* sql`INSERT INTO y3_bot_project_authorizations (bot_id, project_id, authorized_at, updated_at)
    SELECT id, project_id, created_at, updated_at FROM y3_bot_bots
    WHERE workspace_mode = 'project' AND project_id IS NOT NULL`;
  yield* sql`CREATE TABLE y3_bot_deletion_jobs (
    job_id TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    status TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    preserved_worktrees_json TEXT NOT NULL,
    completed_steps_json TEXT NOT NULL,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`;
  yield* sql`CREATE TABLE y3_bot_owned_worktrees (
    worktree_path TEXT PRIMARY KEY,
    bot_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    chat_id TEXT,
    thread_id TEXT,
    created_at TEXT NOT NULL
  )`;
});
