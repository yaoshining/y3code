import {
  BotChatId,
  BotId,
  BotOccurrenceId,
  BotRunId,
  CommandId,
  MessageId,
  Y3BotsError,
  type BotAutomationIdInput,
  type BotDelegateWorkerInput,
  type BotWorkerIdInput,
  type BotListTasksInput,
  type BotMigrateChatRuntimeInput,
  type BotPendingTask,
  type BotRunAutomationNowInput,
  type BotRunIdInput,
  type BotSendChatMessageInput,
  type BotSetAutomationEnabledInput,
  type BotTaskItem,
  type BotUpsertAutomationInput,
  type ThreadId,
  type BotChatIdInput,
  type BotCreateInput,
  type BotCreateMemoryTopicInput,
  type BotDeleteInput,
  type BotGetMemoryRevisionInput,
  type BotIdInput,
  type BotIndexDelta,
  type BotIndexEvent,
  type BotListMemoryRevisionsInput,
  type BotMarkChatReadInput,
  type BotMemoryFileInput,
  type BotRecord,
  type BotRollbackMemoryFileInput,
  type BotStatus,
  type BotSummary,
  type BotUpdateInput,
  type BotWriteMemoryFileInput,
  type BotCreateChatInput,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { validateBotMemoryContent } from "@t3tools/y3-bots/memory";
import { botTaskBucket } from "@t3tools/y3-bots/sidebar";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpGateway from "../mcp/McpGateway.ts";
import * as Option from "effect/Option";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { forkParked } from "../serverActivation.ts";
import { makeWorkerStore } from "./BotWorkerStore.ts";
import * as BotAutomations from "./BotAutomations.ts";
import {
  BotDispatch,
  BotExecutionBridge,
  isBotThread,
  toModelSelection,
} from "./BotExecutionBridge.ts";
import * as BotMemory from "./BotMemory.ts";
import * as BotSessions from "./BotSessions.ts";
import * as BotStore from "./BotStore.ts";
import * as BotWorkers from "./BotWorkers.ts";

const make = Effect.gen(function* () {
  const store = yield* BotStore.BotStore;
  const memory = yield* BotMemory.BotMemory;
  const sessions = yield* BotSessions.BotSessions;
  const workers = yield* BotWorkers.make;
  const workerStore = yield* makeWorkerStore;
  const automation = yield* BotAutomations.make(workers.cancelRunWorkers);
  const scheduler = yield* Scheduler.Scheduler;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const bridge = yield* BotExecutionBridge;
  const gateway = Option.getOrUndefined(yield* Effect.serviceOption(McpGateway.McpGateway));
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const hostEnvironmentId = yield* environment.getEnvironmentId;
  const random = yield* SecureRandom.SecureRandom;
  const revision = yield* Ref.make(0);
  const updates = yield* PubSub.sliding<BotIndexDelta>(128);
  const lock = yield* Semaphore.make(1);
  const serialized = lock.withPermits(1);
  const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const needBot = Effect.fn("BotService.needBot")(function* (botId: BotId) {
    const bot = yield* store.find(botId);
    if (!bot) return yield* new Y3BotsError({ code: "not_found", botId });
    return bot;
  });
  const needChat = Effect.fn("BotService.needChat")(function* ({ botId, chatId }: BotChatIdInput) {
    const chat = yield* store.findChat(botId, chatId);
    if (!chat) return yield* new Y3BotsError({ code: "not_found", botId });
    return chat;
  });
  const invalidateThreadAuthority = Effect.fn("BotService.invalidateThreadAuthority")(function* (
    bot: BotRecord,
    chatId?: BotChatId,
  ) {
    const owners = [
      ...(yield* store.listChats(bot.id)).map((chat) => ({
        chatId: chat.id,
        threadId: chat.threadId,
      })),
      ...(yield* workerStore.list(bot.id)).map((worker) => ({
        chatId: worker.chatId,
        threadId: worker.workerThreadId,
      })),
    ];
    for (const owner of owners) {
      const { threadId } = owner;
      if (threadId === null || (chatId !== undefined && owner.chatId !== chatId)) continue;
      if (gateway !== undefined) yield* gateway.forgetThread(threadId);
      yield* Effect.gen(function* () {
        if ((yield* threads.getThreadShell(threadId)) === null) return;
        const { runs } = yield* orchestrator.getThreadRecords(threadId, ["runs"], {
          runStatuses: ["queued"],
        });
        for (const run of runs) {
          const version = yield* store.nativeMessageVersion(
            threadId,
            run.userMessageId,
            owner.chatId,
          );
          if (version === undefined || version === bot.authVersion) continue;
          yield* threads
            .dispatch({
              type: "queued-run.cancel",
              threadId,
              runId: run.id,
              commandId: CommandId.make(`y3-bot-revoke-message:${run.id}`),
            })
            .pipe(
              Effect.catch((cause) =>
                Effect.logDebug("Could not cancel a stale queued Bot message", {
                  threadId,
                  runId: run.id,
                  cause,
                }),
              ),
            );
        }
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not settle stale queued Bot messages", { threadId, cause }),
        ),
      );
    }
  });
  const summarize = Effect.fn("BotService.summarize")(function* (bot: BotRecord) {
    const modelAvailable = yield* sessions.isModelAvailable(bot.defaultModelSelection);
    const { shells, requests } = yield* liveTasks(bot.id);
    const runs = yield* automation.list(bot.id, true);
    const running = runs.filter(BotAutomations.isActiveBotRun);
    const liveWorkers = yield* workers.list(bot.id, true);
    const chatMessages = yield* Effect.forEach(shells, ({ chat, shell }) =>
      shell === null
        ? Effect.succeed({ chat, visible: undefined })
        : orchestrator
            .getThreadRecords(chat.threadId, ["messages"], {
              messageRoles: ["user", "assistant"],
              recentMessageLimit: 1,
            })
            .pipe(
              Effect.map(({ messages }) => ({ chat, visible: messages.at(-1) })),
              Effect.tapError((cause) =>
                Effect.logWarning("Could not read the latest Bot message", {
                  botId: bot.id,
                  cause,
                }),
              ),
              Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
            ),
    );
    const latest = chatMessages
      .flatMap(({ chat, visible }) => {
        const visibleAt =
          visible === undefined || visible === null ? null : DateTime.formatIso(visible.updatedAt);
        if (
          visible != null &&
          visibleAt !== null &&
          (chat.latestActivityAt == null || visibleAt >= chat.latestActivityAt)
        ) {
          return [{ text: visible.text, at: visibleAt }];
        }
        return chat.latestActivityAt == null
          ? []
          : [{ text: chat.latestMessagePreview ?? null, at: chat.latestActivityAt }];
      })
      .sort((left, right) => right.at.localeCompare(left.at))[0];
    const activeHuman = shells.some(
      ({ shell }) =>
        shell?.activityRunStatus === "starting" || shell?.activityRunStatus === "running",
    );
    return {
      ...bot,
      latestMessagePreview: latest?.text?.slice(0, 512) ?? null,
      latestActivityAt: latest?.at ?? null,
      unreadCount: chatMessages.filter(
        ({ chat, visible }) =>
          visible?.role === "assistant" &&
          (chat.lastReadAt === null || DateTime.formatIso(visible.updatedAt) > chat.lastReadAt),
      ).length,
      needsYouCount: requests.length,
      activeRunCount: running.length,
      runState:
        bot.status !== "active"
          ? "paused"
          : requests.length > 0
            ? "needs_you"
            : activeHuman ||
                running.some(({ waitingReason }) => waitingReason === null) ||
                liveWorkers.some(({ status }) => status === "running")
              ? "running"
              : runs.length > 0 || liveWorkers.length > 0
                ? "waiting"
                : modelAvailable
                  ? "idle"
                  : "error",
      ...(modelAvailable
        ? {}
        : { modelUnavailableReason: "The selected model is unavailable on this host." }),
    } satisfies BotSummary;
  });
  const publish = Effect.fn("BotService.publish")(function* (bot: BotRecord, removed = false) {
    const upserted = removed || bot.status === "archived" ? [] : [yield* summarize(bot)];
    const fromRevision = yield* Ref.getAndUpdate(revision, (current) => current + 1);
    yield* PubSub.publish(updates, {
      type: "delta",
      fromRevision,
      revision: fromRevision + 1,
      upserted,
      removed: upserted.length === 0 ? [bot.id] : [],
    });
  });
  const listAtRevision = Effect.fn("BotService.listAtRevision")(function* (
    includeArchived: boolean,
  ) {
    const bots = yield* store.list(includeArchived);
    return { revision: yield* Ref.get(revision), bots: yield* Effect.forEach(bots, summarize) };
  }, serialized);
  const list = () => listAtRevision(true);
  const subscribeIndex = Stream.unwrap(
    Effect.gen(function* () {
      const sub = yield* PubSub.subscribe(updates);
      const snapshot = yield* listAtRevision(false);
      return Stream.concat(
        Stream.succeed({ type: "snapshot", ...snapshot } satisfies BotIndexEvent),
        Stream.fromSubscription(sub).pipe(
          Stream.filter((event) => event.revision > snapshot.revision),
        ),
      );
    }),
  );
  const liveTasks = Effect.fn("BotService.liveTasks")(function* (botId: BotId) {
    const chats = (yield* store.listChats(botId)).filter(({ status }) => status === "active");
    const shells = yield* Effect.forEach(chats, (chat) =>
      orchestrator.getThreadShell(chat.threadId).pipe(
        Effect.map((shell) => ({ chat, shell })),
        Effect.tapError((cause) =>
          Effect.logWarning("Could not read a Bot thread shell", { botId, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
      ),
    );
    const requests = new Map<string, BotPendingTask>();
    const add = (
      chatId: BotChatId,
      threadId: ThreadId,
      request: NonNullable<NonNullable<(typeof shells)[number]["shell"]>["pendingRuntimeRequest"]>,
    ) => {
      if (request.kind === "dynamic_tool_call") return;
      requests.set(request.id, {
        id: request.id,
        chatId,
        threadId,
        status: "needs_you",
        createdAt: DateTime.formatIso(request.createdAt),
        waitingReason:
          request.kind === "user_input"
            ? "question"
            : request.kind === "command" ||
                request.kind === "file-change" ||
                request.kind === "file-read" ||
                request.kind === "permission"
              ? "approval"
              : "owner_action",
      });
    };
    const workerShells = yield* Effect.forEach(yield* workers.list(botId, true), (worker) =>
      worker.workerThreadId === null
        ? Effect.succeed(null)
        : orchestrator.getThreadShell(worker.workerThreadId).pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("Could not read a Bot worker shell", { botId, cause }),
            ),
            Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
            Effect.map((shell) => ({ chatId: worker.chatId, shell })),
          ),
    );
    for (const { chatId, shell } of [
      ...shells.map(({ chat, shell }) => ({ chatId: chat.id, shell })),
      ...workerShells.filter((entry) => entry !== null),
    ]) {
      if (shell?.pendingRuntimeRequest == null) continue;
      add(chatId, shell.id, shell.pendingRuntimeRequest);
      const records = yield* orchestrator.getThreadRecords(shell.id, ["runtimeRequests"]).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("Could not read Bot runtime requests", { botId, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId })),
      );
      for (const request of records.runtimeRequests) {
        if (request.status === "pending") add(chatId, shell.id, request);
      }
    }
    return { shells, requests: [...requests.values()] };
  });
  const collectTasks = Effect.fn("BotService.collectTasks")(function* (input: BotListTasksInput) {
    const { requests } = yield* liveTasks(input.botId);
    const tasks: BotTaskItem[] = [];
    for (const request of requests) {
      if (
        (input.chatId === undefined || input.chatId === request.chatId) &&
        (input.filter === undefined || input.filter === "all" || input.filter === "needs_you")
      ) {
        tasks.push({ kind: "runtime_request", request });
      }
    }
    for (const {
      configSnapshot: _snapshot,
      commandId: _command,
      messageId: _message,
      turnsUsed: _turns,
      ...run
    } of yield* automation.list(input.botId)) {
      if (input.chatId !== undefined && input.chatId !== run.chatId) continue;
      const item = { kind: "run", run } as const;
      if (
        input.filter === undefined ||
        input.filter === "all" ||
        input.filter === botTaskBucket(item)
      )
        tasks.push(item);
    }
    for (const worker of yield* workers.list(input.botId)) {
      if (input.chatId !== undefined && input.chatId !== worker.chatId) continue;
      const item = { kind: "worker", worker } as const;
      if (
        input.filter === undefined ||
        input.filter === "all" ||
        input.filter === botTaskBucket(item)
      )
        tasks.push(item);
    }
    const taskUpdatedAt = (item: BotTaskItem) =>
      item.kind === "run"
        ? item.run.updatedAt
        : item.kind === "worker"
          ? item.worker.updatedAt
          : item.request.createdAt;
    return tasks.sort((left, right) => taskUpdatedAt(right).localeCompare(taskUpdatedAt(left)));
  });
  const listTasks = Effect.fn("BotService.listTasks")(function* (input: BotListTasksInput) {
    yield* needBot(input.botId);
    return yield* BotAutomations.pageItems(
      yield* collectTasks(input),
      (item) =>
        item.kind === "run"
          ? item.run.id
          : item.kind === "worker"
            ? item.worker.id
            : item.request.id,
      input,
    );
  });
  const get = Effect.fn("BotService.get")(function* ({ botId }: BotIdInput) {
    const bot = yield* needBot(botId);
    const chats = yield* store.listChats(botId);
    const files = yield* memory.list(botId);
    const tasks = yield* collectTasks({ botId });
    const isActive = (item: BotTaskItem) =>
      item.kind === "run" &&
      (item.run.status === "queued" || BotAutomations.isActiveBotRun(item.run));
    const items = [
      ...tasks.filter(isActive),
      ...tasks.filter((item) => !isActive(item)).slice(0, 30),
    ];
    const automations = yield* automation.listAutomations(botId);
    return {
      bot,
      chats,
      workers: yield* workers.list(botId),
      items,
      memoryFiles: files,
      automations,
    };
  });
  const create = Effect.fn("BotService.create")(function* (input: BotCreateInput) {
    if (input.hostEnvironmentId !== hostEnvironmentId)
      return yield* new Y3BotsError({ code: "invalid_input" });
    if (!(yield* sessions.isModelAvailable(input.defaultModelSelection)))
      return yield* new Y3BotsError({ code: "unavailable" });
    if (!validateBotMemoryContent(input.soul ?? "").ok)
      return yield* new Y3BotsError({ code: "unsafe_memory" });
    const id = BotId.make(yield* random.uuidV4());
    const provision = Effect.gen(function* () {
      const isolated = input.workspaceMode === "isolated";
      const projectId = input.workspaceMode === "project" ? input.projectId : undefined;
      const workspace = yield* memory.initialize(id, isolated);
      const workspaceProject = yield* sessions.resolveProject({
        name: input.name,
        workspace,
        ...(projectId === undefined ? {} : { projectId }),
      });
      const createdAt = yield* now;
      const bot: BotRecord = {
        id,
        name: input.name,
        avatar: input.avatar,
        role: input.role ?? "",
        defaultModelSelection: input.defaultModelSelection,
        permissionCeiling: input.permissionCeiling ?? "read-only",
        enabledSkills: input.enabledSkills ?? [],
        enabledMcpServers: input.enabledMcpServers ?? [],
        status: "active",
        hostEnvironmentId,
        workspaceMode: input.workspaceMode,
        ...(isolated ? { backingProjectId: workspaceProject } : { projectId: workspaceProject }),
        homeChatId: BotChatId.make(yield* random.uuidV4()),
        authVersion: 0,
        createdAt,
        updatedAt: createdAt,
      };
      yield* store.insert(bot);
      yield* memory.write({
        botId: id,
        path: "SOUL.md",
        content: input.soul ?? "",
        expectedRevision: null,
      });
      yield* memory.write({ botId: id, path: "MEMORY.md", content: "", expectedRevision: null });
      const home = yield* sessions.launch({ bot, kind: "home", title: "Home" });
      yield* store.insertChat(home);
      return bot;
    }).pipe(
      Effect.tapError(() =>
        store.delete(id).pipe(Effect.ignore, Effect.andThen(memory.remove(id).pipe(Effect.ignore))),
      ),
      Effect.uninterruptible,
    );
    const bot = yield* provision;
    yield* publish(bot);
    return yield* get({ botId: id });
  }, serialized);
  const update = Effect.fn("BotService.update")(function* ({
    botId,
    expectedAuthVersion,
    expectedUpdatedAt,
    ...patch
  }: BotUpdateInput) {
    const modelAvailable =
      patch.defaultModelSelection === undefined ||
      (yield* sessions.isModelAvailable(patch.defaultModelSelection));
    const sameAllowlist = (left: readonly string[], right: readonly string[]) =>
      left.every((entry) => right.includes(entry)) && right.every((entry) => left.includes(entry));
    const { bot, changedAuthority } = yield* store.transaction(
      Effect.gen(function* () {
        const previous = yield* needBot(botId);
        if (
          (expectedAuthVersion !== undefined && previous.authVersion !== expectedAuthVersion) ||
          (expectedUpdatedAt !== undefined && previous.updatedAt !== expectedUpdatedAt)
        )
          return yield* new Y3BotsError({ code: "conflict", botId });
        if (!modelAvailable) return yield* new Y3BotsError({ code: "unavailable", botId });
        const updated = {
          ...previous,
          ...patch,
          updatedAt: BotStore.nextBotUpdatedAt(previous.updatedAt, yield* now),
        };
        const changedAuthority =
          updated.permissionCeiling !== previous.permissionCeiling ||
          !sameAllowlist(updated.enabledSkills, previous.enabledSkills) ||
          !sameAllowlist(updated.enabledMcpServers, previous.enabledMcpServers);
        const bot = {
          ...updated,
          authVersion: changedAuthority ? previous.authVersion + 1 : previous.authVersion,
        };
        yield* store.update(bot, {
          ...(expectedAuthVersion === undefined ? {} : { expectedAuthVersion }),
          ...(expectedUpdatedAt === undefined ? {} : { expectedUpdatedAt }),
        });
        if (changedAuthority) yield* automation.clearQueued(bot.id, "authorization_revoked");
        return { bot, changedAuthority };
      }),
    );
    if (changedAuthority) {
      yield* invalidateThreadAuthority(bot);
      yield* workers.tick(bot);
      yield* automation.reconcile(bot);
    }
    yield* publish(bot);
    return bot;
  }, serialized);
  const setStatus = Effect.fn("BotService.setStatus")(function* (
    { botId }: BotIdInput,
    status: BotStatus,
    allowedFrom: ReadonlyArray<BotStatus>,
  ) {
    const previous = yield* needBot(botId);
    if (status === previous.status) return previous;
    if (!allowedFrom.includes(previous.status))
      return yield* new Y3BotsError({ code: "invalid_transition", botId });
    const bot = {
      ...previous,
      status,
      authVersion: status === "active" ? previous.authVersion : previous.authVersion + 1,
      updatedAt: BotStore.nextBotUpdatedAt(previous.updatedAt, yield* now),
    };
    yield* store.transaction(
      Effect.gen(function* () {
        yield* store.update(bot);
        if (status !== "active")
          yield* automation.clearQueued(
            bot.id,
            status === "paused" ? "bot_paused" : "bot_archived",
          );
        yield* automation.reschedule(bot);
      }),
    );
    if (status !== "active") {
      yield* invalidateThreadAuthority(bot);
      yield* workers.tick(bot);
      yield* automation.reconcile(bot);
    }
    yield* publish(bot);
    return bot;
  }, serialized);
  const remove = Effect.fn("BotService.delete")(function* (input: BotDeleteInput) {
    const bot = yield* needBot(input.botId);
    if (bot.name !== input.confirmName)
      return yield* new Y3BotsError({ code: "confirmation_mismatch", botId: bot.id });
    const revoked = {
      ...bot,
      status: "archived",
      authVersion: bot.authVersion + 1,
      updatedAt: BotStore.nextBotUpdatedAt(bot.updatedAt, yield* now),
    } as const;
    yield* store.update(revoked);
    yield* invalidateThreadAuthority(revoked);
    yield* workers.abortWorkers(revoked);
    yield* automation.abortRuns(revoked);
    yield* memory.remove(bot.id);
    yield* store.delete(bot.id);
    yield* publish(bot, true);
    return { botId: bot.id };
  }, serialized);
  const createChat = Effect.fn("BotService.createChat")(function* (input: BotCreateChatInput) {
    const bot = yield* needBot(input.botId);
    if (bot.status !== "active")
      return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
    const chat = yield* sessions.launch({
      bot,
      title: input.title,
      kind: "job",
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
      ...(input.permissionCeiling === undefined
        ? {}
        : { permissionCeiling: input.permissionCeiling }),
    });
    yield* store.insertChat(chat);
    yield* publish(bot);
    return chat;
  }, serialized);
  const setChatStatus = Effect.fn("BotService.setChatStatus")(function* (
    input: BotChatIdInput,
    status: "active" | "archived",
  ) {
    const bot = yield* needBot(input.botId);
    const previous = yield* needChat(input);
    if (previous.status === status) return previous;
    if (previous.kind === "home")
      return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
    const updatedAt = yield* now;
    const chat = {
      ...previous,
      status,
      updatedAt,
      archivedAt: status === "archived" ? updatedAt : null,
    };
    yield* store.transaction(
      Effect.gen(function* () {
        yield* store.updateChat(chat);
        if (status === "archived") {
          yield* store.revokeNativeMessages(chat.id);
          yield* automation.clearQueued(bot.id, "chat_archived", { chatId: chat.id });
        }
      }),
    );
    if (status === "archived") yield* invalidateThreadAuthority(bot, chat.id);
    yield* publish(bot);
    return chat;
  }, serialized);
  const markChatRead = Effect.fn("BotService.markChatRead")(function* (
    input: BotMarkChatReadInput,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needChat(input);
    const readThrough = DateTime.formatIso(
      DateTime.makeUnsafe(Math.min(Date.parse(input.readThrough), Date.parse(yield* now))),
    );
    if (chat.lastReadAt === null || chat.lastReadAt < readThrough) {
      yield* store.updateChat({ ...chat, lastReadAt: readThrough });
      yield* publish(bot);
    }
  }, serialized);
  const listMemoryFiles = Effect.fn("BotService.listMemoryFiles")(function* ({
    botId,
  }: BotIdInput) {
    yield* needBot(botId);
    return { files: yield* memory.list(botId) };
  }, serialized);
  const readMemoryFile = Effect.fn("BotService.readMemoryFile")(function* ({
    botId,
    path,
  }: BotMemoryFileInput) {
    yield* needBot(botId);
    return yield* memory.read(botId, path);
  }, serialized);
  const writeMemoryFile = Effect.fn("BotService.writeMemoryFile")(function* (
    input: BotWriteMemoryFileInput,
  ) {
    yield* needBot(input.botId);
    return yield* memory.write(input);
  }, serialized);
  const createMemoryTopic = Effect.fn("BotService.createMemoryTopic")(function* ({
    slug,
    ...input
  }: BotCreateMemoryTopicInput) {
    yield* needBot(input.botId);
    return yield* memory.write({ ...input, path: `topics/${slug}.md`, expectedRevision: null });
  }, serialized);
  const getMemoryRevision = Effect.fn("BotService.getMemoryRevision")(function* (
    input: BotGetMemoryRevisionInput,
  ) {
    yield* needBot(input.botId);
    const revisions = yield* store.memoryRevisions(input.botId, input.path);
    const found = revisions.find((row) => row.revisionId === input.revisionId);
    if (!found) return yield* new Y3BotsError({ code: "not_found", botId: input.botId });
    return found;
  });
  const listMemoryRevisions = Effect.fn("BotService.listMemoryRevisions")(function* (
    input: BotListMemoryRevisionsInput,
  ) {
    yield* needBot(input.botId);
    const rows = yield* store.memoryRevisions(input.botId, input.path);
    const cursor =
      input.cursor === undefined ? -1 : rows.findIndex((row) => row.revisionId === input.cursor);
    if (input.cursor !== undefined && cursor < 0)
      return yield* new Y3BotsError({ code: "invalid_input", botId: input.botId });
    const limit = input.limit ?? 30;
    const items = rows
      .slice(cursor + 1, cursor + 1 + limit)
      .map(({ content: _body, ...row }) => row);
    return {
      items,
      nextCursor:
        cursor + 1 + items.length < rows.length ? (items.at(-1)?.revisionId ?? null) : null,
    };
  }, serialized);
  const rollbackMemoryFile = Effect.fn("BotService.rollbackMemoryFile")(function* (
    input: BotRollbackMemoryFileInput,
  ) {
    const previous = yield* getMemoryRevision(input);
    return yield* memory.write({
      ...input,
      content: previous.content,
      rollbackVersion: previous.version,
    });
  }, serialized);

  const migrateChatRuntime = Effect.fn("BotService.migrateChatRuntime")(function* (
    input: BotMigrateChatRuntimeInput,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needChat(input);
    const shell = yield* threads.getThreadShell(chat.threadId).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Could not read the Bot chat before migration", { botId: bot.id, cause }),
      ),
      Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
    );
    if (
      bot.status !== "active" ||
      chat.status !== "active" ||
      shell === null ||
      shell.activityRunStatus != null ||
      shell.status === "queued" ||
      (yield* automation.list(bot.id, true)).some((run) => run.chatId === chat.id)
    ) {
      return yield* new Y3BotsError({
        code: "invalid_transition",
        botId: bot.id,
        detail: "Wait for this Bot chat to become idle before changing its runtime.",
      });
    }
    const model = input.modelSelection ?? chat.frozenModelSelection;
    if (!(yield* sessions.isModelAvailable(model)))
      return yield* new Y3BotsError({ code: "unavailable", botId: bot.id });
    const ceiling = input.permissionCeiling ?? chat.permissionCeiling;
    const policy = yield* bridge.permissions({
      bot,
      projectId: chat.projectId,
      ceiling,
      runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling,
    });
    const modelSelection = toModelSelection(model);
    const modelChanged = !modelSelectionsEqual(shell.modelSelection, modelSelection);
    const ceilingEdited = input.permissionCeiling !== undefined;
    if (modelChanged || ceilingEdited) {
      const interactionMode = policy.readOnly ? "plan" : "default";
      const key = yield* random.uuidV4();
      yield* Effect.gen(function* () {
        if (ceilingEdited && shell.runtimeMode !== policy.runtimeMode)
          yield* threads.dispatch({
            type: "thread.runtime-mode.set",
            commandId: CommandId.make(`y3-bot-migrate:${key}:mode`),
            threadId: chat.threadId,
            runtimeMode: policy.runtimeMode,
          });
        if (ceilingEdited && shell.interactionMode !== interactionMode)
          yield* threads.dispatch({
            type: "thread.interaction-mode.set",
            commandId: CommandId.make(`y3-bot-migrate:${key}:interaction`),
            threadId: chat.threadId,
            interactionMode,
          });
        if (modelChanged)
          yield* threads.dispatch({
            type: "thread.model-selection.set",
            commandId: CommandId.make(`y3-bot-migrate:${key}:model`),
            threadId: chat.threadId,
            modelSelection,
          });
      }).pipe(
        Effect.provideService(BotDispatch, true),
        Effect.tapError((cause) =>
          Effect.logWarning("Could not migrate Bot chat runtime", { botId: bot.id, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
      );
    }
    const updated = {
      ...chat,
      frozenModelSelection: model,
      permissionCeiling: policy.ceiling,
      updatedAt: yield* now,
    };
    yield* store.updateChat(updated);
    yield* publish(bot);
    return updated;
  }, serialized);
  const sendChatMessage = Effect.fn("BotService.sendChatMessage")(function* (
    input: BotSendChatMessageInput,
  ) {
    const bot = yield* needBot(input.botId);
    const chat = yield* needChat(input);
    if (bot.status !== "active" || chat.status !== "active" || chat.projectId === undefined)
      return yield* new Y3BotsError({ code: "invalid_transition", botId: bot.id });
    const key = `y3-bot-chat:${chat.id}:${input.clientRequestId}`;
    const messageId = MessageId.make(key);
    const modelSelection = toModelSelection(chat.frozenModelSelection);
    const ceiling = chat.permissionCeiling;
    const admission = bridge.beforeTurn({
      threadId: chat.threadId,
      messageId,
      modelSelection,
      runtimeMode: ceiling === "read-only" ? "approval-required" : ceiling,
    });
    if (admission !== undefined) yield* admission;
    const { run, delivery, message } = yield* threads
      .sendToThread({
        projectId: chat.projectId,
        threadId: chat.threadId,
        commandId: CommandId.make(key),
        messageId,
        modelSelection,
        attachments: [],
        text: input.text,
        createdBy: "user",
        creationSource: "server",
        mode: "queue",
      })
      .pipe(
        Effect.provideService(BotDispatch, true),
        Effect.tapError((cause) =>
          Effect.logWarning("Could not send a Bot message", { botId: bot.id, cause }),
        ),
        Effect.mapError(() => new Y3BotsError({ code: "internal", botId: bot.id })),
      );
    const activityAt = DateTime.formatIso(message.updatedAt);
    if (chat.latestActivityAt == null || activityAt >= chat.latestActivityAt) {
      yield* store.updateChat({
        ...chat,
        latestActivityAt: activityAt,
        latestMessagePreview: message.text.slice(0, 512),
      });
    }
    yield* publish(bot);
    return {
      id: BotRunId.make(run.id),
      botId: bot.id,
      chatId: chat.id,
      targetThreadId: chat.threadId,
      triggerKind: "manual" as const,
      occurrenceId: BotOccurrenceId.make(input.clientRequestId),
      status: delivery === "queued" ? ("queued" as const) : ("running" as const),
      waitingReason: delivery === "queued" ? ("chat_busy" as const) : null,
      resultSummary: null,
      errorMessage: null,
      startedAt: run.startedAt === null ? null : DateTime.formatIso(run.startedAt),
      finishedAt: run.completedAt === null ? null : DateTime.formatIso(run.completedAt),
      createdAt: DateTime.formatIso(run.requestedAt),
      updatedAt: yield* now,
    };
  }, serialized);
  const changeAutomation = <A, I extends BotIdInput>(
    input: I,
    action: (input: I) => Effect.Effect<A, Y3BotsError>,
  ) =>
    serialized(
      Effect.gen(function* () {
        const bot = yield* needBot(input.botId);
        const result = yield* action(input);
        const current = yield* needBot(input.botId);
        if (current.authVersion !== bot.authVersion) {
          yield* invalidateThreadAuthority(current);
          yield* workers.tick(current);
          yield* automation.reconcile(current);
        }
        yield* publish(current);
        return result;
      }),
    );
  yield* forkParked(
    orchestrator.streamDomainEvents.pipe(
      Stream.filter(
        (event) =>
          isBotThread(event.threadId) &&
          (event.type === "message.updated" ||
            event.type === "runtime-request.updated" ||
            event.type === "run.updated" ||
            event.type === "provider-turn.updated" ||
            event.type === "subagent.updated" ||
            event.type === "thread.pull-request-link-updated"),
      ),
      Stream.groupedWithin(128, "150 millis"),
      Stream.runForEach((events) =>
        serialized(
          Effect.gen(function* () {
            const botIds = new Set<BotId>();
            const latestNativeMessages = new Map<ThreadId, { text: string; at: string }>();
            for (const event of events) {
              if (event.type !== "message.updated") continue;
              const message = event.payload;
              if (
                message.role !== "user" ||
                message.createdBy !== "user" ||
                (message.creationSource !== "web" && message.creationSource !== "mobile")
              )
                continue;
              const at = DateTime.formatIso(message.updatedAt);
              if (at >= (latestNativeMessages.get(event.threadId)?.at ?? ""))
                latestNativeMessages.set(event.threadId, { text: message.text, at });
            }
            for (const threadId of new Set(events.map((event) => event.threadId))) {
              const chat = yield* store.findChatByThread(threadId);
              const latest = latestNativeMessages.get(threadId);
              if (chat && latest && latest.at >= (chat.latestActivityAt ?? "")) {
                yield* store.updateChat({
                  ...chat,
                  latestActivityAt: latest.at,
                  latestMessagePreview: latest.text.slice(0, 512),
                });
              }
              const owner = chat ?? (yield* workerStore.findByThread(threadId));
              if (owner !== undefined) botIds.add(owner.botId);
            }
            for (const id of botIds) {
              const bot = yield* store.find(id);
              if (bot === undefined) continue;
              yield* workers.tick(bot);
              yield* automation.reconcile(bot);
              yield* publish(bot);
            }
          }),
        ).pipe(
          Effect.catch((cause) => Effect.logWarning("Could not refresh Bot index", { cause })),
        ),
      ),
      Effect.catch((cause) => Effect.logWarning("Bot index subscription stopped", { cause })),
    ),
  );
  yield* scheduler.register(
    "y3-bots",
    serialized(
      Effect.gen(function* () {
        for (const bot of yield* store.list(true)) {
          const workersChanged = yield* workers.tick(bot);
          if ((yield* automation.tick(bot)) || workersChanged) yield* publish(bot);
        }
      }),
    ),
  );
  return {
    list,
    subscribeIndex,
    migrateChatRuntime,
    sendChatMessage,
    listTasks: (input: BotListTasksInput) => serialized(listTasks(input)),
    upsertAutomation: (input: BotUpsertAutomationInput) =>
      changeAutomation(input, automation.upsert),
    deleteAutomation: (input: BotAutomationIdInput) =>
      changeAutomation(input, automation.remove).pipe(Effect.as(input)),
    setAutomationEnabled: (input: BotSetAutomationEnabledInput) =>
      changeAutomation(input, automation.setEnabled),
    runAutomationNow: (input: BotRunAutomationNowInput) =>
      changeAutomation(input, automation.runNow),
    listRuns: automation.listRuns,
    stopRun: (input: BotRunIdInput) => changeAutomation(input, automation.stopRun),
    delegateWorker: Effect.fn("BotService.delegateWorker")(function* (
      input: BotDelegateWorkerInput,
    ) {
      const bot = yield* needBot(input.botId);
      const worker = yield* workers.delegateWorker(bot, input);
      yield* publish(bot);
      return worker;
    }, serialized),
    stopWorker: (input: BotWorkerIdInput) => changeAutomation(input, workers.stopWorker),
    get: (input: BotIdInput) => serialized(get(input)),
    create,
    update,
    remove,
    pause: (input: BotIdInput) => setStatus(input, "paused", ["active"]),
    resume: (input: BotIdInput) => setStatus(input, "active", ["paused"]),
    archive: (input: BotIdInput) => setStatus(input, "archived", ["active", "paused"]),
    restore: (input: BotIdInput) => setStatus(input, "active", ["archived"]),
    createChat,
    markChatRead,
    archiveChat: (input: BotChatIdInput) => setChatStatus(input, "archived"),
    restoreChat: (input: BotChatIdInput) => setChatStatus(input, "active"),
    listMemoryFiles,
    readMemoryFile,
    writeMemoryFile,
    createMemoryTopic,
    listMemoryRevisions,
    getMemoryRevision: (input: BotGetMemoryRevisionInput) => serialized(getMemoryRevision(input)),
    rollbackMemoryFile,
  };
});

export const BotService = Context.Reference<Effect.Success<typeof make> | null>(
  "t3/y3-bots/BotService",
  {
    defaultValue: () => null,
  },
);

const enabled = Layer.effect(BotService, make).pipe(
  Layer.provide(Layer.merge(BotSessions.layer, BotMemory.layer)),
  Layer.provide(BotStore.layer),
);

export const layer = Layer.unwrap(
  Effect.map(ServerConfig.ServerConfig, ({ botsEnabled }) =>
    botsEnabled ? enabled : Layer.succeed(BotService, null),
  ),
);
