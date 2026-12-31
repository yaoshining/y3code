import type { BotChat, BotDetail } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { useBotProjectScope } from "./BotChatScope";
import { BotCard } from "./BotControls";
import { BotJobHostAccessCard } from "./BotJobHostAccessCard";
import { BotJobLifecycle } from "./BotJobLifecycle";
import { botMcpGatewaySendBlock } from "./BotMcpRuntimeAlert";
import { BotStatusBadge } from "./BotStatusAlerts";

export function BotHomeTasksPanel({
  environmentId,
  detail,
  fresh,
  onChat,
  compact = false,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  fresh: boolean;
  onChat: (chat: BotChat) => void;
  compact?: boolean;
}) {
  const gt = useGT();
  const sendBlock = botMcpGatewaySendBlock(detail, useMessages());
  const { jobLabel } = useBotProjectScope(environmentId, detail);
  const [filter, setFilter] = useState<"active" | "archived">("active");
  if (detail.jobSessions === undefined) return null;
  const chats = new Map(
    detail.chats.filter(({ kind }) => kind === "job").map((chat) => [chat.id, chat]),
  );
  const jobs = detail.jobSessions.filter(
    ({ archivedAt }) => (archivedAt !== null) === (filter === "archived"),
  );
  const content = (
    <div className="grid min-w-0 gap-2 px-3 pb-3">
      <div>
        <ToggleGroup
          aria-label={gt`Filter task sessions`}
          value={[filter]}
          onValueChange={([value]) => {
            if (value === "active" || value === "archived") setFilter(value);
          }}
        >
          <ToggleGroupItem value="active" size="sm">
            <T>Active</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="archived" size="sm">
            <T>Archived</T>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {jobs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {filter === "active" ? (
            <T>No active task sessions.</T>
          ) : (
            <T>No archived task sessions.</T>
          )}
        </p>
      ) : (
        <ul className="grid gap-2">
          {jobs.map((job) => {
            const chat = chats.get(job.chatId);
            if (!chat) return null;
            const workspace = jobLabel(job);
            const result = job.latestResult;
            const progress = job.latestProgress;
            const summary =
              result && (!progress || result.at >= progress.at) ? result.summary : progress?.text;
            return (
              <li
                key={job.chatId}
                aria-label={job.title}
                className="grid min-w-0 gap-2 rounded-lg border border-border/60 p-2.5"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h3 className="min-w-0 text-sm font-semibold wrap-anywhere">{job.title}</h3>
                  <BotStatusBadge status={job.status} job />
                  <span className="max-w-full rounded-full border border-border px-2 py-0.5 text-xs wrap-anywhere text-muted-foreground">
                    {workspace}
                  </span>
                </div>
                {summary && <p className="line-clamp-3 text-sm wrap-anywhere">{summary}</p>}
                <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <span>{gt`Pending requests: ${{ count: job.pendingRequestCount }}`}</span>
                  <span>{gt`Workers: ${{ active: job.activeWorkerCount }} active / ${{ total: job.totalWorkerCount }} total`}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <Button size="xs" variant="outline" onClick={() => onChat(chat)}>
                    <ArrowUpRightIcon /> <T>Open Job Chat</T>
                  </Button>
                  <BotJobLifecycle
                    environmentId={environmentId}
                    chat={chat}
                    job={job}
                    fresh={fresh}
                    botActive={detail.bot.status === "active"}
                    sendBlock={sendBlock}
                  />
                </div>
                <BotJobHostAccessCard
                  environmentId={environmentId}
                  detail={detail}
                  chat={chat}
                  job={job}
                  workspace={workspace}
                  fresh={fresh}
                />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
  return (
    <BotCard>
      {compact ? (
        <details open>
          <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
            <T>Task activity</T>
          </summary>
          {content}
        </details>
      ) : (
        <section>
          <h2 className="px-3 py-2 text-sm font-semibold">
            <T>Task activity</T>
          </h2>
          {content}
        </section>
      )}
    </BotCard>
  );
}
