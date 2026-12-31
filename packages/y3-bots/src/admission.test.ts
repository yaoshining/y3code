import {
  BotAutomationId,
  BotChatId,
  BotClientRequestId,
  BotRunId,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { describe, expect, it } from "vite-plus/test";
import {
  admitBotTrigger,
  botOccurrenceId,
  botRunBudgetExhausted,
  canStartBotRunWorker,
  canTransitionBot,
  canTransitionBotAutomation,
  canTransitionBotChat,
  canTransitionBotRun,
  decideQueuedBotRun,
  DEFAULT_BOT_RUN_BOUNDS,
  invalidateQueuedBotRuns,
  type BotAdmissionInput,
} from "./admission.ts";

const botId = BotId.make("bot");
const chatId = BotChatId.make("home");
const otherChat = BotChatId.make("job");
const automationId = BotAutomationId.make("every-morning");
const runId = BotRunId.make("first");
const initial = {
  botId,
  chatId,
  botStatus: "active",
  chatStatus: "active",
  authVersion: 2,
  currentAuthVersion: 2,
  trigger: { kind: "manual" },
  hostOnline: true,
  chatBusy: false,
  runs: [],
} as const satisfies BotAdmissionInput;

describe("Bot trigger admission", () => {
  it("replays the same occurrence instead of dispatching it again", () => {
    const slotUtcMs = Date.parse("2026-10-25T02:30:00+02:00");
    const trigger = { kind: "scheduled", automationId, slotUtcMs } as const;
    expect(botOccurrenceId(trigger)).toBe(
      botOccurrenceId({ ...trigger, slotUtcMs: Date.parse("2026-10-25T00:30:00Z") }),
    );
    expect(botOccurrenceId(trigger)).not.toBe(
      botOccurrenceId({ ...trigger, slotUtcMs: Date.parse("2026-10-25T02:30:00+01:00") }),
    );
    const manual = {
      kind: "manual",
      clientRequestId: BotClientRequestId.make(botOccurrenceId(trigger)),
    } as const;
    expect(botOccurrenceId(manual)).toBe(botOccurrenceId({ ...manual }));
    expect(botOccurrenceId(manual)).not.toBe(botOccurrenceId(trigger));
    expect(admitBotTrigger({ ...initial, existingRunId: runId })).toEqual({
      type: "duplicate",
      runId,
    });
  });

  it("keeps approvals in an active slot, respects Bot/chat concurrency and bounds the queue", () => {
    const otherActive = { botId, chatId: otherChat, status: "needs_you" } as const;
    expect(admitBotTrigger(initial)).toEqual({ type: "start" });
    expect(admitBotTrigger({ ...initial, runs: [otherActive] })).toEqual({
      type: "queue",
      reason: "bot_busy",
    });
    expect(admitBotTrigger({ ...initial, chatBusy: true })).toEqual({
      type: "queue",
      reason: "chat_busy",
    });
    const queued = { botId, chatId, status: "queued" } as const;
    expect(admitBotTrigger({ ...initial, runs: [queued] })).toEqual({
      type: "queue",
      reason: "queued",
    });
    expect(admitBotTrigger({ ...initial, runs: [otherActive, queued], maxQueueDepth: 1 })).toEqual({
      type: "reject",
      reason: "queue_full",
    });
    expect(decideQueuedBotRun({ ...initial, runs: [queued] })).toEqual({ type: "start" });
  });

  it("does not admit or promote revoked work and clears only the affected queue", () => {
    const queued = {
      botId,
      chatId,
      id: runId,
      status: "queued",
      automationId,
      configSnapshot: { authVersion: 2 },
    } as const;
    const fresh = { ...queued, id: BotRunId.make("fresh"), configSnapshot: { authVersion: 3 } };
    const other = { ...queued, id: BotRunId.make("foreign"), botId: BotId.make("another") };
    expect(admitBotTrigger({ ...initial, botStatus: "paused" })).toEqual({
      type: "reject",
      reason: "bot_paused",
    });
    expect(admitBotTrigger({ ...initial, botStatus: "archived" })).toEqual({
      type: "reject",
      reason: "bot_archived",
    });
    expect(admitBotTrigger({ ...initial, automationStatus: "paused" })).toEqual({
      type: "reject",
      reason: "automation_paused",
    });
    expect(decideQueuedBotRun({ ...initial, currentAuthVersion: 3 })).toEqual({
      type: "stop",
      reason: "authorization_revoked",
    });
    expect(
      invalidateQueuedBotRuns(botId, [queued, fresh, other], {
        reason: "authorization_revoked",
        currentAuthVersion: 3,
      }),
    ).toEqual([{ runId, status: "stopped", reason: "authorization_revoked" }]);
    expect(invalidateQueuedBotRuns(botId, [queued, other], { reason: "bot_paused" })).toEqual([
      { runId, status: "stopped", reason: "bot_paused" },
    ]);
  });

  it("records missed scheduled slots as skipped rather than replaying them on recovery", () => {
    const trigger = { kind: "scheduled", slot: "current" } as const;
    expect(admitBotTrigger({ ...initial, hostOnline: false, trigger })).toEqual({
      type: "skip",
      reason: "host_offline",
      notify: false,
    });
    const missed = {
      ...initial,
      trigger: { ...trigger, slot: "missed", offlinePolicy: "skip_notify" },
    } as const;
    expect(admitBotTrigger(missed)).toEqual({ type: "skip", reason: "host_offline", notify: true });
    expect(decideQueuedBotRun(missed)).toEqual({
      type: "skip",
      reason: "host_offline",
      notify: true,
    });
    expect(admitBotTrigger({ ...initial, hostOnline: false })).toEqual({
      type: "reject",
      reason: "host_offline",
    });
  });

  it("enforces boundaries before further work and does not reopen terminal runs", () => {
    const bounds = DEFAULT_BOT_RUN_BOUNDS;
    const usage = {
      turns: bounds.maxTurns,
      elapsedMs: bounds.maxElapsedMs - 1,
      concurrentWorkers: bounds.maxConcurrentWorkers,
    };
    expect(botRunBudgetExhausted(bounds, usage)).toBe("turn_limit");
    expect(botRunBudgetExhausted(bounds, { ...usage, elapsedMs: bounds.maxElapsedMs })).toBe(
      "elapsed_limit",
    );
    expect(canStartBotRunWorker(bounds, usage)).toBe(false);
    expect(canStartBotRunWorker(bounds, { ...usage, concurrentWorkers: 0 })).toBe(true);
    expect(canTransitionBot("archived", "active")).toBe(false);
    expect(canTransitionBot("archived", "paused")).toBe(true);
    expect(canTransitionBotChat("archived", "active")).toBe(true);
    expect(canTransitionBotAutomation("paused", "enabled")).toBe(true);
    expect(canTransitionBotRun("needs_you", "running")).toBe(true);
    expect(canTransitionBotRun("skipped", "running")).toBe(false);
  });
});
