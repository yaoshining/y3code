import {
  BotOccurrenceId,
  type BotAutomationId,
  type BotAutomationStatus,
  type BotChatId,
  type BotChatStatus,
  type BotClientRequestId,
  type BotConnectorId,
  type BotOfflinePolicy,
  type BotRun,
  type BotRunBounds,
  type BotRunId,
  type BotRunStatus,
  type BotStatus,
  type BotWaitingReason,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";

export type BotOccurrence =
  | { readonly kind: "manual"; readonly clientRequestId: BotClientRequestId }
  | {
      readonly kind: "scheduled";
      readonly automationId: BotAutomationId;
      readonly slotUtcMs: number;
    }
  | { readonly kind: "event"; readonly connectorId: BotConnectorId; readonly eventId: string };

export function botOccurrenceId(occurrence: BotOccurrence): BotOccurrenceId {
  switch (occurrence.kind) {
    case "manual":
      return BotOccurrenceId.make(JSON.stringify(["manual", occurrence.clientRequestId]));
    case "scheduled":
      if (!Number.isSafeInteger(occurrence.slotUtcMs) || Math.abs(occurrence.slotUtcMs) > 8.64e15) {
        throw new RangeError("Expected a UTC slot in epoch milliseconds.");
      }
      return BotOccurrenceId.make(
        JSON.stringify(["scheduled", occurrence.automationId, occurrence.slotUtcMs]),
      );
    case "event":
      return BotOccurrenceId.make(
        JSON.stringify(["event", occurrence.connectorId, occurrence.eventId]),
      );
  }
}

export const DEFAULT_BOT_RUN_BOUNDS = {
  maxTurns: 4,
  maxElapsedMs: 15 * 60_000,
  maxConcurrentWorkers: 1,
  maxQueueDepth: 4,
} as const satisfies BotRunBounds;

export function botRunOccupiesSlot(status: BotRunStatus): boolean {
  return status === "running" || status === "needs_you";
}

type QueuedRun = Pick<BotRun, "id" | "botId" | "chatId" | "automationId" | "status"> & {
  readonly configSnapshot: Pick<BotRun["configSnapshot"], "authVersion">;
};

type BlockReason = Extract<
  BotWaitingReason,
  "bot_paused" | "bot_archived" | "chat_archived" | "automation_paused" | "authorization_revoked"
>;

type QueueInvalidation =
  | { readonly reason: "bot_paused" | "bot_archived" }
  | { readonly reason: "chat_archived"; readonly chatId: BotChatId }
  | { readonly reason: "automation_paused"; readonly automationId: BotAutomationId }
  | { readonly reason: "authorization_revoked"; readonly currentAuthVersion: number | null };

export function invalidateQueuedBotRuns(
  botId: BotId,
  runs: readonly QueuedRun[],
  invalidation: QueueInvalidation,
) {
  return runs.flatMap((run) => {
    if (run.botId !== botId || run.status !== "queued") return [];
    switch (invalidation.reason) {
      case "chat_archived":
        if (run.chatId !== invalidation.chatId) return [];
        break;
      case "automation_paused":
        if (run.automationId !== invalidation.automationId) return [];
        break;
      case "authorization_revoked":
        if (run.configSnapshot.authVersion === invalidation.currentAuthVersion) return [];
        break;
    }
    return [{ runId: run.id, status: "stopped" as const, reason: invalidation.reason }];
  });
}

export interface BotAdmissionGate {
  readonly botStatus: BotStatus;
  readonly chatStatus: BotChatStatus;
  readonly automationStatus?: BotAutomationStatus;
  readonly authVersion: number;
  readonly currentAuthVersion: number | null;
}

export function botAdmissionBlock(gate: BotAdmissionGate): BlockReason | null {
  if (gate.currentAuthVersion === null || gate.authVersion !== gate.currentAuthVersion)
    return "authorization_revoked";
  if (gate.botStatus === "archived") return "bot_archived";
  if (gate.botStatus === "paused") return "bot_paused";
  if (gate.chatStatus === "archived") return "chat_archived";
  if (gate.automationStatus === "paused") return "automation_paused";
  return null;
}

type AdmissionTrigger =
  | { readonly kind: "manual" | "event" }
  | {
      readonly kind: "scheduled";
      readonly slot: "current" | "missed";
      readonly offlinePolicy?: BotOfflinePolicy;
    };

type SlotRun = Pick<BotRun, "botId" | "chatId" | "status">;
export interface BotAdmissionInput extends BotAdmissionGate {
  readonly botId: BotId;
  readonly chatId: BotChatId;
  readonly trigger: AdmissionTrigger;
  readonly existingRunId?: BotRunId;
  readonly hostOnline: boolean;
  readonly chatBusy: boolean;
  readonly runs: readonly SlotRun[];
  readonly maxQueueDepth?: number;
}

type QueueReason = Extract<BotWaitingReason, "chat_busy" | "bot_busy" | "queued">;
export type BotAdmissionDecision =
  | { readonly type: "duplicate"; readonly runId: BotRunId }
  | { readonly type: "start" }
  | { readonly type: "queue"; readonly reason: QueueReason }
  | {
      readonly type: "skip";
      readonly reason: "host_offline";
      readonly notify: boolean;
    }
  | { readonly type: "reject"; readonly reason: BlockReason | "queue_full" | "host_offline" };

export function admitBotTrigger(input: BotAdmissionInput): BotAdmissionDecision {
  if (input.existingRunId !== undefined) return { type: "duplicate", runId: input.existingRunId };
  const blocked = botAdmissionBlock(input);
  if (blocked) return { type: "reject", reason: blocked };
  if (
    input.trigger.kind === "scheduled" &&
    (!input.hostOnline || input.trigger.slot === "missed")
  ) {
    return {
      type: "skip",
      reason: "host_offline",
      notify: input.trigger.offlinePolicy === "skip_notify",
    };
  }
  if (!input.hostOnline) return { type: "reject", reason: "host_offline" };

  let active = false;
  let chatBusy = input.chatBusy;
  let queued = 0;
  for (const run of input.runs) {
    if (run.botId !== input.botId) continue;
    if (run.status === "queued") queued += 1;
    if (botRunOccupiesSlot(run.status)) {
      active = true;
      chatBusy ||= run.chatId === input.chatId;
    }
  }
  if (!active && !chatBusy && queued === 0) return { type: "start" };
  const maxQueueDepth = input.maxQueueDepth ?? DEFAULT_BOT_RUN_BOUNDS.maxQueueDepth;
  if (queued >= maxQueueDepth) return { type: "reject", reason: "queue_full" };
  return { type: "queue", reason: chatBusy ? "chat_busy" : active ? "bot_busy" : "queued" };
}

export function decideQueuedBotRun(
  input: Omit<BotAdmissionInput, "existingRunId" | "maxQueueDepth">,
) {
  const blocked = botAdmissionBlock(input);
  if (blocked) return { type: "stop", reason: blocked } as const;
  if (
    input.trigger.kind === "scheduled" &&
    (!input.hostOnline || input.trigger.slot === "missed")
  ) {
    return {
      type: "skip",
      reason: "host_offline",
      notify: input.trigger.offlinePolicy === "skip_notify",
    } as const;
  }
  if (!input.hostOnline) return { type: "wait", reason: "host_offline" } as const;
  if (input.chatBusy) return { type: "wait", reason: "chat_busy" } as const;
  for (const run of input.runs) {
    if (run.botId === input.botId && botRunOccupiesSlot(run.status)) {
      return {
        type: "wait",
        reason: run.chatId === input.chatId ? "chat_busy" : "bot_busy",
      } as const;
    }
  }
  return { type: "start" } as const;
}

export interface BotRunUsage {
  readonly turns: number;
  readonly elapsedMs: number;
  readonly concurrentWorkers: number;
}

export function botRunBudgetExhausted(bounds: BotRunBounds, usage: BotRunUsage) {
  if (usage.elapsedMs >= bounds.maxElapsedMs) return "elapsed_limit" as const;
  if (usage.turns >= bounds.maxTurns) return "turn_limit" as const;
  return null;
}

export function canStartBotRunWorker(bounds: BotRunBounds, usage: BotRunUsage): boolean {
  return (
    usage.elapsedMs < bounds.maxElapsedMs && usage.concurrentWorkers < bounds.maxConcurrentWorkers
  );
}

const botTransitions: Record<BotStatus, readonly BotStatus[]> = {
  active: ["paused", "archived"],
  paused: ["active", "archived"],
  archived: ["paused"],
};
const chatTransitions: Record<BotChatStatus, readonly BotChatStatus[]> = {
  active: ["archived"],
  archived: ["active"],
};
const automationTransitions: Record<BotAutomationStatus, readonly BotAutomationStatus[]> = {
  enabled: ["paused"],
  paused: ["enabled"],
};
const runTransitions: Record<BotRunStatus, readonly BotRunStatus[]> = {
  queued: ["running", "failed", "stopped", "skipped"],
  running: ["needs_you", "completed", "failed", "stopped"],
  needs_you: ["running", "completed", "failed", "stopped"],
  completed: [],
  failed: [],
  stopped: [],
  skipped: [],
};

export const canTransitionBot = (from: BotStatus, to: BotStatus) =>
  botTransitions[from].includes(to);
export const canTransitionBotChat = (from: BotChatStatus, to: BotChatStatus) =>
  chatTransitions[from].includes(to);
export const canTransitionBotAutomation = (from: BotAutomationStatus, to: BotAutomationStatus) =>
  automationTransitions[from].includes(to);
export const canTransitionBotRun = (from: BotRunStatus, to: BotRunStatus) =>
  runTransitions[from].includes(to);
