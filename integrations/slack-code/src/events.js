import { boundedId, EVENT_NAMES, LIVE, requireThat, TERMINAL } from "./protocol.js";

const APPROVAL_OUTCOMES = ["approved", "rejected", "revoked", "expired"];
const RESOLUTIONS = ["resolved", "expired", "cancelled"];

export function checkedPage(page, row, name, cursor) {
  requireThat(
    typeof page?.cursor === "string" &&
      page.cursor.length > 0 &&
      page.cursor.length <= 512 &&
      typeof page.truncated === "boolean" &&
      typeof page.hasMore === "boolean" &&
      Array.isArray(page.events) &&
      page.events.length <= 32 &&
      (!page.hasMore || page.events.length > 0) &&
      (page.events.length === 0 || page.cursor !== cursor),
  );
  for (const event of page.events) {
    const data = event?.data;
    requireThat(
      data?.environmentId === row.binding.environmentId &&
        data.projectId === row.binding.projectId &&
        data.threadId === row.threadId &&
        data.type === name &&
        data.isSubagentChild === false &&
        data.parentThreadId === null &&
        boundedId(data.id) &&
        Number.isFinite(Date.parse(data.occurredAt)),
    );
    if (name === "thread.run_settled") {
      requireThat(boundedId(data.runId) && TERMINAL.includes(data.outcome));
    } else {
      requireThat(boundedId(data.requestId) && ["user_input", "approval"].includes(data.kind));
      if (name === "thread.input_resolved") {
        requireThat(
          RESOLUTIONS.includes(data.resolution) &&
            (data.approvalOutcome === undefined ||
              APPROVAL_OUTCOMES.includes(data.approvalOutcome)),
        );
      }
    }
  }
  return page;
}

export function checkedThread(read, row) {
  const thread = read?.thread;
  requireThat(
    thread?.threadId === row.threadId &&
      thread.projectId === row.binding.projectId &&
      thread.parentThreadId === null &&
      thread.archived === false &&
      thread.movedTo === undefined &&
      thread.runtimeMode === "approval-required" &&
      thread.runCount === read.recentRuns?.length &&
      [0, 1].includes(thread.runCount) &&
      Number.isSafeInteger(thread.pendingRequestCount) &&
      thread.pendingRequestCount >= 0 &&
      (thread.pendingQuestionRequestIds === undefined ||
        (Array.isArray(thread.pendingQuestionRequestIds) &&
          thread.pendingQuestionRequestIds.every(boundedId))),
  );
  return thread;
}

export function checkedRun(read, row) {
  const run = read.recentRuns[0];
  requireThat(
    run?.runId === row.runId &&
      read.thread.latestRunId === row.runId &&
      [...LIVE, ...TERMINAL].includes(run.status) &&
      Number.isFinite(Date.parse(run.requestedAt)),
  );
  return run;
}

export function project(row, pages, thread, run, gap) {
  if (row.terminal != null) requireThat(row.terminal === run.status);
  if (TERMINAL.includes(run.status)) row.terminal = run.status;
  if (gap) {
    row.approvals = row.approvals.filter((entry) => entry.outcome !== "pending");
    row.lastResolution = null;
  }
  const canBePending =
    !row.terminal &&
    thread.activeRunId === row.runId &&
    thread.pendingRequestCount > (thread.pendingQuestionRequestIds?.length ?? 0);
  for (const name of EVENT_NAMES) {
    const page = pages[name];
    const recovering = row.feeds[name].recovering || gap;
    row.feeds[name] = { cursor: page.cursor, recovering: recovering && page.hasMore };
    for (const { data } of page.events) {
      if (row.seen.includes(data.id)) continue;
      requireThat(row.seen.length < 4096, "reconciliation-required");
      row.seen.push(data.id);
      if (name === "thread.run_settled") {
        if (data.runId === row.runId) requireThat(row.terminal === data.outcome);
        continue;
      }
      if (
        gap ||
        recovering ||
        data.kind !== "approval" ||
        Date.parse(data.occurredAt) < Date.parse(run.requestedAt)
      )
        continue;
      const i = row.approvals.findIndex((entry) => entry.id === data.requestId);
      if (name === "thread.input_resolved") {
        const outcome = data.approvalOutcome ?? data.resolution;
        if (i >= 0 && row.approvals[i].outcome !== "pending") continue;
        const entry = { id: data.requestId, outcome };
        if (i < 0) row.approvals.push(entry);
        else row.approvals[i] = entry;
        row.lastResolution = outcome;
      } else if (i < 0 && canBePending) {
        row.approvals.push({ id: data.requestId, outcome: "pending" });
      }
    }
  }
  const pending =
    !gap && canBePending && row.approvals.some((entry) => entry.outcome === "pending");
  if (!pending) row.approvals = row.approvals.filter((entry) => entry.outcome !== "pending");
  const status =
    row.terminal === "completed"
      ? "closed"
      : row.terminal || pending || run.status === "waiting"
        ? "suspended"
        : run.status === "running"
          ? "active"
          : "processing";
  const text = row.terminal
    ? `Y3 Code run ${row.terminal}. Results remain in Y3 Code.`
    : pending
      ? "Waiting for approval in Y3 Code."
      : run.status === "waiting"
        ? "Y3 Code is waiting."
        : "Y3 Code is processing the request.";
  return {
    status,
    text: !pending && row.lastResolution ? `${text} Approval: ${row.lastResolution}.` : text,
  };
}
