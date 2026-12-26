import {
  BotAutomationId,
  BotRunId,
  CommandId,
  MessageId,
  type RunId,
  Y3BotsError,
  type BotAutomation,
  type BotAutomationIdInput,
  type BotChatId,
  type BotId,
  type BotListRunsInput,
  type BotRecord,
  type BotRunAutomationNowInput,
  type BotRunIdInput,
  type BotSetAutomationEnabledInput,
  type BotUpsertAutomationInput,
  type BotWaitingReason,
} from "@t3tools/contracts";
import { truncate } from "@t3tools/shared/String";
import { admitBotTrigger, botOccurrenceId } from "@t3tools/y3-bots/admission";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { isSameSchedule, nextScheduledRunAt } from "../scheduledTasks/Schedule.ts";
import { BotDispatch, BotExecutionBridge, toModelSelection } from "./BotExecutionBridge.ts";
import { makeRunStore, type StoredBotRun } from "./BotRunStore.ts";
import { resolveNativeBotRun } from "./BotRunAttribution.ts";
import * as BotSessions from "./BotSessions.ts";
import * as BotStore from "./BotStore.ts";
import { makeWorkerStore } from "./BotWorkerStore.ts";

export const pageItems = <A>(
  items: readonly A[],
  id: (item: A) => string,
  input: { readonly botId: BotId; readonly cursor?: string; readonly limit?: number },
) => {
  const cursor =
    input.cursor === undefined ? -1 : items.findIndex((item) => id(item) === input.cursor);
  if (cursor === -1 && input.cursor !== undefined)
    return Effect.fail(new Y3BotsError({ code: "invalid_input", botId: input.botId }));
  const page = items.slice(cursor + 1, cursor + 1 + (input.limit ?? 30));
  const last = page.at(-1);
  return Effect.succeed({
    items: page,
    nextCursor: last !== undefined && cursor + 1 + page.length < items.length ? id(last) : null,
  });
};

export const isActiveBotRun = (run: Pick<StoredBotRun, "status">) =>
  run.status === "running" || run.status === "needs_you";
const scheduledGraceMs = 60_000;
const missedScheduleNotice = "Scheduled Bot run skipped because its start window elapsed.";
const nextSlot = (
  automation: Pick<BotAutomation, "schedule" | "timezone">,
  from: string,
  due?: string,
) => {
  const local = DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(from), automation.timezone);
  const next = nextScheduledRunAt(
    automation.schedule,
    local,
    due === undefined ? undefined : DateTime.makeUnsafe(due),
  );
  return next === null ? null : DateTime.formatIso(next);
};

export const make = Effect.fn("BotAutomations.make")(function* (
  cancelWorkers: (bot: BotRecord, runId: BotRunId) => Effect.Effect<void, Y3BotsError>,
) {
  const store = yield* BotStore.BotStore;
  const sessions = yield* BotSessions.BotSessions;
  const runs = yield* makeRunStore;
  const workers = yield* makeWorkerStore;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const receipts = yield* CommandReceiptStore.CommandReceiptStoreV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const execution = yield* BotExecutionBridge;
  const random = yield* SecureRandom.SecureRandom;
  const timestamp = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const bootAt = yield* timestamp;
  const internal = () => new Y3BotsError({ code: "internal" });
  const needBot = Effect.fn("BotAutomations.needBot")(function* (botId: BotId) {
    const bot = yield* store.find(botId);
    if (!bot) return yield* new Y3BotsError({ code: "not_found", botId });
    return bot;
  });
  const needAutomation = Effect.fn("BotAutomations.needAutomation")(function* (
    input: BotAutomationIdInput,
  ) {
    const automation = (yield* runs.listAutomations(input.botId)).find(
      ({ id }) => id === input.automationId,
    );
    if (!automation) return yield* new Y3BotsError({ code: "not_found", botId: input.botId });
    return automation;
  });
  const clearQueued = Effect.fn("BotAutomations.clearQueued")(function* (
    botId: BotId,
    reason: BotWaitingReason,
    filter: { readonly automationId?: BotAutomationId; readonly chatId?: BotChatId } = {},
  ) {
    const now = yield* timestamp;
    for (const row of yield* runs.listRuns(botId, true)) {
      if (
        row.workerId === undefined &&
        row.automationId !== undefined &&
        row.status === "queued" &&
        (filter.automationId === undefined || row.automationId === filter.automationId) &&
        (filter.chatId === undefined || row.chatId === filter.chatId)
      ) {
        yield* runs.updateRun({
          ...row,
          status: "skipped",
          waitingReason: reason,
          updatedAt: now,
          finishedAt: now,
        });
      }
    }
  });
  const revokeAutomation = Effect.fn("BotAutomations.revokeAutomation")(function* (
    bot: BotRecord,
    automationId: BotAutomationId,
    now: string,
  ) {
    yield* store.update({
      ...bot,
      authVersion: bot.authVersion + 1,
      updatedAt: BotStore.nextBotUpdatedAt(bot.updatedAt, now),
    });
    yield* clearQueued(bot.id, "automation_paused", { automationId });
    yield* clearQueued(bot.id, "authorization_revoked");
  });
  const reschedule = Effect.fn("BotAutomations.reschedule")(function* (bot: BotRecord) {
    const now = yield* timestamp;
    for (const automation of yield* runs.listAutomations(bot.id)) {
      yield* runs.saveAutomation({
        ...automation,
        updatedAt: now,
        nextRunAt: bot.status === "active" && automation.enabled ? nextSlot(automation, now) : null,
      });
    }
    if (bot.status !== "active")
      yield* clearQueued(bot.id, bot.status === "paused" ? "bot_paused" : "bot_archived");
  });
  const upsert = Effect.fn("BotAutomations.upsert")(function* (input: BotUpsertAutomationInput) {
    const bot = yield* needBot(input.botId);
    const previous =
      input.id === undefined
        ? undefined
        : yield* needAutomation({ botId: bot.id, automationId: input.id });
    const now = yield* timestamp;
    let destination = input.destination;
    if (destination.type === "job_chat") {
      const jobChatId =
        destination.jobChatId ??
        (previous?.destination.type === "job_chat" ? previous.destination.jobChatId : undefined);
      if (jobChatId === undefined) {
        if (bot.status !== "active")
          return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
        const projectId = destination.projectId ?? bot.backingProjectId;
        if (projectId === undefined)
          return yield* new Y3BotsError({ code: "unavailable", botId: bot.id });
        const chat = yield* sessions.launch({
          bot,
          kind: "job",
          title: destination.jobChatTitle ?? input.name,
          projectId,
        });
        yield* store.insertChat(chat);
        destination = {
          ...destination,
          jobChatId: chat.id,
          ...(chat.projectId === undefined ? {} : { projectId: chat.projectId }),
        };
      } else {
        const chat = yield* store.findChat(bot.id, jobChatId);
        if (chat?.kind !== "job" || chat.status !== "active")
          return yield* new Y3BotsError({
            code: "invalid_input",
            botId: bot.id,
            detail: "Choose an active job chat.",
          });
        if (destination.projectId !== undefined && destination.projectId !== chat.projectId)
          return yield* new Y3BotsError({ code: "invalid_input", botId: bot.id });
        yield* execution.assertChatScope(bot, chat);
        destination = {
          ...destination,
          jobChatId,
          ...(chat.projectId === undefined ? {} : { projectId: chat.projectId }),
        };
      }
    }
    const id = input.id ?? BotAutomationId.make(yield* random.uuidV4());
    return yield* store.transaction(
      Effect.gen(function* () {
        const current =
          input.id === undefined
            ? undefined
            : yield* needAutomation({ botId: bot.id, automationId: id });
        const enabled = current === undefined ? (input.enabled ?? true) : current.enabled;
        const automation = {
          ...input,
          id,
          enabled,
          offlinePolicy: input.offlinePolicy ?? "skip",
          destination,
          nextRunAt:
            bot.status !== "active" || !enabled
              ? null
              : current?.enabled &&
                  current.timezone === input.timezone &&
                  isSameSchedule(current.schedule, input.schedule)
                ? current.nextRunAt
                : nextSlot(input, now),
          createdAt: current?.createdAt ?? now,
          updatedAt: now,
          lastRunAt: current?.lastRunAt ?? null,
          lastRunStatus: current?.lastRunStatus ?? null,
        } satisfies BotAutomation;
        yield* runs.saveAutomation({ ...automation, cursorAt: current?.cursorAt ?? null });
        return automation;
      }),
    );
  });
  const remove = Effect.fn("BotAutomations.remove")(function* (input: BotAutomationIdInput) {
    const bot = yield* needBot(input.botId);
    const automation = yield* needAutomation(input);
    const now = yield* timestamp;
    yield* store.transaction(
      Effect.gen(function* () {
        if (automation.enabled) yield* revokeAutomation(bot, automation.id, now);
        yield* runs.deleteAutomation(input.botId, input.automationId);
      }),
    );
  });
  const setEnabled = Effect.fn("BotAutomations.setEnabled")(function* (
    input: BotSetAutomationEnabledInput,
  ) {
    const bot = yield* needBot(input.botId);
    const previous = yield* needAutomation(input);
    if (input.enabled === previous.enabled) return previous;
    if (input.enabled) {
      const chatId =
        previous.destination.type === "home" ? bot.homeChatId : previous.destination.jobChatId;
      const chat = chatId === undefined ? undefined : yield* store.findChat(bot.id, chatId);
      if (chat?.status !== "active")
        return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
      yield* execution.assertChatScope(bot, chat);
    }
    const now = yield* timestamp;
    const updated = {
      ...previous,
      enabled: input.enabled,
      updatedAt: now,
      nextRunAt: input.enabled && bot.status === "active" ? nextSlot(previous, now) : null,
    };
    yield* runs.saveAutomation(updated);
    if (!input.enabled) yield* revokeAutomation(bot, previous.id, now);
    return updated;
  }, store.transaction);
  const admit = Effect.fn("BotAutomations.admit")(function* (
    bot: BotRecord,
    automation: BotAutomation & { readonly cursorAt: string | null },
    occurrence:
      | { readonly kind: "scheduled"; readonly slot: string }
      | { readonly kind: "manual"; readonly input: BotRunAutomationNowInput },
  ) {
    const now = yield* timestamp;
    const scheduledFor = occurrence.kind === "scheduled" ? occurrence.slot : null;
    const occurrenceId = botOccurrenceId(
      occurrence.kind === "scheduled"
        ? { kind: "scheduled", automationId: automation.id, slotUtcMs: Date.parse(occurrence.slot) }
        : { kind: "manual", clientRequestId: occurrence.input.clientRequestId },
    );
    const claimed = yield* runs.findOccurrence(bot.id, occurrenceId);
    if (claimed) {
      if (claimed.automationId !== automation.id || claimed.triggerKind !== occurrence.kind)
        return yield* new Y3BotsError({ code: "invalid_input", botId: bot.id });
      return claimed;
    }
    if (bot.status !== "active" || !automation.enabled)
      return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
    const chatId =
      automation.destination.type === "home" ? bot.homeChatId : automation.destination.jobChatId;
    const chat = chatId === undefined ? undefined : yield* store.findChat(bot.id, chatId);
    if (chat === undefined) return yield* new Y3BotsError({ code: "not_found", botId: bot.id });
    yield* execution.assertChatScope(bot, chat);
    const modelAvailable = yield* sessions.isModelAvailable(chat.frozenModelSelection);
    const existing = (yield* runs.listRuns(bot.id, true)).filter(
      ({ workerId, automationId }) => workerId === undefined && automationId !== undefined,
    );
    const shell = yield* orchestrator.getThreadShell(chat.threadId).pipe(Effect.mapError(internal));
    const chatBusy =
      shell != null &&
      (shell.activityRunStatus === "running" ||
        shell.activityRunStatus === "starting" ||
        shell.activityRunStatus === "waiting" ||
        shell.activityRunStatus === "preparing" ||
        shell.status === "queued");
    const missed =
      scheduledFor !== null &&
      (scheduledFor < bootAt || Date.parse(now) - Date.parse(scheduledFor) > scheduledGraceMs);
    const decision = admitBotTrigger({
      botId: bot.id,
      chatId: chat.id,
      botStatus: bot.status,
      chatStatus: chat.status,
      automationStatus: "enabled",
      authVersion: bot.authVersion,
      currentAuthVersion: bot.authVersion,
      trigger:
        occurrence.kind === "manual"
          ? { kind: "manual" }
          : {
              kind: "scheduled",
              slot: missed ? "missed" : "current",
              offlinePolicy: automation.offlinePolicy,
            },
      hostOnline: true,
      chatBusy,
      runs: existing,
      maxQueueDepth: automation.bounds.maxQueueDepth,
    });
    const skipReason: BotWaitingReason | null =
      decision.type === "skip" || decision.type === "reject"
        ? decision.reason
        : !modelAvailable
          ? "model_unavailable"
          : null;
    if (occurrence.kind === "manual" && skipReason !== null) {
      return yield* new Y3BotsError({
        botId: bot.id,
        code:
          skipReason === "queue_full"
            ? "queue_full"
            : skipReason === "model_unavailable"
              ? "unavailable"
              : "invalid_transition",
        ...(skipReason === "queue_full"
          ? {
              queue: {
                automationId: automation.id,
                clientRequestId: occurrence.input.clientRequestId,
                maxQueueDepth: automation.bounds.maxQueueDepth,
              },
            }
          : {}),
      });
    }
    const id = BotRunId.make(yield* random.uuidV4());
    const ceiling = chat.permissionCeiling;
    const policy = yield* execution.permissions({
      bot,
      projectId: chat.projectId,
      ceiling,
      runtimeMode: shell?.runtimeMode ?? "approval-required",
    });
    const row: StoredBotRun = {
      id,
      botId: bot.id,
      automationId: automation.id,
      chatId: chat.id,
      targetThreadId: chat.threadId,
      occurrenceId,
      triggerKind: occurrence.kind,
      title: automation.name,
      commandId: CommandId.make(`y3-bot-run:${id}`),
      messageId: MessageId.make(`y3-bot-run:${id}`),
      configSnapshot: {
        modelSelection: chat.frozenModelSelection,
        permissionCeiling: policy.ceiling,
        toolAllowlist: policy.tools,
        bounds: automation.bounds,
        timezone: automation.timezone,
        scheduledFor,
        prompt: automation.prompt,
        authVersion: bot.authVersion,
      },
      status: skipReason === null ? "queued" : "skipped",
      waitingReason: skipReason ?? (decision.type === "queue" ? decision.reason : "queued"),
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: skipReason === null ? null : now,
      resultSummary: decision.type === "skip" && decision.notify ? missedScheduleNotice : null,
      errorMessage: null,
      turnsUsed: 0,
    };
    yield* runs.insertRun(row);
    yield* runs.saveAutomation({
      ...automation,
      updatedAt: now,
      lastRunAt: now,
      lastRunStatus: row.status,
      ...(scheduledFor === null
        ? {}
        : { cursorAt: scheduledFor, nextRunAt: nextSlot(automation, now, scheduledFor) }),
    });
    return row;
  }, store.transaction);
  const findNativeRun = Effect.fn("BotAutomations.findNativeRun")(function* (run: StoredBotRun) {
    const records = yield* orchestrator
      .getThreadRecords(run.targetThreadId, [
        "runs",
        "runtimeRequests",
        "nodes",
        "providerTurns",
        "messages",
        "subagents",
      ])
      .pipe(Effect.mapError(internal));
    const messages = new Map(records.messages.map((message) => [message.id, message]));
    const byId = new Map(records.runs.map((candidate) => [candidate.id, candidate]));
    const memo = new Map<RunId, BotRunId | undefined>();
    const lineage = yield* Effect.filter(
      records.runs.toSorted((a, b) => a.ordinal - b.ordinal),
      (candidate) =>
        resolveNativeBotRun({
          run: candidate,
          memo,
          lookup: (id) => Effect.succeed(byId.get(id)),
          message: (native) => Effect.succeed(messages.get(native.userMessageId)),
          root: (id) => Effect.succeed(id === run.messageId ? run.id : undefined),
        }).pipe(Effect.map((id) => id === run.id)),
    );
    const chain = new Set(lineage.map(({ id }) => id));
    const native =
      lineage.findLast((candidate) => candidate.completedAt === null) ?? lineage.at(-1);
    const cohort = records.subagents.filter((task) => task.runId !== null && chain.has(task.runId));
    return { native, records, chain, messages, cohort };
  });
  const patchRun = Effect.fn("BotAutomations.patchRun")(function* (
    run: StoredBotRun,
    patch: Partial<StoredBotRun>,
  ) {
    const row = { ...run, ...patch, updatedAt: yield* timestamp };
    yield* store.transaction(
      Effect.gen(function* () {
        yield* runs.updateRun(row);
        if (row.automationId !== undefined) {
          const automation = (yield* runs.listAutomations(row.botId)).find(
            ({ id }) => id === row.automationId,
          );
          if (automation?.lastRunAt === row.createdAt)
            yield* runs.saveAutomation({ ...automation, lastRunStatus: row.status });
        }
      }),
    );
    return row;
  });
  const interrupt = Effect.fn("BotAutomations.interrupt")(function* (run: StoredBotRun) {
    yield* cancelWorkers(yield* needBot(run.botId), run.id);
    const { native } = yield* findNativeRun(run);
    if (native === undefined || native.completedAt !== null) return;
    const command = {
      commandId: CommandId.make(`y3-bot-stop:${run.id}:${native.id}`),
      threadId: run.targetThreadId,
      runId: native.id,
    };
    yield* threads
      .dispatch(
        native.status === "queued"
          ? { ...command, type: "queued-run.cancel" }
          : { ...command, type: "run.interrupt", reason: "Bot run stopped" },
      )
      .pipe(Effect.mapError(internal));
  });
  const advance = Effect.fn("BotAutomations.advance")(function* (
    bot: BotRecord,
    run: StoredBotRun,
  ) {
    const now = yield* timestamp;
    const terminal = (
      status: "skipped" | "stopped" | "failed",
      waitingReason: BotWaitingReason | null,
      errorMessage: string | null = null,
    ) => patchRun(run, { status, waitingReason, finishedAt: now, errorMessage });
    const chat = yield* store.findChat(bot.id, run.chatId);
    if (
      bot.status !== "active" ||
      chat?.status !== "active" ||
      bot.authVersion !== run.configSnapshot.authVersion ||
      !(yield* execution.assertChatScope(bot, chat).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      ))
    ) {
      if (isActiveBotRun(run)) yield* interrupt(run);
      const reason =
        bot.status === "paused"
          ? "bot_paused"
          : bot.status === "archived"
            ? "bot_archived"
            : chat?.status !== "active"
              ? "chat_archived"
              : "authorization_revoked";
      return yield* terminal(isActiveBotRun(run) ? "stopped" : "skipped", reason);
    }
    if (
      isActiveBotRun(run) &&
      run.startedAt !== null &&
      Date.parse(now) - Date.parse(run.startedAt) >= run.configSnapshot.bounds.maxElapsedMs
    ) {
      yield* interrupt(run);
      return yield* terminal("stopped", "budget_exhausted");
    }
    const { native, records, chain, messages, cohort } = yield* findNativeRun(run);
    if (native !== undefined) {
      const nodes = new Set(
        records.nodes
          .filter((node) => node.runId !== null && chain.has(node.runId))
          .map(({ id }) => id),
      );
      const children = (yield* workers.list(bot.id, true)).filter(
        ({ autonomousRunId, latestFollowupRunId }) =>
          autonomousRunId === run.id && latestFollowupRunId === undefined,
      );
      const activeNative = cohort.filter(
        (task) => task.origin === "provider_native" && task.completedAt === null,
      ).length;
      const runningWorkers = children.length > 0 || activeNative > 0;
      const pendingDelivery = cohort.some(
        (task) =>
          task.origin === "app_owned" &&
          task.completionWake === "always" &&
          (task.completionDelivery?.state === undefined ||
            task.completionDelivery.state === "pending" ||
            task.completionDelivery.state === "claimed"),
      );
      const isRunning =
        native.completedAt === null ||
        runningWorkers ||
        (native.status === "completed" && pendingDelivery);
      const requests = records.runtimeRequests.filter(
        (request) =>
          nodes.has(request.nodeId) &&
          request.status === "pending" &&
          request.kind !== "dynamic_tool_call",
      );
      const turnCount = Math.max(
        1,
        records.providerTurns.filter((turn) => nodes.has(turn.nodeId)).length,
      );
      const status = isRunning
        ? requests.length > 0 || children.some(({ status }) => status === "needs_you")
          ? "needs_you"
          : "running"
        : native.status === "completed"
          ? "completed"
          : native.status === "interrupted" || native.status === "cancelled"
            ? "stopped"
            : "failed";
      const waitingReason =
        status === "needs_you"
          ? requests.some(({ kind }) => kind === "user_input")
            ? "question"
            : "approval"
          : isRunning && native.completedAt !== null
            ? "worker_running"
            : null;
      if (
        isRunning &&
        (turnCount > run.configSnapshot.bounds.maxTurns ||
          children.length + activeNative > run.configSnapshot.bounds.maxConcurrentWorkers)
      ) {
        yield* interrupt(run);
        return yield* patchRun(run, {
          status: "stopped",
          waitingReason: "budget_exhausted",
          turnsUsed: turnCount,
          finishedAt: now,
        });
      }
      if (
        run.status === status &&
        run.waitingReason === waitingReason &&
        run.turnsUsed === turnCount
      )
        return run;
      return yield* patchRun(run, {
        status,
        waitingReason,
        turnsUsed: turnCount,
        finishedAt:
          isRunning || native.completedAt === null ? null : DateTime.formatIso(native.completedAt),
        resultSummary:
          status === "completed"
            ? ([...messages.values()]
                .findLast((message) => message.role === "assistant" && message.runId === native.id)
                ?.text.slice(0, 512) ?? null)
            : null,
      });
    }
    const receipt = yield* receipts.getByCommandId(run.commandId).pipe(Effect.mapError(internal));
    if (Option.isSome(receipt))
      return yield* terminal(
        "failed",
        null,
        receipt.value.error ?? "The accepted run is missing from the thread projection.",
      );
    const slot = run.configSnapshot.scheduledFor;
    if (slot !== null && Date.parse(now) - Date.parse(slot) > scheduledGraceMs) {
      const automation = (yield* runs.listAutomations(bot.id)).find(
        ({ id }) => id === run.automationId,
      );
      return yield* patchRun(run, {
        status: "skipped",
        waitingReason: "budget_exhausted",
        finishedAt: now,
        resultSummary: automation?.offlinePolicy === "skip_notify" ? missedScheduleNotice : null,
      });
    }
    if (!(yield* sessions.isModelAvailable(run.configSnapshot.modelSelection)))
      return yield* terminal("skipped", "model_unavailable");
    if (chat.projectId === undefined)
      return yield* terminal("failed", null, "The target chat has no project.");
    if (!isActiveBotRun(run) && records.runs.some((candidate) => candidate.completedAt === null)) {
      return run.waitingReason === "chat_busy"
        ? run
        : yield* patchRun(run, { waitingReason: "chat_busy" });
    }
    const active = isActiveBotRun(run)
      ? run
      : yield* patchRun(run, { status: "running", waitingReason: null, startedAt: now });
    const result = yield* threads
      .sendToThread({
        projectId: chat.projectId,
        commandId: active.commandId,
        threadId: chat.threadId,
        messageId: active.messageId,
        attachments: [],
        text: active.configSnapshot.prompt,
        ...(chat.kind === "job"
          ? { titleSeed: truncate(active.configSnapshot.prompt.trim()) }
          : {}),
        modelSelection: toModelSelection(active.configSnapshot.modelSelection),
        mode: "queue",
        createdBy: "system",
        creationSource: "server",
      })
      .pipe(Effect.provideService(BotDispatch, true), Effect.result);
    if (result._tag === "Failure") {
      const currentReceipt = yield* receipts
        .getByCommandId(run.commandId)
        .pipe(Effect.mapError(internal));
      if (Option.isSome(currentReceipt) && currentReceipt.value.status === "accepted")
        return active;
      return yield* patchRun(active, {
        status: "failed",
        waitingReason: null,
        finishedAt: now,
        errorMessage: "Unable to dispatch the Bot run.",
      });
    }
    return yield* patchRun(active, { turnsUsed: 1 });
  });
  const promote = Effect.fn("BotAutomations.promote")(function* (bot: BotRecord) {
    const pending = (yield* runs.listRuns(bot.id, true)).filter(
      ({ workerId, automationId }) => workerId === undefined && automationId !== undefined,
    );
    let changed = false;
    for (const row of pending.filter(isActiveBotRun)) {
      const updated = yield* advance(bot, row);
      changed ||= updated !== row;
      if (isActiveBotRun(updated)) return changed;
    }
    const queued = pending.findLast((row) => row.status === "queued");
    if (queued !== undefined) changed = (yield* advance(bot, queued)) !== queued || changed;
    return changed;
  });
  const tick = Effect.fn("BotAutomations.tick")(function* (bot: BotRecord) {
    const promoteDuringTick = promote(bot).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Could not promote scheduled Bot work", { botId: bot.id, cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
    let changed = yield* promoteDuringTick;
    if (bot.status !== "active") return changed;
    const now = yield* timestamp;
    for (const automation of yield* runs.listAutomations(bot.id)) {
      if (!automation.enabled || automation.nextRunAt === null || automation.nextRunAt > now)
        continue;
      const slot = automation.nextRunAt;
      const admitted = yield* admit(bot, automation, { kind: "scheduled", slot }).pipe(
        Effect.as(true),
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.logWarning("Could not admit scheduled Bot run", {
              botId: bot.id,
              automationId: automation.id,
              cause,
            }).pipe(Effect.as(false)),
        ),
      );
      changed ||= admitted;
    }
    return changed ? (yield* promoteDuringTick) || changed : changed;
  });
  return {
    tick,
    reconcile: promote,
    reschedule,
    upsert,
    remove,
    setEnabled,
    clearQueued,
    listAutomations: runs.listAutomations,
    revokeProject: Effect.fn("BotAutomations.revokeProject")(function* (
      botId: BotId,
      chatIds: ReadonlySet<BotChatId>,
    ) {
      const at = yield* timestamp;
      for (const automation of yield* runs.listAutomations(botId)) {
        if (
          automation.destination.type !== "job_chat" ||
          automation.destination.jobChatId === undefined ||
          !chatIds.has(automation.destination.jobChatId)
        )
          continue;
        yield* runs.saveAutomation({
          ...automation,
          enabled: false,
          nextRunAt: null,
          updatedAt: at,
        });
      }
      for (const row of yield* runs.listRuns(botId, true)) {
        if (
          !chatIds.has(row.chatId) ||
          row.workerId !== undefined ||
          row.automationId === undefined
        )
          continue;
        if (isActiveBotRun(row)) yield* interrupt(row);
        if (row.status === "queued" || isActiveBotRun(row))
          yield* patchRun(row, {
            status: row.status === "queued" ? "skipped" : "stopped",
            waitingReason: "authorization_revoked",
            finishedAt: at,
          });
      }
    }),
    abortRuns: Effect.fn("BotAutomations.abortRuns")(function* (bot: BotRecord) {
      for (const row of yield* runs.listRuns(bot.id, true))
        if (row.workerId === undefined && row.automationId !== undefined && isActiveBotRun(row))
          yield* interrupt(row);
    }),
    list: runs.listRuns,
    listRuns: Effect.fn("BotAutomations.listRuns")(function* (input: BotListRunsInput) {
      yield* needBot(input.botId);
      return yield* runs.pageRuns(input);
    }),
    runNow: Effect.fn("BotAutomations.runNow")(function* (input: BotRunAutomationNowInput) {
      const bot = yield* needBot(input.botId);
      const automation = yield* needAutomation(input);
      const run = yield* admit(bot, automation, { kind: "manual", input });
      yield* promote(bot);
      return (yield* runs.findRun(bot.id, run.id)) ?? run;
    }),
    stopRun: Effect.fn("BotAutomations.stopRun")(function* (input: BotRunIdInput) {
      const run = yield* runs.findRun(input.botId, input.runId);
      if (run === undefined || run.workerId !== undefined || run.automationId === undefined)
        return yield* new Y3BotsError({ code: "not_found", botId: input.botId });
      if (!isActiveBotRun(run) && run.status !== "queued") return run;
      if (isActiveBotRun(run)) yield* interrupt(run);
      return yield* patchRun(run, {
        status: "stopped",
        waitingReason: null,
        finishedAt: yield* timestamp,
      });
    }),
  };
});
