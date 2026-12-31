import { useAtomValue } from "@effect/atom-react";
import { BotChatScope } from "./BotChatScope";
import { BotHomeTasksPanel } from "./BotHomeTasksPanel";
import { Link } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { buildThreadRouteParams } from "../threadRoutes";
import type {
  BotChat,
  BotDetail,
  BotTaskFilter,
  BotTaskItem,
  BotWorker,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T, msg, useMessages, type Msg } from "gt-react";
import { ArrowUpRightIcon, ListChecksIcon, ShieldIcon, SquareIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { cn } from "../lib/utils";
import { BotCard, BotFacts, BotModelDisplay, BotPermissionLabel, BotTime } from "./BotControls";
import { BotStatusBadge, BotWaitingLabel } from "./BotStatusAlerts";
import { BotPageBody, BotWorkbench, type BotPanel } from "./BotWorkbench";
import { y3Bots } from "./state";

export function BotSessionLink({
  environmentId,
  detail,
  threadId,
  children,
  onOpen,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  threadId: ThreadId;
  children?: React.ReactNode;
  onOpen?: () => void;
}) {
  const worker = detail.workers.find(({ workerThreadId }) => workerThreadId === threadId);
  const chat = worker
    ? detail.chats.find(({ id }) => id === worker.chatId)
    : detail.chats.find((item) => item.threadId === threadId);
  if (!chat) return null;
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={() => onOpen?.()}
      render={
        chat.kind === "assigned" && !worker ? (
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(scopeThreadRef(environmentId, chat.threadId))}
          />
        ) : (
          <Link
            to="/bots/$environmentId/$botId"
            params={{ environmentId, botId: detail.bot.id }}
            search={{ chat: chat.id, ...(worker ? { worker: worker.id } : {}) }}
          />
        )
      }
    >
      <ArrowUpRightIcon />
      {children ?? <T>Open session</T>}
    </Button>
  );
}

const filters = [
  { value: "all", label: msg("All") },
  { value: "needs_you", label: msg({ context: "Bot pending attention" })`Needs you` },
  { value: "running", label: msg("Running") },
  { value: "waiting", label: msg("Waiting") },
  { value: "completed", label: msg("Completed") },
  { value: "failed", label: msg("Failed") },
] as const satisfies ReadonlyArray<{ value: BotTaskFilter; label: string | Msg }>;

const botTaskKey = (item: BotTaskItem) =>
  item.kind === "run"
    ? `run:${item.run.id}`
    : item.kind === "worker"
      ? `worker:${item.worker.id}`
      : `request:${item.request.id}`;
function taskProps(item: BotTaskItem, detail: BotDetail) {
  const value =
    item.kind === "run" ? item.run : item.kind === "worker" ? item.worker : item.request;
  const chat = detail.chats.find(({ id }) => id === value.chatId);
  return {
    status: value.status,
    reason: value.waitingReason,
    chat,
    date: "updatedAt" in value ? value.updatedAt : value.createdAt,
    title:
      item.kind === "run" &&
      chat?.kind === "job" &&
      (item.run.source === "coordinator" || item.run.source === "manual")
        ? chat.title
        : "title" in value
          ? value.title
          : chat?.title,
    threadId:
      item.kind === "run"
        ? item.run.targetThreadId
        : item.kind === "worker"
          ? item.worker.workerThreadId
          : item.request.threadId,
    summary:
      item.kind === "run"
        ? (item.run.errorMessage ?? item.run.resultSummary)
        : item.kind === "worker"
          ? item.worker.summary
          : null,
  };
}
function TaskSource({ item, chat }: { item: BotTaskItem; chat: BotChat | undefined }) {
  if (item.kind === "worker") return <T>Worker</T>;
  if (item.kind === "run") {
    if (item.run.source === "coordinator") return <T>Coordinator</T>;
    if (item.run.source === "worker") return <T>Worker</T>;
    if (item.run.source === "automation" || item.run.automationId) return <T>Automation</T>;
    if (item.run.source === "manual") return <T>Manual</T>;
  }
  if (chat?.kind === "assigned") return <T>Assigned project thread</T>;
  return chat?.kind === "job" ? <T>Job chat</T> : <T>Home Chat</T>;
}

export function BotTasksTab({
  environmentId,
  detail,
  fresh = true,
  panel,
  onChat,
  onWorker,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  fresh?: boolean;
  panel: BotPanel;
  onChat: (chat: BotChat) => void;
  onWorker: (worker: BotWorker) => void;
}) {
  const m = useMessages();
  const [filter, setFilter] = useState<BotTaskFilter>("all");
  const [cursors, setCursors] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const input = {
    botId: detail.bot.id,
    filter,
    ...(cursors.length > 0 ? { cursor: cursors[cursors.length - 1]! } : {}),
  };
  const tasks = useEnvironmentQuery(y3Bots.listTasks({ environmentId, input }));
  const items = tasks.data?.items ?? [];
  const active = items.find((item) => botTaskKey(item) === selected) ?? items[0];
  return (
    <BotWorkbench
      panel={panel}
      context={
        active ? (
          <TaskDetails
            item={active}
            detail={detail}
            environmentId={environmentId}
            onChat={onChat}
            onWorker={onWorker}
            onOpenSession={panel.closeOnNavigation}
          />
        ) : (
          <div className="p-4 text-sm text-muted-foreground">
            <T>Select an item to see its details.</T>
          </div>
        )
      }
      main={
        <BotPageBody>
          <BotHomeTasksPanel
            environmentId={environmentId}
            detail={detail}
            fresh={fresh}
            onChat={onChat}
          />
          <header>
            <h2 className="text-xl font-semibold">
              <T>All tasks</T>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <T>Review requests, runs, and Workers across this Bot’s conversations.</T>
            </p>
          </header>
          <div className="flex flex-wrap gap-1.5">
            {filters.map(({ value, label }) => (
              <Button
                key={value}
                size="sm-pill"
                variant={filter === value ? "secondary" : "ghost"}
                aria-pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                  setCursors([]);
                  setSelected(null);
                }}
              >
                {m(label)}
              </Button>
            ))}
          </div>
          <BotCard className="divide-y divide-border overflow-hidden">
            {tasks.error && (
              <p role="alert" className="p-4 text-sm text-destructive-foreground">
                {tasks.error}
              </p>
            )}
            {!tasks.error && items.length === 0 && (
              <p className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
                <ListChecksIcon className="size-4" />
                {tasks.data === null ? <T>Loading tasks…</T> : <T>No tasks in this view</T>}
              </p>
            )}
            {items.map((item) => {
              const key = botTaskKey(item);
              const { title, status, reason, chat, date } = taskProps(item, detail);
              return (
                <button
                  type="button"
                  key={key}
                  aria-pressed={active && botTaskKey(active) === key}
                  className={cn(
                    "grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-start hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    active && botTaskKey(active) === key && "bg-accent/70",
                  )}
                  onClick={() => {
                    setSelected(key);
                    panel.onOpenChange(true);
                  }}
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {title ?? <T>Runtime request</T>}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      <TaskSource item={item} chat={chat} />
                      {chat && (
                        <>
                          {" "}
                          ·{" "}
                          <BotChatScope environmentId={environmentId} detail={detail} chat={chat} />
                        </>
                      )}
                      {reason && (
                        <>
                          {" "}
                          · <BotWaitingLabel reason={reason} />
                        </>
                      )}
                    </p>
                  </div>
                  <div className="grid justify-items-end gap-1">
                    <BotStatusBadge status={status} />
                    <span className="text-xs text-muted-foreground">
                      <BotTime value={date} relative />
                    </span>
                  </div>
                </button>
              );
            })}
          </BotCard>
          <div className="flex gap-2">
            {cursors.length > 0 && (
              <Button size="sm" variant="outline" onClick={() => setCursors(cursors.slice(0, -1))}>
                <T>Previous page</T>
              </Button>
            )}
            {tasks.data?.nextCursor && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCursors([...cursors, tasks.data!.nextCursor!])}
              >
                <T>Next page</T>
              </Button>
            )}
          </div>
        </BotPageBody>
      }
    />
  );
}

function TaskDetails({
  item,
  detail,
  environmentId,
  onChat,
  onWorker,
  onOpenSession,
}: {
  item: BotTaskItem;
  detail: BotDetail;
  environmentId: EnvironmentId;
  onChat: (chat: BotChat) => void;
  onWorker: (worker: BotWorker) => void;
  onOpenSession: () => void;
}) {
  const { status, reason, chat, date, title, summary, threadId } = taskProps(item, detail);
  const canStopWorker = useAtomValue(y3Bots.stopWorker.permissionAtom(environmentId));
  const canStopRun = useAtomValue(y3Bots.stopRun.permissionAtom(environmentId));
  const stopRun = useAtomCommand(y3Bots.stopRun);
  const stopWorker = useAtomCommand(y3Bots.stopWorker);
  const mayStop = status === "running" || status === "queued" || status === "needs_you";
  return (
    <section className="grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          <T>Task details</T>
        </h3>
        <BotStatusBadge status={status} />
      </div>
      <p className="break-words text-sm font-semibold">{title ?? <T>Runtime request</T>}</p>
      {reason && (
        <p className="text-xs text-muted-foreground">
          <BotWaitingLabel reason={reason} />
        </p>
      )}
      {summary && <p className="whitespace-pre-wrap break-words text-sm">{summary}</p>}
      <BotFacts
        rows={[
          { id: "source", label: <T>Source</T>, value: <TaskSource item={item} chat={chat} /> },
          { id: "conversation", label: <T>Conversation</T>, value: chat?.title ?? <T>Unknown</T> },
          {
            id: "workspace",
            label: <T>Workspace</T>,
            value: chat ? (
              <BotChatScope environmentId={environmentId} detail={detail} chat={chat} />
            ) : (
              <T>Unknown</T>
            ),
          },
          { id: "updated", label: <T>Updated</T>, value: <BotTime value={date} /> },
          ...(item.kind === "worker"
            ? [
                {
                  id: "model",
                  label: <T>Model</T>,
                  value: <BotModelDisplay environmentId={environmentId} selection={item.worker} />,
                },
                {
                  id: "ceiling",
                  label: <T>Permission ceiling</T>,
                  value: <BotPermissionLabel mode={item.worker.permissionCeiling} />,
                },
                {
                  id: "worktree",
                  label: <T>Worktree</T>,
                  value: item.worker.worktreePath ?? <T>Not created</T>,
                },
              ]
            : item.kind === "run"
              ? [{ id: "record", label: <T>Run record</T>, value: <code>{item.run.id}</code> }]
              : []),
        ]}
      />
      <div className="grid gap-2">
        {item.kind === "runtime_request" && threadId ? (
          <BotSessionLink
            environmentId={environmentId}
            detail={detail}
            threadId={threadId}
            onOpen={onOpenSession}
          >
            <ShieldIcon />
            {reason === "approval" ? <T>Inspect approval</T> : <T>Open request</T>}
          </BotSessionLink>
        ) : item.kind === "worker" && threadId ? (
          <Button size="sm" variant="outline" onClick={() => onWorker(item.worker)}>
            <ArrowUpRightIcon />
            <T>Open Worker</T>
          </Button>
        ) : chat ? (
          <Button size="sm" variant="outline" onClick={() => onChat(chat)}>
            <ArrowUpRightIcon />
            <T>Open session</T>
          </Button>
        ) : null}
        {mayStop && item.kind === "run" && (
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={!canStopRun}
            onClick={() =>
              void stopRun({ environmentId, input: { botId: detail.bot.id, runId: item.run.id } })
            }
          >
            <SquareIcon />
            <T>Stop run</T>
          </Button>
        )}
        {mayStop && item.kind === "worker" && (
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={!canStopWorker}
            onClick={() =>
              void stopWorker({
                environmentId,
                input: { botId: detail.bot.id, workerId: item.worker.id },
              })
            }
          >
            <SquareIcon />
            <T>Stop Worker</T>
          </Button>
        )}
      </div>
    </section>
  );
}
