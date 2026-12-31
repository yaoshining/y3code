import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // A standalone rejection has no event to trip the deletion fence while draining.
  // Leave accepted receipts to the transactional deletion and settlement paths.
  yield* sql`
    CREATE TRIGGER IF NOT EXISTS y3_bot_reject_non_drain_receipt
    BEFORE INSERT ON orchestration_command_receipts
    WHEN NEW.aggregate_kind = 'thread' AND NEW.status = 'rejected' AND NEW.command_type NOT IN (
      'thread.stop', 'run.interrupt', 'queued-run.cancel', 'thread.background-work.settle',
      'subagent.stop', 'provider-session.detach', 'delegated_task.completion-delivery.dispose'
    ) AND EXISTS (
      SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = NEW.aggregate_id
    )
    BEGIN SELECT RAISE(ABORT, 'This thread is read-only because its Bot was permanently deleted.'); END
  `;
});
