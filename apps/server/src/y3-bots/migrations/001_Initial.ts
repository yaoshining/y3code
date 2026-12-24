import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE y3_bot_bots (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      avatar TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL,
      host_environment_id TEXT NOT NULL,
      workspace_mode TEXT NOT NULL,
      project_id TEXT,
      backing_project_id TEXT,
      default_model_selection TEXT NOT NULL,
      permission_ceiling TEXT NOT NULL,
      enabled_skills TEXT NOT NULL,
      enabled_mcp_servers TEXT NOT NULL,
      home_chat_id TEXT NOT NULL,
      auth_version INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE y3_bot_chats (
      id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      thread_id TEXT NOT NULL UNIQUE,
      project_id TEXT,
      workspace_label TEXT NOT NULL,
      frozen_model_selection TEXT NOT NULL,
      permission_ceiling TEXT NOT NULL,
      status TEXT NOT NULL,
      last_read_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      archived_at TEXT
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX y3_bot_one_home ON y3_bot_chats(bot_id) WHERE kind = 'home'
  `;
  yield* sql`CREATE INDEX y3_bot_chats_by_bot ON y3_bot_chats(bot_id, created_at, id)`;
  yield* sql`
    CREATE TABLE y3_bot_workers (
      id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL REFERENCES y3_bot_chats(id) ON DELETE CASCADE,
      origin_thread_id TEXT NOT NULL,
      task_id TEXT UNIQUE,
      worker_thread_id TEXT UNIQUE,
      title TEXT NOT NULL,
      provider_instance_id TEXT NOT NULL,
      model TEXT NOT NULL,
      worktree_path TEXT,
      branch TEXT,
      pr_url TEXT,
      permission_ceiling TEXT NOT NULL,
      status TEXT NOT NULL,
      waiting_reason TEXT,
      summary TEXT,
      reported_back_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX y3_bot_workers_by_bot ON y3_bot_workers(bot_id, created_at, id)`;
  yield* sql`
    CREATE TABLE y3_bot_automations (
      id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      schedule_kind TEXT NOT NULL,
      schedule_json TEXT NOT NULL,
      timezone TEXT NOT NULL,
      destination TEXT NOT NULL,
      job_chat_id TEXT,
      job_chat_title TEXT,
      enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
      bounds_json TEXT NOT NULL,
      offline_policy TEXT NOT NULL,
      next_run_at TEXT,
      last_run_at TEXT,
      last_run_status TEXT,
      cursor_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX y3_bot_automations_by_bot ON y3_bot_automations(bot_id, created_at, id)`;
  yield* sql`
    CREATE INDEX y3_bot_due_automations ON y3_bot_automations(next_run_at)
      WHERE enabled = 1 AND next_run_at IS NOT NULL
  `;
  yield* sql`
    CREATE TABLE y3_bot_runs (
      id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
      automation_id TEXT,
      chat_id TEXT NOT NULL REFERENCES y3_bot_chats(id) ON DELETE CASCADE,
      target_thread_id TEXT NOT NULL,
      trigger_kind TEXT NOT NULL,
      occurrence_id TEXT NOT NULL,
      title TEXT,
      command_id TEXT NOT NULL UNIQUE,
      message_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL,
      waiting_reason TEXT,
      config_snapshot_json TEXT NOT NULL,
      result_summary TEXT,
      error_message TEXT,
      turns_used INTEGER NOT NULL DEFAULT 0,
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (bot_id, occurrence_id)
    )
  `;
  yield* sql`CREATE INDEX y3_bot_runs_by_bot ON y3_bot_runs(bot_id, created_at, id)`;
  yield* sql`
    CREATE TABLE y3_bot_memory_revisions (
      revision_id TEXT PRIMARY KEY NOT NULL,
      bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
      path TEXT NOT NULL,
      version INTEGER NOT NULL,
      author TEXT NOT NULL,
      summary TEXT,
      rolled_back_from_version INTEGER,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (bot_id, path, version)
    )
  `;
});
