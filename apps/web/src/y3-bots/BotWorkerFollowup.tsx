import type { BotWorker } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId, NodeId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react";
import { createContext, use } from "react";
import { BotStatusBadge } from "./BotStatusAlerts";

export const BotWorkersContext = createContext<{
  readonly environmentId: EnvironmentId;
  readonly workers: ReadonlyArray<BotWorker>;
} | null>(null);

export function BotWorkerFollowup({ worker }: { readonly worker: BotWorker }) {
  if (worker.latestFollowupRunId === undefined) return null;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">
        <T>Latest follow-up</T>
      </span>
      <BotStatusBadge status={worker.status} />
      {worker.summary && <span className="min-w-0 truncate">{worker.summary}</span>}
    </span>
  );
}

export function DelegatedWorkerFollowup({
  environmentId,
  parentThreadId,
  taskId,
}: {
  readonly environmentId: EnvironmentId;
  readonly parentThreadId: ThreadId;
  readonly taskId: NodeId;
}) {
  const context = use(BotWorkersContext);
  const worker =
    context?.environmentId === environmentId
      ? context.workers.find(
          (item) => item.originThreadId === parentThreadId && item.taskId === taskId,
        )
      : undefined;
  return worker === undefined ? null : <BotWorkerFollowup worker={worker} />;
}
