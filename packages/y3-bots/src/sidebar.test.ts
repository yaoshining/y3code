import {
  BotChatId,
  BotId,
  BotOccurrenceId,
  BotRunId,
  BotWorkerId,
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type BotChat,
  type BotRecord,
  type BotRunSummary,
  type BotWorker,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { botTaskBucket, projectBotSidebar, projectBotTasks } from "./sidebar.ts";

const botId = BotId.make("bot");
const foreignBotId = BotId.make("foreign");
const homeChatId = BotChatId.make("home");
const model = { providerInstanceId: ProviderInstanceId.make("replay"), model: "test" };
const now = "2026-12-24T12:00:00Z";
const earlier = "2026-12-24T11:00:00Z";
const timestamps = { createdAt: earlier, updatedAt: now };
const bot: BotRecord = {
  id: botId,
  avatar: { kind: "emoji", value: "🤖" },
  name: "Bot",
  role: "",
  status: "active",
  homeChatId,
  hostEnvironmentId: EnvironmentId.make("host"),
  workspaceMode: "isolated",
  authVersion: 1,
  defaultModelSelection: model,
  permissionCeiling: "read-only",
  enabledSkills: [],
  enabledMcpServers: [],
  ...timestamps,
};
const home: BotChat = {
  id: homeChatId,
  botId,
  kind: "home",
  title: "Home",
  threadId: ThreadId.make("home-thread"),
  workspaceLabel: "Isolated",
  frozenModelSelection: model,
  permissionCeiling: "read-only",
  status: "active",
  archivedAt: null,
  ...timestamps,
};
const job: BotChat = {
  ...home,
  id: BotChatId.make("job"),
  kind: "job",
  title: "Job",
  threadId: ThreadId.make("job-thread"),
};
const worker: BotWorker = {
  id: BotWorkerId.make("worker"),
  botId,
  chatId: job.id,
  originThreadId: job.threadId,
  title: "Review",
  providerInstanceId: model.providerInstanceId,
  model: model.model,
  permissionCeiling: "read-only",
  status: "needs_you",
  taskId: null,
  workerThreadId: null,
  worktreePath: null,
  branch: null,
  prUrl: null,
  waitingReason: "question",
  summary: null,
  reportedBackAt: null,
  ...timestamps,
};
const run: BotRunSummary = {
  id: BotRunId.make("run"),
  botId,
  chatId: home.id,
  targetThreadId: home.threadId,
  occurrenceId: BotOccurrenceId.make("occurrence"),
  triggerKind: "manual",
  status: "queued",
  waitingReason: null,
  resultSummary: null,
  errorMessage: null,
  startedAt: null,
  finishedAt: null,
  ...timestamps,
};

describe("Bot sidebar and Items", () => {
  it("groups Workers only under their originating chat and keeps unread independent from action counts", () => {
    const input = {
      bot,
      hostOnline: true,
      runs: [run],
      chats: [
        { chat: job, unreadCount: 0, latestMessagePreview: "new message", latestActivityAt: now },
        { chat: home, unreadCount: 2, latestMessagePreview: "older", latestActivityAt: earlier },
        {
          chat: { ...home, botId: foreignBotId },
          unreadCount: 20,
          latestMessagePreview: "private",
          latestActivityAt: now,
        },
      ],
      workers: [
        worker,
        { ...worker, id: BotWorkerId.make("wrong-origin"), originThreadId: home.threadId },
        { ...worker, botId: foreignBotId },
      ],
    };
    const view = projectBotSidebar(input);
    expect(view.chats.map(({ chat, workers }) => [chat.id, workers.map(({ id }) => id)])).toEqual([
      [home.id, []],
      [job.id, [worker.id]],
    ]);
    expect(view.summary).toMatchObject({
      latestMessagePreview: "new message",
      unreadCount: 2,
      needsYouCount: 1,
      activeRunCount: 0,
      runState: "needs_you",
    });
    const read = projectBotSidebar({
      ...input,
      chats: input.chats.map((chat) => ({ ...chat, unreadCount: 0 })),
    });
    expect(read.summary).toMatchObject({ unreadCount: 0, needsYouCount: 1 });
  });

  it("filters per Bot and distinguishes queued, owner action, and terminal runs", () => {
    const input = { botId, runs: [run, { ...run, botId: foreignBotId }], workers: [worker] };
    expect(projectBotTasks({ ...input, filter: "waiting" })).toEqual([
      { kind: "run", run: { ...run, waitingReason: "queued" } },
    ]);
    expect(projectBotTasks({ ...input, filter: "needs_you" })).toEqual([
      { kind: "worker", worker },
    ]);
    expect(projectBotTasks({ ...input, chatId: job.id, filter: "waiting" })).toEqual([]);
    expect(botTaskBucket({ kind: "run", run: { ...run, status: "skipped" } })).toBe("completed");
    expect(botTaskBucket({ kind: "run", run: { ...run, status: "failed" } })).toBe("failed");
  });
});
