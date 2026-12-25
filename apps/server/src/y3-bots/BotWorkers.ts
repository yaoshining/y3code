import {
  CommandId,
  Y3BotsError,
  type BotDelegateWorkerInput,
  type BotRecord,
  type BotRunId,
  type BotWorkerIdInput,
} from "@t3tools/contracts";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Mcp from "../mcp/OrchestratorMcpService.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { BotWorkerProject, BotExecutionBridge } from "./BotExecutionBridge.ts";
import * as BotSessions from "./BotSessions.ts";
import * as BotStore from "./BotStore.ts";
import { makeWorkerStore, type StoredBotWorker } from "./BotWorkerStore.ts";

const active = (row: StoredBotWorker) =>
  row.status === "running" || row.status === "needs_you" || row.status === "queued";

export const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const sessions = yield* BotSessions.BotSessions;
  const workers = yield* makeWorkerStore;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const execution = yield* BotExecutionBridge;
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const internal = () => new Y3BotsError({ code: "internal" });
  const cancel = Effect.fn("BotWorkers.cancel")(function* (row: StoredBotWorker) {
    if (!active(row)) return row;
    const { taskId, workerThreadId } = row;
    if (taskId !== null && workerThreadId !== null) {
      const commandId = CommandId.make(`y3-bot-worker-stop:${row.id}`);
      yield* threads
        .dispatch({
          type: "delegated_task.completion-delivery.dispose",
          commandId: CommandId.make(`${commandId}:delivery`),
          parentThreadId: row.originThreadId,
          taskId,
        })
        .pipe(Effect.mapError(internal));
      yield* threads
        .cancelDelegatedTask<never, never>({
          parentThreadId: row.originThreadId,
          taskId,
          exactRun: true,
          threadId: workerThreadId,
          commandId,
          reason: "Bot worker stopped",
        })
        .pipe(Effect.mapError(internal));
    }
    const updated = {
      ...row,
      status: "stopped",
      waitingReason: null,
      updatedAt: yield* now,
    } as const;
    yield* workers.update(updated);
    return updated;
  });
  const recoverReservation = Effect.fn("BotWorkers.recoverReservation")(function* (
    row: StoredBotWorker,
  ) {
    if (row.taskId !== null || row.commandId === null) return row;
    const taskId = derive.delegatedTaskNode({ commandId: row.commandId });
    const { subagents } = yield* orchestrator
      .getThreadRecords(row.originThreadId, ["subagents"], { subagentIds: [taskId] })
      .pipe(Effect.mapError(internal));
    const task = subagents[0];
    if (task === undefined) return row;
    const recovered = {
      ...row,
      taskId,
      workerThreadId: task.childThreadId,
      status: "running",
      waitingReason: null,
      updatedAt: yield* now,
    } as const;
    yield* workers.update(recovered);
    return recovered;
  });
  const sync = Effect.fn("BotWorkers.sync")(function* (bot: BotRecord, current: StoredBotWorker) {
    const row = yield* recoverReservation(current);
    const { taskId, workerThreadId } = row;
    if (taskId === null || workerThreadId === null) {
      if (active(row) && Date.parse(yield* now) - Date.parse(row.createdAt) >= 60_000) {
        const updated = {
          ...row,
          status: "failed",
          waitingReason: null,
          summary: "No delegated task receipt was recorded.",
          updatedAt: yield* now,
        } as const;
        yield* workers.update(updated);
        return true;
      }
      return false;
    }
    if (active(row)) {
      const chat = yield* store.findChat(bot.id, row.chatId);
      if (
        chat?.status !== "active" ||
        bot.status !== "active" ||
        row.authVersion !== bot.authVersion
      ) {
        yield* cancel(row);
        return true;
      }
    }
    const { subagents } = yield* orchestrator
      .getThreadRecords(row.originThreadId, ["subagents"], { subagentIds: [taskId] })
      .pipe(Effect.mapError(internal));
    const task = subagents[0];
    if (task === undefined) return false;
    const shell = yield* orchestrator
      .getThreadShell(workerThreadId)
      .pipe(Effect.mapError(internal));
    const status =
      row.status === "stopped"
        ? "stopped"
        : task.status === "completed"
          ? "completed"
          : task.status === "failed"
            ? "failed"
            : task.status === "interrupted" || task.status === "cancelled"
              ? "stopped"
              : shell?.pendingRuntimeRequest != null
                ? "needs_you"
                : "running";
    const waitingReason =
      status !== "needs_you"
        ? null
        : shell?.pendingRuntimeRequest?.kind === "user_input"
          ? "question"
          : "approval";
    const delivered =
      task.completionDelivery?.state === "delivered" ||
      task.completionDelivery?.state === "acknowledged";
    const next = {
      ...row,
      status,
      waitingReason,
      worktreePath: shell?.worktreePath ?? row.worktreePath,
      branch: shell?.branch ?? row.branch,
      prUrl: shell?.pullRequests?.at(-1)?.url ?? row.prUrl,
      summary: task.result ?? row.summary,
      reportedBackAt: row.reportedBackAt ?? (delivered ? DateTime.formatIso(task.updatedAt) : null),
    } as const;
    if (
      next.status === row.status &&
      next.waitingReason === row.waitingReason &&
      next.worktreePath === row.worktreePath &&
      next.branch === row.branch &&
      next.prUrl === row.prUrl &&
      next.summary === row.summary &&
      next.reportedBackAt === row.reportedBackAt
    )
      return false;
    yield* workers.update({ ...next, updatedAt: yield* now });
    return true;
  });
  return {
    list: workers.list,
    tick: Effect.fn("BotWorkers.tick")(function* (bot: BotRecord) {
      let changed = false;
      for (const row of yield* workers.list(bot.id)) {
        if (row.status === "stopped" || (row.reportedBackAt !== null && !active(row))) continue;
        changed = (yield* sync(bot, row)) || changed;
      }
      return changed;
    }),
    cancelRunWorkers: Effect.fn("BotWorkers.cancelRunWorkers")(function* (
      bot: BotRecord,
      runId: BotRunId,
    ) {
      for (const row of yield* workers.list(bot.id, true))
        if (row.autonomousRunId === runId) yield* cancel(row);
    }),
    abortWorkers: Effect.fn("BotWorkers.abortWorkers")(function* (bot: BotRecord) {
      for (const row of yield* workers.list(bot.id, true))
        yield* cancel(yield* recoverReservation(row));
    }),
    stopWorker: Effect.fn("BotWorkers.stopWorker")(function* (input: BotWorkerIdInput) {
      const row = yield* workers.find(input.botId, input.workerId);
      if (!row) return yield* new Y3BotsError({ code: "not_found", botId: input.botId });
      return yield* cancel(row);
    }),
    delegateWorker: Effect.fn("BotWorkers.delegateWorker")(function* (
      bot: BotRecord,
      input: BotDelegateWorkerInput,
    ) {
      const mcp = yield* Mcp.OrchestratorMcpService;
      const chat = yield* store.findChat(bot.id, input.chatId);
      if (!chat) return yield* new Y3BotsError({ code: "not_found", botId: bot.id });
      if (bot.status !== "active" || chat.status !== "active")
        return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
      const existing = yield* workers.findByRequest(bot.id, input.clientRequestId);
      if (existing !== undefined && existing.chatId !== input.chatId)
        return yield* new Y3BotsError({ code: "invalid_input", botId: bot.id });
      if (existing?.taskId != null) return existing;
      const projectId = input.projectId ?? chat.projectId;
      if (projectId === undefined || (yield* launch.isNonGitProject(projectId))) {
        return yield* new Y3BotsError({
          code: "invalid_input",
          botId: bot.id,
          detail: "Choose a job chat in the Git project where the worker should run.",
        });
      }
      if (!(yield* sessions.isModelAvailable(input.modelSelection)))
        return yield* new Y3BotsError({
          code: "unavailable",
          botId: bot.id,
          detail: "The worker model is unavailable.",
        });
      const records = yield* orchestrator
        .getThreadRecords(chat.threadId, ["runs", "providerThreads"])
        .pipe(Effect.mapError(internal));
      const current = ThreadManagementService.latestActiveRun(records);
      const policy = yield* execution.permissions({
        bot,
        projectId: chat.projectId,
        ceiling: chat.permissionCeiling,
        runtimeMode: records.thread.runtimeMode,
      });
      const requested = input.permissionCeiling ?? policy.ceiling;
      if (policy.readOnly || requested === "read-only")
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: bot.id,
          detail: "Read-only Bots cannot delegate worktree writes.",
        });
      const parentSession = records.providerThreads.find(
        ({ id }) => id === current?.providerThreadId,
      )?.providerSessionId;
      if (current === undefined || parentSession == null)
        return yield* new Y3BotsError({
          code: "invalid_transition",
          botId: bot.id,
          detail: "Start a Bot turn before delegating a worker.",
        });
      const scope: McpInvocationScope = {
        environmentId: bot.hostEnvironmentId,
        capabilities: new Set(["orchestration", "worktree"]),
        issuedAt: DateTime.toEpochMillis(yield* DateTime.now),
        requestNamespace: `y3-bot-worker:${bot.id}`,
        client: undefined,
        thread: {
          threadId: chat.threadId,
          providerSessionId: parentSession,
          providerInstanceId: current.providerInstanceId,
        },
      };
      const selection = input.modelSelection;
      yield* mcp
        .delegateTask(scope, {
          title: input.title,
          task: input.prompt,
          isolation: "worktree",
          mode: "async",
          clientRequestId: input.clientRequestId,
          runtimeMode: requested,
          target: {
            providerInstanceId: selection.providerInstanceId,
            model: selection.model,
            options: selection.options ?? [],
          },
        })
        .pipe(
          Effect.provideService(BotWorkerProject, projectId),
          Effect.mapError(
            (error) =>
              new Y3BotsError({
                code: error.code === "capability_denied" ? "forbidden" : "invalid_transition",
                botId: bot.id,
                detail: error.message,
              }),
          ),
        );
      const worker = yield* workers.findByRequest(bot.id, input.clientRequestId);
      if (!worker) return yield* internal();
      yield* sync(bot, worker);
      return (yield* workers.find(bot.id, worker.id)) ?? worker;
    }),
  };
});
