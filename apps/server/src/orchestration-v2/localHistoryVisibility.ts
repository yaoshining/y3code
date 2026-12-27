import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

export const localHistoryVisibility = (
  sql: SqlClient.SqlClient,
  run: Statement.Fragment,
  isQueuedUserInput: Statement.Fragment,
) => sql`
  (${run}.status IS NULL OR ${run}.status <> 'rolled_back')
  AND NOT (
    COALESCE(${run}.status IN ('queued', 'cancelled'), 0)
    AND (${run}.status = 'queued' OR json_extract(${run}.payload_json, '$.startedAt') IS NULL)
    AND (${isQueuedUserInput})
  )`;
