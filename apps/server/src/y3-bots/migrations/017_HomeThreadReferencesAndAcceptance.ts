import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE y3_bot_thread_reference_grants (
    reference_id TEXT PRIMARY KEY NOT NULL,
    bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
    home_chat_id TEXT NOT NULL REFERENCES y3_bot_chats(id) ON DELETE CASCADE,
    target_environment_id TEXT NOT NULL,
    target_thread_id TEXT NOT NULL,
    target_project_id TEXT NOT NULL,
    project_grant_revision TEXT NOT NULL,
    bot_auth_version INTEGER NOT NULL,
    source_message_id TEXT NOT NULL,
    source_context_id TEXT NOT NULL,
    read_granted INTEGER NOT NULL DEFAULT 1,
    delivery_granted INTEGER NOT NULL DEFAULT 0,
    delivery_consumed_at TEXT,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_reason TEXT,
    UNIQUE (bot_id, home_chat_id, source_message_id, source_context_id)
  )`;
  yield* sql`CREATE INDEX y3_bot_reference_home ON y3_bot_thread_reference_grants(bot_id, home_chat_id, created_at DESC)`;
  yield* sql`CREATE INDEX y3_bot_reference_target ON y3_bot_thread_reference_grants(target_thread_id, revoked_at)`;
  yield* sql`CREATE TABLE y3_bot_acceptance_deliveries (
    delivery_id TEXT PRIMARY KEY NOT NULL,
    bot_id TEXT NOT NULL REFERENCES y3_bot_bots(id) ON DELETE CASCADE,
    home_chat_id TEXT NOT NULL REFERENCES y3_bot_chats(id) ON DELETE CASCADE,
    reference_id TEXT NOT NULL REFERENCES y3_bot_thread_reference_grants(reference_id) ON DELETE CASCADE,
    target_thread_id TEXT NOT NULL,
    target_project_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    payload_hash TEXT NOT NULL,
    summary TEXT NOT NULL,
    changes TEXT NOT NULL,
    test_results TEXT NOT NULL,
    acceptance_criteria TEXT NOT NULL,
    target_message_id TEXT,
    target_run_id TEXT,
    caller_runtime_ceiling TEXT NOT NULL,
    status TEXT NOT NULL,
    verdict_note TEXT,
    verdict_by TEXT,
    verdict_updated_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (bot_id, home_chat_id, idempotency_key)
  )`;
  yield* sql`CREATE INDEX y3_bot_acceptance_home ON y3_bot_acceptance_deliveries(bot_id, home_chat_id, created_at DESC)`;
  yield* sql`CREATE INDEX y3_bot_acceptance_target ON y3_bot_acceptance_deliveries(target_thread_id, target_run_id)`;
  yield* sql`CREATE UNIQUE INDEX y3_bot_acceptance_message ON y3_bot_acceptance_deliveries(target_message_id)`;
  yield* sql`CREATE INDEX y3_bot_reference_project ON y3_bot_thread_reference_grants(target_project_id, revoked_at)`;

  // Revoke in the same transaction as the authority change, even if it is immediately reversed.
  yield* sql`CREATE TRIGGER y3_bot_reference_project_revoked
    AFTER UPDATE OF revoked_at ON y3_bot_project_authorizations
    WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET revoked_at = NEW.revoked_at, revoked_reason = 'grant_revoked'
      WHERE bot_id = NEW.bot_id AND target_project_id = NEW.project_id AND revoked_at IS NULL;
    END`;
  yield* sql`CREATE TRIGGER y3_bot_reference_project_closed
    AFTER UPDATE OF archived_at, deleted_at ON projection_projects
    WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
      OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET revoked_at = NEW.updated_at,
        revoked_reason = CASE WHEN NEW.deleted_at IS NOT NULL THEN 'target_deleted' ELSE 'target_archived' END
      WHERE target_project_id = NEW.project_id AND revoked_at IS NULL;
    END`;
  yield* sql`CREATE TRIGGER y3_bot_reference_bot_revoked
    AFTER UPDATE OF status, auth_version ON y3_bot_bots
    WHEN (OLD.status = 'active' AND NEW.status <> 'active') OR OLD.auth_version <> NEW.auth_version
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET revoked_at = NEW.updated_at, revoked_reason = 'grant_revoked'
      WHERE bot_id = NEW.id AND revoked_at IS NULL;
    END`;
  yield* sql`CREATE TRIGGER y3_bot_reference_target_closed
    AFTER UPDATE OF archived_at, deleted_at, project_id ON orchestration_v2_projection_threads
    WHEN (OLD.archived_at IS NULL AND NEW.archived_at IS NOT NULL)
      OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) OR OLD.project_id <> NEW.project_id
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET revoked_at = NEW.updated_at,
        revoked_reason = CASE WHEN NEW.deleted_at IS NOT NULL THEN 'target_deleted'
          WHEN NEW.archived_at IS NOT NULL THEN 'target_archived' ELSE 'grant_revoked' END
      WHERE target_thread_id = NEW.thread_id AND revoked_at IS NULL;
    END`;
  yield* sql`CREATE TRIGGER y3_bot_reference_target_assigned
    AFTER INSERT ON y3_bot_chats WHEN NEW.kind = 'assigned' AND NEW.detached_at IS NULL
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET revoked_at = NEW.updated_at, revoked_reason = 'grant_revoked'
      WHERE target_thread_id = NEW.thread_id AND revoked_at IS NULL;
    END`;
  yield* sql`CREATE TRIGGER y3_bot_reference_target_reassigned
    AFTER UPDATE OF detached_at ON y3_bot_chats
    WHEN NEW.kind = 'assigned' AND NEW.detached_at IS NULL AND OLD.detached_at IS NOT NULL
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET revoked_at = NEW.updated_at, revoked_reason = 'grant_revoked'
      WHERE target_thread_id = NEW.thread_id AND revoked_at IS NULL;
    END`;
  // Queued receipts already have a committed target message. Revocation never rewrites that history.
  yield* sql`CREATE TRIGGER y3_bot_acceptance_reference_revoked
    AFTER UPDATE OF revoked_at ON y3_bot_thread_reference_grants
    WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
    BEGIN
      UPDATE y3_bot_thread_reference_grants SET read_granted = 0, delivery_granted = 0
      WHERE reference_id = NEW.reference_id;
      UPDATE y3_bot_acceptance_deliveries SET status = 'revoked', updated_at = NEW.revoked_at
      WHERE reference_id = NEW.reference_id AND status = 'pending' AND target_message_id IS NULL;
    END`;
  yield* sql`CREATE INDEX y3_bot_acceptance_reference ON y3_bot_acceptance_deliveries(reference_id)`;
  yield* sql`CREATE TRIGGER y3_bot_acceptance_target_finished
    AFTER UPDATE OF status ON orchestration_v2_projection_runs
    WHEN OLD.status <> NEW.status AND NEW.status IN ('completed','failed','cancelled','interrupted','rolled_back')
    BEGIN
      UPDATE y3_bot_acceptance_deliveries
      SET status = CASE WHEN NEW.status = 'completed' THEN 'awaiting_verdict' ELSE 'failed' END,
        updated_at = COALESCE(NEW.completed_at, updated_at)
      WHERE target_thread_id = NEW.thread_id AND target_run_id = NEW.run_id
        AND status IN ('queued','delivered');
    END`;
});
