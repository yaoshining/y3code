import { CommandId, type RunId } from "@t3tools/contracts/baseSchemas";
import {
  Y3BotsError,
  type BotDelegateWorkerInput,
  type BotRecord,
  type BotRunId,
  type BotWorkerIdInput,
} from "@t3tools/contracts/y3Bots";
import type {
  OrchestrationV2RuntimeRequest,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import { derive } from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Mcp from "../mcp/OrchestratorMcpService.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { BotExecutionBridge } from "./BotExecutionBridge.ts";
import { resolveNativeBotRun } from "./BotRunAttribution.ts";
import { makeRunStore, type StoredBotRun } from "./BotRunStore.ts";
import * as BotSessions from "./BotSessions.ts";
import * as BotStore from "./BotStore.ts";
import { makeWorkerStore, type StoredBotWorker } from "./BotWorkerStore.ts";

const active = (row: StoredBotWorker) =>
  row.status === "running" || row.status === "needs_you" || row.status === "queued";

const nextQueuedRun = (runs: Iterable<OrchestrationV2Run>) =>
  [...runs]
    .filter((run) => run.status === "queued" && run.queueHeld !== true)
    .sort(
      (a, b) =>
        (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal) || a.ordinal - b.ordinal,
    )[0];

export const workerRequestReason = (kind: OrchestrationV2RuntimeRequest["kind"]) =>
  kind === "user_input"
    ? "question"
    : kind === "command" || kind === "file-change" || kind === "file-read" || kind === "permission"
      ? "approval"
      : "owner_action";

export const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const sessions = yield* BotSessions.BotSessions;
  const workers = yield* makeWorkerStore;
  const runs = yield* makeRunStore;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const launch = yield* ThreadLaunchService.ThreadLaunchService;
  const execution = yield* BotExecutionBridge;
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const internal = () => new Y3BotsError({ code: "internal" });
  const cancelOriginal = Effect.fn("BotWorkers.cancelOriginal")(function* (row: StoredBotWorker) {
    if (!active(row) || row.latestFollowupRunId !== undefined) return row;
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
  const followupControls = Effect.fn("BotWorkers.followupControls")(function* (
    row: StoredBotWorker,
    staleAgainst?: number,
  ) {
    const followups = (yield* runs.listWorkerRuns(row.id, row.latestFollowupRunId)).filter(
      (run) => staleAgainst === undefined || run.configSnapshot.authVersion !== staleAgainst,
    );
    const threadId = row.workerThreadId;
    if (followups.length === 0 || threadId === null) return undefined;
    const [roots, live] = yield* Effect.all([
      orchestrator.getThreadRecords(threadId, ["runs"], {
        runIds: followups.flatMap((run) =>
          run.nativeRunId === undefined ? [] : [run.nativeRunId],
        ),
        includeRestartContinuations: true,
      }),
      orchestrator.getThreadRecords(threadId, ["runs"], {
        runStatuses: ["queued", "preparing", "starting", "running", "waiting"],
        includeLatestExecutedRun: true,
      }),
    ]).pipe(Effect.mapError(internal));
    const byId = new Map([...roots.runs, ...live.runs].map((run) => [run.id, run]));
    const nativeRuns = [...byId.values()];
    const byMessage = new Map(followups.map((run) => [run.messageId, run]));
    const memo = new Map<RunId, StoredBotRun | undefined>();
    const nativeByFollowup = new Map<BotRunId, OrchestrationV2Run>();
    for (const native of nativeRuns) {
      const followup = yield* resolveNativeBotRun({
        run: native,
        memo,
        lookup: (id) => {
          const known = byId.get(id);
          return known === undefined
            ? orchestrator.getThreadRecords(threadId, ["runs"], { runIds: [id] }).pipe(
                Effect.map(({ runs }) => runs[0]),
                Effect.mapError(internal),
              )
            : Effect.succeed(known);
        },
        message: () => Effect.undefined,
        root: (id, nativeRunId) => {
          const run = byMessage.get(id);
          return Effect.succeed(run?.nativeRunId === nativeRunId ? run : undefined);
        },
      });
      if (followup === undefined) continue;
      const previous = nativeByFollowup.get(followup.id);
      if (previous === undefined || native.ordinal > previous.ordinal)
        nativeByFollowup.set(followup.id, native);
    }
    return { threadId, followups, nativeByFollowup, nativeRuns };
  });
  const requestsForNative = Effect.fn("BotWorkers.requestsForNative")(function* (
    native: OrchestrationV2Run,
  ) {
    if (native.completedAt !== null || native.status === "queued") return [];
    const { runtimeRequests } = yield* orchestrator.getThreadRecords(
      native.threadId,
      ["runtimeRequests"],
      {
        runtimeRequestStatuses: ["pending"],
      },
    );
    const requests = runtimeRequests.filter((request) => request.kind !== "dynamic_tool_call");
    if (requests.length === 0) return [];
    const { nodes } = yield* orchestrator.getThreadRecords(native.threadId, ["nodes"], {
      nodeIds: requests.map(({ nodeId }) => nodeId),
    });
    const nodeIds = new Set(nodes.filter((node) => node.runId === native.id).map(({ id }) => id));
    return requests.filter((request) => nodeIds.has(request.nodeId));
  }, Effect.mapError(internal));
  const syncFollowups = Effect.fn("BotWorkers.syncFollowups")(function* (
    bot: Pick<BotRecord, "id">,
    workerId: StoredBotWorker["id"],
  ) {
    const row = yield* workers.find(bot.id, workerId);
    if (row === undefined) return false;
    const controls = yield* followupControls(row);
    if (controls === undefined) return undefined;
    const { followups, nativeByFollowup, threadId, nativeRuns } = controls;
    const queued = nextQueuedRun(nativeByFollowup.values());
    const selected =
      followups.findLast((run) => {
        const native = nativeByFollowup.get(run.id);
        return native !== undefined && native.completedAt === null && native.status !== "queued";
      }) ??
      (!nativeRuns.some((run) => run.completedAt === null && run.status !== "queued")
        ? queued === undefined
          ? undefined
          : followups.find((run) => nativeByFollowup.get(run.id)?.id === queued.id)
        : undefined) ??
      followups.findLast((run) => {
        const native = nativeByFollowup.get(run.id);
        return (
          run.id === row.latestFollowupRunId ||
          (native !== undefined && native.status !== "queued" && native.status !== "cancelled")
        );
      });
    const shell =
      selected === undefined
        ? null
        : yield* orchestrator.getThreadShell(threadId).pipe(Effect.mapError(internal));
    const at = yield* now;
    let changed = false;
    for (const run of followups) {
      const native = nativeByFollowup.get(run.id);
      if (native === undefined) continue;
      const finishedAt =
        native.completedAt === null ? null : DateTime.formatIso(native.completedAt);
      const requests = yield* requestsForNative(native);
      const waitingReason = requests.some(({ kind }) => kind === "user_input")
        ? "question"
        : requests[0] === undefined
          ? null
          : workerRequestReason(requests[0].kind);
      const status =
        native.status === "queued"
          ? "queued"
          : finishedAt === null
            ? waitingReason === null
              ? "running"
              : "needs_you"
            : native.status === "completed"
              ? "completed"
              : native.status === "failed"
                ? "failed"
                : "stopped";
      let summary = run.resultSummary;
      let errorMessage = run.errorMessage;
      if (finishedAt === null) {
        summary = null;
        errorMessage = null;
      } else if (
        run.id === selected?.id ||
        run.finishedAt !== finishedAt ||
        run.publishedAt === undefined
      ) {
        const { messages, turnItems } = yield* orchestrator
          .getThreadRecords(threadId, ["messages", "turnItems"], {
            messageRunIds: [native.id],
            messageRoles: ["assistant"],
            recentMessageLimit: 1,
            turnItemRunId: native.id,
            turnItemTypes: ["assistant_message", "error"],
          })
          .pipe(Effect.mapError(internal));
        errorMessage =
          status === "failed"
            ? (turnItems.findLast((item) => item.type === "error")?.failure.message ?? null)
            : null;
        summary =
          (
            messages.at(-1)?.text ||
            turnItems.findLast((item) => item.type === "assistant_message")?.text ||
            errorMessage
          )?.slice(0, 512) ?? null;
      }
      const publishedAt = run.publishedAt ?? (finishedAt === null ? undefined : at);
      const startedAt =
        native.startedAt === null ? run.startedAt : DateTime.formatIso(native.startedAt);
      if (
        run.status !== status ||
        run.waitingReason !== waitingReason ||
        run.resultSummary !== summary ||
        run.errorMessage !== errorMessage ||
        run.publishedAt !== publishedAt ||
        run.startedAt !== startedAt ||
        run.finishedAt !== finishedAt
      ) {
        yield* runs.updateRun({
          ...run,
          status,
          waitingReason,
          startedAt,
          finishedAt,
          resultSummary: summary,
          errorMessage,
          ...(publishedAt === undefined ? {} : { publishedAt }),
          updatedAt: at,
        });
        changed = true;
      }
      if (run.id !== selected?.id) continue;
      const reportedBackAt = finishedAt === null ? null : (publishedAt ?? null);
      const worktreePath = shell?.worktreePath ?? row.worktreePath;
      const branch = shell?.branch ?? row.branch;
      const prUrl = shell?.pullRequests?.at(-1)?.url ?? row.prUrl;
      if (
        row.latestFollowupRunId !== run.id ||
        row.status !== status ||
        row.waitingReason !== waitingReason ||
        row.summary !== summary ||
        row.reportedBackAt !== reportedBackAt ||
        row.worktreePath !== worktreePath ||
        row.branch !== branch ||
        row.prUrl !== prUrl
      ) {
        yield* workers.update(
          {
            ...row,
            latestFollowupRunId: run.id,
            status,
            waitingReason,
            summary,
            reportedBackAt,
            worktreePath,
            branch,
            prUrl,
            updatedAt: at,
          },
          row.latestFollowupRunId ?? null,
        );
        changed = true;
      }
    }
    return selected !== undefined || row.latestFollowupRunId !== undefined ? changed : undefined;
  }, store.transaction);
  const cancelFollowups = Effect.fn("BotWorkers.cancelFollowups")(function* (
    row: StoredBotWorker,
    includeQueued: boolean,
    currentVersion?: number,
  ) {
    const controls = yield* followupControls(row, currentVersion);
    if (controls === undefined) return false;
    const { threadId, nativeByFollowup, nativeRuns } = controls;
    const candidates = [...nativeByFollowup.values()].filter((run) => run.completedAt === null);
    const displayed =
      row.latestFollowupRunId === undefined
        ? undefined
        : nativeByFollowup.get(row.latestFollowupRunId);
    // Cancel queued work before interrupting the active turn, which can promote the queue.
    const activeNative = candidates.find((run) => run.status !== "queued");
    const selected =
      activeNative ??
      (nativeRuns.some((run) => run.completedAt === null && run.status !== "queued")
        ? undefined
        : (nextQueuedRun(candidates) ?? (displayed?.status === "queued" ? displayed : undefined)));
    for (const native of candidates.toSorted(
      (a, b) => Number(b.status === "queued") - Number(a.status === "queued"),
    )) {
      if (!includeQueued && native.id !== selected?.id) continue;
      yield* orchestrator
        .interruptRunFollowingRestart({
          type: "run.interrupt",
          commandId: CommandId.make(`y3-bot-worker-stop:${native.id}`),
          threadId,
          runId: native.id,
          reason: "Bot worker stopped",
        })
        .pipe(Effect.mapError(internal));
    }
    return selected !== undefined || row.latestFollowupRunId !== undefined;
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
    const chat = yield* store.findChat(bot.id, row.chatId);
    let cancelledOriginal = false;
    const revoked =
      chat?.status !== "active" || bot.status !== "active" || row.authorityRevoked === 1;
    if (revoked || row.authVersion !== bot.authVersion || row.latestFollowupRunId !== undefined) {
      yield* cancelFollowups(row, true, revoked ? undefined : bot.authVersion);
      if (
        (revoked || row.authVersion !== bot.authVersion) &&
        active(row) &&
        row.latestFollowupRunId === undefined
      ) {
        yield* cancelOriginal(row);
        cancelledOriginal = true;
      }
    }
    const projected = yield* syncFollowups(bot, row.id);
    if (projected !== undefined || cancelledOriginal)
      return Boolean(projected) || cancelledOriginal;
    if (row.status === "stopped" || (row.reportedBackAt !== null && !active(row))) return false;
    const { subagents } = yield* orchestrator
      .getThreadRecords(row.originThreadId, ["subagents"], { subagentIds: [taskId] })
      .pipe(Effect.mapError(internal));
    const task = subagents[0];
    if (task === undefined) return false;
    const shell = yield* orchestrator
      .getThreadShell(workerThreadId)
      .pipe(Effect.mapError(internal));
    const status =
      task.status === "completed"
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
    sync,
    followupRequests: Effect.fn("BotWorkers.followupRequests")(function* (
      row: StoredBotWorker,
      authVersion: number,
    ) {
      if (row.latestFollowupRunId === undefined)
        return row.authVersion === authVersion ? undefined : [];
      const controls = yield* followupControls(row);
      const native = controls?.followups.flatMap((followup) => {
        const run = controls.nativeByFollowup.get(followup.id);
        return followup.configSnapshot.authVersion === authVersion &&
          run !== undefined &&
          run.completedAt === null &&
          run.status !== "queued"
          ? [run]
          : [];
      })[0];
      return native === undefined ? [] : yield* requestsForNative(native);
    }),
    tick: Effect.fn("BotWorkers.tick")(function* (bot: BotRecord) {
      let changed = false;
      for (const row of yield* workers.listUnsettled(bot.id)) {
        changed = (yield* sync(bot, row)) || changed;
      }
      return changed;
    }),
    cancelRunWorkers: Effect.fn("BotWorkers.cancelRunWorkers")(function* (
      bot: BotRecord,
      runId: BotRunId,
    ) {
      for (const row of yield* workers.list(bot.id, true))
        if (row.autonomousRunId === runId) yield* cancelOriginal(row);
    }),
    abortWorkers: Effect.fn("BotWorkers.abortWorkers")(function* (
      bot: BotRecord,
      chatIds?: ReadonlySet<StoredBotWorker["chatId"]>,
    ) {
      for (const row of yield* workers.list(bot.id)) {
        if (chatIds !== undefined && !chatIds.has(row.chatId)) continue;
        if (!(yield* cancelFollowups(row, true)))
          yield* cancelOriginal(yield* recoverReservation(row));
      }
    }),
    stopWorker: Effect.fn("BotWorkers.stopWorker")(function* (input: BotWorkerIdInput) {
      const row = yield* workers.find(input.botId, input.workerId);
      if (!row) return yield* new Y3BotsError({ code: "not_found", botId: input.botId });
      if (!(yield* cancelFollowups(row, false))) return yield* cancelOriginal(row);
      yield* syncFollowups({ id: input.botId }, row.id);
      return (yield* workers.find(input.botId, row.id)) ?? row;
    }),
    delegateWorker: Effect.fn("BotWorkers.delegateWorker")(function* (
      bot: BotRecord,
      input: BotDelegateWorkerInput,
    ) {
      const mcp = yield* Mcp.OrchestratorMcpService;
      const chat = yield* store.findChat(bot.id, input.chatId);
      if (!chat) return yield* new Y3BotsError({ code: "not_found", botId: bot.id });
      if (
        bot.status !== "active" ||
        chat.status !== "active" ||
        chat.kind === "home" ||
        BotStore.jobExecutionClosed(chat)
      )
        return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
      if (
        chat.projectId === undefined ||
        chat.projectId === bot.backingProjectId ||
        (input.projectId !== undefined && input.projectId !== chat.projectId)
      )
        return yield* new Y3BotsError({
          code: "forbidden",
          botId: bot.id,
          detail: "A Bot worker must stay in its parent project.",
        });
      yield* execution.assertChatScope(bot, chat);
      const existing = yield* workers.findByRequest(bot.id, input.clientRequestId);
      if (existing !== undefined && existing.chatId !== input.chatId)
        return yield* new Y3BotsError({ code: "invalid_input", botId: bot.id });
      if (existing?.taskId != null) return existing;
      const projectId = chat.projectId;
      if (yield* launch.isNonGitProject(projectId)) {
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
        ceiling: records.thread.interactionMode === "plan" ? "read-only" : chat.permissionCeiling,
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
