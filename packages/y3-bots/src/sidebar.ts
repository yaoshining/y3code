import type {
  BotChat,
  BotRecord,
  BotRunState,
  BotRunSummary,
  BotSummary,
  BotTaskFilter,
  BotTaskItem,
  BotWaitingReason,
  BotWorker,
} from "@t3tools/contracts/y3Bots";
import { botRunOccupiesSlot } from "./admission.ts";

interface SidebarChatActivity {
  readonly chat: BotChat;
  readonly latestMessagePreview: string | null;
  readonly latestActivityAt: string | null;
  readonly unreadCount: number;
}

interface BotSidebarInput {
  readonly bot: BotRecord;
  readonly chats: readonly SidebarChatActivity[];
  readonly workers: readonly BotWorker[];
  readonly runs: readonly BotRunSummary[];
  readonly hostOnline: boolean;
  readonly modelUnavailableReason?: string;
}

function byNewest(left: string | null, right: string | null) {
  const leftMs = left === null ? -Infinity : Date.parse(left);
  const rightMs = right === null ? -Infinity : Date.parse(right);
  return leftMs > rightMs ? -1 : leftMs < rightMs ? 1 : 0;
}

function byId(left: string, right: string) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function byUpdated<T extends { readonly id: string; readonly updatedAt: string }>(
  left: T,
  right: T,
) {
  return byNewest(left.updatedAt, right.updatedAt) || byId(left.id, right.id);
}

export function projectBotSidebar(input: BotSidebarInput) {
  const botId = input.bot.id;
  const chats = input.chats
    .filter(({ chat }) => chat.botId === botId)
    .sort((left, right) => {
      if (left.chat.kind === "home" && right.chat.kind !== "home") return -1;
      if (right.chat.kind === "home" && left.chat.kind !== "home") return 1;
      return (
        byNewest(left.latestActivityAt, right.latestActivityAt) || byUpdated(left.chat, right.chat)
      );
    });
  const threads = new Map(chats.map(({ chat }) => [chat.id, chat.threadId]));
  const workersByChat = new Map<BotChat["id"], BotWorker[]>();
  const workers = input.workers
    .filter(
      (worker) => worker.botId === botId && threads.get(worker.chatId) === worker.originThreadId,
    )
    .sort(byUpdated);
  for (const worker of workers) {
    const group = workersByChat.get(worker.chatId);
    if (group) group.push(worker);
    else workersByChat.set(worker.chatId, [worker]);
  }
  const runs = input.runs
    .filter((run) => run.botId === botId && threads.get(run.chatId) === run.targetThreadId)
    .sort(byUpdated);
  const visibleChats = chats.filter(
    ({ chat }) => chat.status === "active" && chat.detachedAt === undefined,
  );
  const latestMessage = visibleChats.reduce<SidebarChatActivity | undefined>((latest, chat) => {
    if (chat.latestMessagePreview === null) return latest;
    return !latest || byNewest(chat.latestActivityAt, latest.latestActivityAt) < 0 ? chat : latest;
  }, undefined);
  const latestActivityAt = [
    latestMessage?.latestActivityAt,
    runs[0]?.updatedAt,
    workers[0]?.updatedAt,
    ...visibleChats.map(({ latestActivityAt }) => latestActivityAt),
  ].reduce<string | null>(
    (latest, value) => (value && byNewest(value, latest) < 0 ? value : latest),
    null,
  );
  const needsYouCount =
    runs.filter((run) => run.status === "needs_you").length +
    workers.filter((worker) => worker.status === "needs_you").length;
  const activeRunCount = runs.filter((run) => botRunOccupiesSlot(run.status)).length;
  let runState: BotRunState = "idle";
  if (input.bot.status !== "active") runState = "paused";
  else if (!input.hostOnline) runState = "offline";
  else if (needsYouCount > 0) runState = "needs_you";
  else if (activeRunCount > 0 || workers.some((worker) => worker.status === "running"))
    runState = "running";
  else if (
    runs.some((run) => run.status === "queued") ||
    workers.some((worker) => worker.status === "queued")
  )
    runState = "waiting";
  else if (input.modelUnavailableReason !== undefined || runs[0]?.status === "failed")
    runState = "error";

  const summary: BotSummary = {
    ...input.bot,
    latestMessagePreview: latestMessage?.latestMessagePreview?.slice(0, 512) ?? null,
    latestActivityAt,
    unreadCount: visibleChats.reduce((count, { unreadCount }) => count + unreadCount, 0),
    needsYouCount,
    activeRunCount,
    runState,
    ...(input.modelUnavailableReason === undefined
      ? {}
      : { modelUnavailableReason: input.modelUnavailableReason.slice(0, 512) }),
  };
  return {
    summary,
    chats: chats.map((entry) => ({ ...entry, workers: workersByChat.get(entry.chat.id) ?? [] })),
  };
}

export function botTaskBucket(item: BotTaskItem): Exclude<BotTaskFilter, "all"> {
  if (item.kind === "runtime_request") return "needs_you";
  const { status, waitingReason } = item.kind === "run" ? item.run : item.worker;
  if (status === "running" && waitingReason === "worker_running") return "waiting";
  switch (status) {
    case "queued":
      return "waiting";
    case "running":
    case "needs_you":
    case "failed":
      return status;
    case "completed":
    case "stopped":
    case "skipped":
      return "completed";
  }
}

export function botTaskWaitingReason(item: BotTaskItem): BotWaitingReason | null {
  if (item.kind === "runtime_request") return item.request.waitingReason;
  const { status, waitingReason } = item.kind === "run" ? item.run : item.worker;
  return (
    waitingReason ??
    (status === "queued" ? "queued" : status === "needs_you" ? "owner_action" : null)
  );
}

export function projectBotTasks(input: {
  readonly botId: BotRecord["id"];
  readonly chatId?: BotChat["id"];
  readonly filter?: BotTaskFilter;
  readonly runs: readonly BotRunSummary[];
  readonly workers: readonly BotWorker[];
}) {
  const matches = ({ botId, chatId }: Pick<BotWorker, "botId" | "chatId">) =>
    botId === input.botId && (input.chatId === undefined || input.chatId === chatId);
  const items: Array<Exclude<BotTaskItem, { kind: "runtime_request" }>> = [
    ...input.runs.filter(matches).map((run) => ({ kind: "run" as const, run })),
    ...input.workers.filter(matches).map((worker) => ({ kind: "worker" as const, worker })),
  ];
  return items
    .filter(
      (item) =>
        input.filter === undefined ||
        input.filter === "all" ||
        botTaskBucket(item) === input.filter,
    )
    .sort((left, right) =>
      byUpdated(
        left.kind === "run" ? left.run : left.worker,
        right.kind === "run" ? right.run : right.worker,
      ),
    )
    .map((item) => {
      const waitingReason = botTaskWaitingReason(item);
      return item.kind === "run"
        ? { kind: item.kind, run: { ...item.run, waitingReason } }
        : { kind: item.kind, worker: { ...item.worker, waitingReason } };
    });
}
