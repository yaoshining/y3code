import { MessageId, RunId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import {
  observeTimelineRun,
  readTimelineDisclosures,
  readTimelinePosition,
  rememberTimelineDisclosures,
  rememberTimelinePosition,
  type RememberedTimelineDisclosures,
} from "./timelineScrollAnchoring";

describe("observeTimelineRun", () => {
  const existing = {
    threadKey: "environment:thread",
    hydrated: true,
    runId: RunId.make("existing-run"),
    queued: false,
    messageId: MessageId.make("existing-message"),
  };
  const next = {
    ...existing,
    runId: RunId.make("new-run"),
    messageId: MessageId.make("new-message"),
  };

  it("does not mistake delayed hydration for a newly started turn", () => {
    const loading = { ...existing, hydrated: false, runId: null, messageId: null };
    const opened = observeTimelineRun(null, loading);
    const stillLoading = observeTimelineRun(opened.observation, loading);
    const hydrated = observeTimelineRun(stillLoading.observation, existing);
    expect(hydrated.anchorMessageId).toBeNull();
    expect(observeTimelineRun(hydrated.observation, next).anchorMessageId).toBe(next.messageId);
  });

  it("waits for a new run's user message and frames it only once", () => {
    const opened = observeTimelineRun(null, existing);
    const waiting = observeTimelineRun(opened.observation, { ...next, messageId: null });
    expect(waiting.anchorMessageId).toBeNull();
    const ready = observeTimelineRun(waiting.observation, next);
    expect(ready.anchorMessageId).toBe(next.messageId);
    expect(observeTimelineRun(ready.observation, next).anchorMessageId).toBeNull();
  });

  it("waits for a queued run to start before framing it", () => {
    const opened = observeTimelineRun(null, { ...existing, queued: true });
    expect(opened.anchorMessageId).toBeNull();
    expect(observeTimelineRun(opened.observation, existing).anchorMessageId).toBe(
      existing.messageId,
    );
  });
});

describe("timeline disclosures", () => {
  const snapshot = (groups: readonly string[]): RememberedTimelineDisclosures => ({
    runs: { expandedRunIds: new Set(), autoExpandedRunId: null },
    workGroups: new Set(groups),
    attempts: new Set(),
    workGroupState: { scrollPositions: new Map(), expandedEntries: new Set() },
  });

  it("remembers independent parent and fork disclosures before scroll measurement", () => {
    const parent = "disclosures:parent";
    const fork = "disclosures:fork";
    const collapsed = snapshot(["work"]);
    const expanded = snapshot([]);
    rememberTimelineDisclosures(parent, collapsed);
    rememberTimelineDisclosures(fork, expanded);
    expect(readTimelinePosition(parent)).toBeUndefined();
    expect(readTimelineDisclosures(parent)).toBe(collapsed);
    expect(readTimelineDisclosures(fork)).toBe(expanded);

    // A later scroll/follow update cannot overwrite the selected disclosure.
    rememberTimelinePosition(
      parent,
      { rowId: "row", offsetWithinRow: 0, scrollOffset: 20, atEnd: false },
      false,
    );
    expect(readTimelinePosition(parent)?.scrollOffset).toBe(20);
    expect(readTimelineDisclosures(parent)).toBe(collapsed);
    expect(readTimelineDisclosures(fork)).toBe(expanded);
  });

  it("bounds remembered disclosures without changing remembered scroll positions", () => {
    const oldest = "disclosures:oldest";
    const state = snapshot([]);
    rememberTimelineDisclosures(oldest, state);
    rememberTimelinePosition(
      oldest,
      { rowId: "row", offsetWithinRow: 0, scrollOffset: 20, atEnd: false },
      false,
    );
    for (let i = 0; i < 100; i++) {
      rememberTimelineDisclosures(`disclosures:new-${i}`, state);
    }
    expect(readTimelineDisclosures(oldest)).toBeUndefined();
    expect(readTimelinePosition(oldest)?.scrollOffset).toBe(20);
    expect(readTimelineDisclosures("disclosures:new-99")).toBe(state);
  });
});
