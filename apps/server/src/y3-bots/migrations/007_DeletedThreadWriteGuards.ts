import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Worker snapshots and batched progress can write without going through command dispatch.
  yield* sql`
    CREATE TRIGGER y3_bot_reject_deleted_thread_event
    BEFORE INSERT ON orchestration_events
    WHEN NEW.aggregate_kind = 'thread'
      AND EXISTS (SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = NEW.stream_id)
    BEGIN
      SELECT RAISE(ABORT, 'This thread is read-only because its Bot was permanently deleted.');
    END
  `;
  yield* sql`
    CREATE TRIGGER y3_bot_reject_deleted_thread_receipt
    BEFORE INSERT ON orchestration_command_receipts
    WHEN NEW.aggregate_kind = 'thread'
      AND EXISTS (SELECT 1 FROM y3_bot_deleted_threads WHERE threadId = NEW.aggregate_id)
    BEGIN
      SELECT RAISE(ABORT, 'This thread is read-only because its Bot was permanently deleted.');
    END
  `;
});
