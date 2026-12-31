import { useAtomValue } from "@effect/atom-react";
import {
  BotClientRequestId,
  Y3BotsError,
  type BotAutomation,
  type BotAutomationId,
  type BotChat,
  type BotDetail,
  type BotRun,
  type BotRunAutomationNowInput,
  type BotRunStatus,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { T, Var, msg, useGT, useMessages, type Msg } from "gt-react";
import {
  CalendarClockIcon,
  EllipsisIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { Alert, AlertAction, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Switch } from "../components/ui/switch";
import { cn, randomUUID } from "../lib/utils";
import { useConnectedEnvironmentIds } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { formatElapsedDurationLabel } from "../timestampFormat";
import { AutomationEditorDialog } from "./AutomationEditorDialog";
import {
  BotCard,
  BotDialog,
  BotFacts,
  BotModelDisplay,
  BotPermissionLabel,
  BotTime,
} from "./BotControls";
import {
  BotCapabilityAlert,
  BotStatusAlert,
  BotStatusBadge,
  BotWaitingLabel,
} from "./BotStatusAlerts";
import { useBotTargetCapabilities } from "./useBotTargetCapabilities";
import { BotSessionLink } from "./BotTasksTab";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useOwnerWindow } from "../lib/ownerWindow";
import { BotPageBody, BotWorkbench, type BotPanel } from "./BotWorkbench";
import { y3Bots } from "./state";
import { BotChatScope, useBotProjectScope } from "./BotChatScope";
import { botChatProjectId } from "./botProjectScope";

const isBotError = Schema.is(Y3BotsError);
const minute = 60_000;
const filters = [
  { value: "all", label: msg("All") },
  { value: "completed", label: msg("Successful") },
  { value: "skipped", label: msg("Skipped") },
  { value: "stopped", label: msg("Stopped") },
  { value: "failed", label: msg("Failed") },
  { value: "running", label: msg("Running") },
  { value: "queued", label: msg("Queued") },
  { value: "needs_you", label: msg({ context: "Bot pending attention" })`Needs you` },
] as const satisfies ReadonlyArray<{ value: BotRunStatus | "all"; label: string | Msg }>;
type Filter = (typeof filters)[number]["value"];
const isActiveRun = (run: Pick<BotRun, "status">) =>
  run.status === "running" || run.status === "needs_you" || run.status === "queued";

const weekdays = [
  msg("Sun"),
  msg("Mon"),
  msg("Tue"),
  msg("Wed"),
  msg("Thu"),
  msg("Fri"),
  msg("Sat"),
];
export function BotCadence({ automation }: { automation: BotAutomation }) {
  const m = useMessages();
  const gt = useGT();
  const { schedule } = automation;
  if (schedule.type === "once")
    return (
      <>
        <T>Once</T> · <BotTime value={schedule.runAt} timezone={automation.timezone} />
      </>
    );
  if (schedule.type === "interval") return gt`Every ${{ minutes: schedule.everyMs / minute }} min`;
  const days = schedule.weekdays
    ?.map((day) => weekdays[day])
    .filter((label) => label !== undefined)
    .map((label) => m(label))
    .join(", ");
  return days ? (
    <>
      {days} · {schedule.timeOfDay}
    </>
  ) : (
    gt`Daily at ${{ time: schedule.timeOfDay }}`
  );
}

function TriggerLabel({ kind }: { kind: BotRun["triggerKind"] }) {
  return kind === "manual" ? <T>Manual</T> : kind === "scheduled" ? <T>Scheduled</T> : <T>Event</T>;
}

function Duration({ run }: { run: BotRun }) {
  const m = useMessages();
  return run.startedAt && run.finishedAt
    ? formatElapsedDurationLabel(run.startedAt, Date.parse(run.finishedAt), m)
    : null;
}

type ScheduleTarget = ReturnType<ReturnType<typeof useBotTargetCapabilities>["automation"]>;

function ScheduleTargetRecovery({
  environmentId,
  target,
}: {
  environmentId: EnvironmentId;
  target: ScheduleTarget;
}) {
  if (!target)
    return (
      <p className="text-xs text-warning-foreground">
        <T>Edit the schedule and choose an active destination chat.</T>
      </p>
    );
  if (target.capability === "supported") return null;
  return (
    <BotCapabilityAlert
      environmentId={environmentId}
      reason={target.capability}
      provider={target.provider}
    />
  );
}

export function BotAutomationsTab({
  environmentId,
  detail,
  panel,
  onChat,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  panel: BotPanel;
  onChat: (chat: BotChat) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const { bot } = detail;
  const [editor, setEditor] = useState<BotAutomation | "new" | null>(null);
  const [removing, setRemoving] = useState<BotAutomation | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [cursor, setCursor] = useState<string[]>([]);
  const [picked, setPicked] = useState<BotRun["id"] | null>(null);
  const [pending, setPending] = useState<BotAutomationId | null>(null);
  const [rejected, setRejected] = useState<{
    input: BotRunAutomationNowInput;
    queue: boolean;
    message: string;
  } | null>(null);
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const { automation: targetCapability } = useBotTargetCapabilities(environmentId, detail);
  const scope = useBotProjectScope(environmentId, detail);
  const targetProject = (destination: BotAutomation["destination"]) => {
    if (destination.type === "home") return undefined;
    const chat = detail.chats.find((chat) => chat.id === destination.jobChatId);
    return chat ? botChatProjectId(detail, chat) : destination.projectId;
  };
  const canRun = useAtomValue(y3Bots.runAutomationNow.permissionAtom(environmentId));
  const canToggle = useAtomValue(y3Bots.setAutomationEnabled.permissionAtom(environmentId));
  const canEdit = useAtomValue(y3Bots.upsertAutomation.permissionAtom(environmentId));
  const canRemove = useAtomValue(y3Bots.deleteAutomation.permissionAtom(environmentId));
  const canStop = useAtomValue(y3Bots.stopRun.permissionAtom(environmentId));
  const runNow = useAtomCommand(y3Bots.runAutomationNow, { reportFailure: false });
  const toggle = useAtomCommand(y3Bots.setAutomationEnabled);
  const stop = useAtomCommand(y3Bots.stopRun);
  const remove = useAtomCommand(y3Bots.deleteAutomation);
  const runs = useEnvironmentQuery(
    y3Bots.listRuns({
      environmentId,
      input: {
        botId: bot.id,
        scope: "automation",
        limit: 60,
        ...(cursor.length > 0 ? { cursor: cursor[cursor.length - 1]! } : {}),
      },
    }),
  );
  const items = (runs.data?.items ?? []).filter(
    (run) =>
      run.automationId &&
      (run.source === undefined || run.source === "automation") &&
      (filter === "all" || run.status === filter),
  );
  const active = items.find((run) => run.id === picked) ?? items[0];
  const activeSchedule = detail.automations.find(
    (schedule) => schedule.id === active?.automationId,
  );
  const runnable = (schedule: BotAutomation | undefined) =>
    !!schedule?.enabled &&
    !schedule.needsRetarget &&
    bot.status === "active" &&
    connected &&
    canRun &&
    pending === null &&
    scope.allows(targetProject(schedule.destination)) &&
    targetCapability(schedule.destination)?.capability === "supported";
  async function run(schedule: BotAutomation | undefined) {
    if (!schedule || !runnable(schedule)) return;
    const input =
      rejected?.input.automationId === schedule.id
        ? rejected.input
        : {
            botId: bot.id,
            automationId: schedule.id,
            clientRequestId: BotClientRequestId.make(randomUUID()),
          };
    setPending(schedule.id);
    const result = await runNow({ environmentId, input });
    setPending(null);
    if (result._tag === "Success") {
      setRejected(null);
      setPicked(result.value.id);
      setFilter("all");
      setCursor([]);
    } else {
      const cause = squashAtomCommandFailure(result);
      setRejected({
        input,
        queue: isBotError(cause) && cause.code === "queue_full",
        message: cause instanceof Error ? cause.message : gt`The run could not be started.`,
      });
    }
  }
  const rejectedSchedule = detail.automations.find(({ id }) => id === rejected?.input.automationId);
  const wide = useMediaQuery({ min: 1160 });
  const focusTarget = (id: string, fallback?: string) => {
    const target =
      view?.document.getElementById(id) ??
      (fallback ? view?.document.getElementById(fallback) : null);
    if (!target) return;
    panel.closeOnNavigation(target);
    if (!wide && panel.open) return;
    view?.requestAnimationFrame(() => {
      target.scrollIntoView({ block: "nearest" });
      target.focus({ preventScroll: true });
    });
  };
  return (
    <>
      <BotWorkbench
        panel={panel}
        context={
          active ? (
            <AutomationRunDetails
              key={active.id}
              environmentId={environmentId}
              run={active}
              detail={detail}
              canStop={canStop}
              canRetry={runnable(activeSchedule)}
              retryTarget={
                activeSchedule && !activeSchedule.needsRetarget
                  ? targetCapability(activeSchedule.destination)
                  : null
              }
              onRun={activeSchedule ? () => void run(activeSchedule) : undefined}
              onStop={() =>
                void stop({ environmentId, input: { botId: bot.id, runId: active.id } })
              }
              onSchedule={() =>
                focusTarget(
                  active.automationId ? `bot-automation-${active.automationId}` : "bot-schedules",
                  "bot-schedules",
                )
              }
              onOpenSession={panel.closeOnNavigation}
              onChat={onChat}
            />
          ) : (
            <p className="p-4 text-sm text-muted-foreground">
              <T>Select a run to see its recorded settings.</T>
            </p>
          )
        }
        main={
          <BotPageBody>
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">
                  <T>Automations</T>
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  <T>Schedules post into a selected chat using explicit run limits.</T>
                </p>
              </div>
              <Button
                size="sm"
                variant="silk"
                disabled={!canEdit || bot.status === "archived"}
                onClick={() => setEditor("new")}
              >
                <PlusIcon />
                <T>New schedule</T>
              </Button>
            </header>
            {rejected?.queue ? (
              <BotStatusAlert
                kind="queue"
                onView={() => {
                  setFilter("queued");
                  setCursor([]);
                  focusTarget("bot-run-list");
                }}
                onRetry={() => void run(rejectedSchedule)}
                retryDisabled={!runnable(rejectedSchedule)}
                onDismiss={() => setRejected(null)}
              />
            ) : (
              rejected && (
                <Alert variant="error">
                  <AlertDescription>{rejected.message}</AlertDescription>
                  <AlertAction>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={gt`Dismiss notification`}
                      onClick={() => setRejected(null)}
                    >
                      <XIcon />
                    </Button>
                  </AlertAction>
                </Alert>
              )
            )}
            <BotCard
              id="bot-schedules"
              tabIndex={-1}
              className="divide-y divide-border overflow-hidden"
            >
              {detail.automations.length === 0 && (
                <p className="p-4 text-sm text-muted-foreground">
                  <T>No schedules yet</T>
                </p>
              )}
              {detail.automations.map((schedule) => {
                const destination =
                  schedule.destination.type === "job_chat" ? schedule.destination : null;
                const chat = destination
                  ? detail.chats.find(
                      ({ id, kind }) => id === destination.jobChatId && kind === "job",
                    )
                  : null;
                const needsRetarget =
                  schedule.needsRetarget || (destination?.jobChatId != null && !chat);
                const target = needsRetarget ? null : targetCapability(schedule.destination);
                const targetAllowed = scope.allows(targetProject(schedule.destination));
                const live = detail.items.flatMap((item) =>
                  item.kind === "run" && item.run.automationId === schedule.id ? [item.run] : [],
                );
                const running = live.find(
                  (run) => run.status === "running" || run.status === "needs_you",
                );
                const queued = live.find((run) => run.status === "queued");
                return (
                  <div
                    key={schedule.id}
                    id={`bot-automation-${schedule.id}`}
                    tabIndex={-1}
                    className="flex flex-wrap items-center gap-3 px-4 py-3"
                  >
                    <CalendarClockIcon className="size-4 shrink-0 text-primary" />
                    <div className="min-w-0 flex-1 text-sm">
                      <p className="truncate font-semibold">{schedule.name}</p>
                      <p className="text-xs text-muted-foreground">
                        <BotCadence automation={schedule} /> · {schedule.timezone} ·{" "}
                        {chat?.title ?? (destination ? <T>Job chat</T> : <T>Home Chat</T>)}
                        {" · "}
                        {scope.projectLabel(targetProject(schedule.destination))}
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">
                        {!schedule.enabled ? (
                          <BotStatusBadge status="paused" />
                        ) : schedule.nextRunAt ? (
                          <BotTime value={schedule.nextRunAt} timezone={schedule.timezone} />
                        ) : (
                          <T>No next run</T>
                        )}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!runnable(schedule)}
                        onClick={() => void run(schedule)}
                      >
                        <PlayIcon />
                        <T>Run now</T>
                      </Button>
                      <Switch
                        aria-label={gt`Enable ${{ name: schedule.name }}`}
                        checked={schedule.enabled}
                        disabled={
                          !canToggle ||
                          bot.status === "archived" ||
                          (!schedule.enabled &&
                            (!targetAllowed || target?.capability !== "supported"))
                        }
                        onCheckedChange={(enabled) => {
                          if (enabled && (!targetAllowed || target?.capability !== "supported"))
                            return;
                          void toggle({
                            environmentId,
                            input: { botId: bot.id, automationId: schedule.id, enabled },
                          });
                        }}
                      />
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label={gt`Schedule actions`}
                            />
                          }
                        >
                          <EllipsisIcon />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          <MenuItem
                            disabled={!canEdit || bot.status === "archived"}
                            onClick={() => setEditor(schedule)}
                          >
                            <PencilIcon />
                            <T>Edit schedule</T>
                          </MenuItem>
                          {[running, queued].map(
                            (run) =>
                              run && (
                                <MenuItem
                                  key={run.id}
                                  disabled={!canStop}
                                  onClick={() =>
                                    void stop({
                                      environmentId,
                                      input: { botId: bot.id, runId: run.id },
                                    })
                                  }
                                >
                                  <SquareIcon />
                                  {run.status === "queued" ? (
                                    <T>Cancel queued run</T>
                                  ) : (
                                    <T>Stop running</T>
                                  )}
                                </MenuItem>
                              ),
                          )}
                          <MenuItem
                            variant="destructive"
                            disabled={!canRemove}
                            onClick={() => setRemoving(schedule)}
                          >
                            <Trash2Icon />
                            <T>Delete schedule</T>
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    </div>
                    {needsRetarget ? (
                      <p className="w-full text-xs text-warning-foreground">
                        <T>
                          The destination Job Chat was deleted. Choose a new chat before resuming.
                        </T>
                      </p>
                    ) : chat?.status === "archived" ? (
                      <p className="w-full text-xs text-warning-foreground">
                        <T>
                          The destination Job Chat is archived. Restore it or choose a different
                          chat before resuming.
                        </T>
                      </p>
                    ) : target?.capability !== "supported" ? (
                      <div className="w-full">
                        <ScheduleTargetRecovery environmentId={environmentId} target={target} />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </BotCard>
            <section id="bot-run-list" tabIndex={-1} className="grid gap-2.5">
              <h3 className="font-semibold">
                <T>Run history</T>
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {filters.map(({ value, label }) => (
                  <Button
                    key={value}
                    size="sm-pill"
                    variant={filter === value ? "secondary" : "ghost"}
                    aria-pressed={filter === value}
                    onClick={() => {
                      setFilter(value);
                      setPicked(null);
                      setCursor([]);
                    }}
                  >
                    {m(label)}
                  </Button>
                ))}
              </div>
              <BotCard className="divide-y divide-border overflow-hidden">
                {runs.error && (
                  <p role="alert" className="p-4 text-sm text-destructive-foreground">
                    {runs.error}
                  </p>
                )}
                {!runs.error && items.length === 0 && (
                  <p className="p-4 text-sm text-muted-foreground">
                    {runs.data ? <T>No matching runs on this page</T> : <T>Loading runs…</T>}
                  </p>
                )}
                {items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active?.id === item.id}
                    className={cn(
                      "grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 text-start hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      active?.id === item.id && "bg-accent/70",
                    )}
                    onClick={() => {
                      setPicked(item.id);
                      panel.onOpenChange(true);
                    }}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">
                        {item.title ?? <T>Automation run</T>}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        <BotTime value={item.createdAt} /> ·{" "}
                        <TriggerLabel kind={item.triggerKind} />
                        {(item.resultSummary ?? item.errorMessage) && (
                          <> · {item.resultSummary ?? item.errorMessage}</>
                        )}
                      </p>
                    </div>
                    <div className="grid justify-items-end gap-1 text-xs text-muted-foreground">
                      <BotStatusBadge status={item.status} />
                      <Duration run={item} />
                    </div>
                  </button>
                ))}
              </BotCard>
              <div className="flex flex-wrap gap-2">
                {cursor.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCursor(cursor.slice(0, -1))}
                  >
                    <T>Newer runs</T>
                  </Button>
                )}
                {runs.data?.nextCursor && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setCursor([...cursor, runs.data!.nextCursor!])}
                  >
                    <T>Older runs</T>
                  </Button>
                )}
              </div>
            </section>
          </BotPageBody>
        }
      />
      {editor && (
        <AutomationEditorDialog
          environmentId={environmentId}
          detail={detail}
          automation={editor === "new" ? null : editor}
          onClose={() => setEditor(null)}
        />
      )}
      {removing && (
        <BotDialog
          title={<T>Delete schedule?</T>}
          description={
            <T>
              <Var>{removing.name}</Var> will no longer start new runs. Prior run records stay
              available.
            </T>
          }
          onClose={() => setRemoving(null)}
          onSubmit={async (event) => {
            event.preventDefault();
            if (!canRemove) return;
            const result = await remove({
              environmentId,
              input: { botId: bot.id, automationId: removing.id },
            });
            if (result._tag === "Success") setRemoving(null);
          }}
          footer={
            <Button variant="destructive" type="submit" disabled={!canRemove}>
              <T>Delete schedule</T>
            </Button>
          }
        >
          <p className="text-sm text-muted-foreground">
            <T>Pause the schedule instead if you want to enable it again later.</T>
          </p>
        </BotDialog>
      )}
    </>
  );
}

function AutomationRunDetails({
  environmentId,
  detail,
  run,
  canRetry,
  retryTarget,
  canStop,
  onRun,
  onStop,
  onSchedule,
  onOpenSession,
  onChat,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  run: BotRun;
  canRetry: boolean;
  retryTarget: ScheduleTarget;
  canStop: boolean;
  onRun: (() => void) | undefined;
  onStop: () => void;
  onSchedule: () => void;
  onOpenSession: () => void;
  onChat: (chat: BotChat) => void;
}) {
  const { configSnapshot: config } = run;
  const chat = detail.chats.find(({ id }) => id === run.chatId);
  return (
    <section className="grid gap-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          <T>Run details</T>
        </h3>
        <BotStatusBadge status={run.status} />
      </div>
      {run.waitingReason && (
        <p className="text-xs text-muted-foreground">
          <BotWaitingLabel reason={run.waitingReason} />
        </p>
      )}
      {run.status === "skipped" && run.waitingReason === "host_offline" && (
        <BotStatusAlert kind="missed" onView={onSchedule} />
      )}
      {run.status !== "failed" && run.resultSummary && (
        <p className="whitespace-pre-wrap break-words text-xs">{run.resultSummary}</p>
      )}
      <h4 className="text-xs font-semibold text-muted-foreground">
        <T>Configuration at trigger time</T>
      </h4>
      <BotFacts
        rows={[
          { id: "run-record", label: <T>Run record</T>, value: <code>{run.id}</code> },
          { id: "trigger", label: <T>Trigger</T>, value: <TriggerLabel kind={run.triggerKind} /> },
          {
            id: "trigger-time",
            label: <T>Trigger time</T>,
            value: (
              <BotTime value={config.scheduledFor ?? run.createdAt} timezone={config.timezone} />
            ),
          },
          { id: "timezone", label: <T>Timezone</T>, value: config.timezone },
          { id: "destination", label: <T>Destination</T>, value: chat?.title ?? run.chatId },
          {
            id: "workspace",
            label: <T>Workspace</T>,
            value: chat ? (
              <BotChatScope environmentId={environmentId} detail={detail} chat={chat} />
            ) : (
              <T>Unknown</T>
            ),
          },
          {
            id: "model",
            label: <T>Model</T>,
            value: (
              <BotModelDisplay environmentId={environmentId} selection={config.modelSelection} />
            ),
          },
          {
            id: "permission-ceiling",
            label: <T>Permission ceiling</T>,
            value: <BotPermissionLabel mode={config.permissionCeiling} />,
          },
          { id: "maximum-turns", label: <T>Maximum turns</T>, value: config.bounds.maxTurns },
          {
            id: "maximum-minutes",
            label: <T>Maximum minutes</T>,
            value: config.bounds.maxElapsedMs / minute,
          },
          {
            id: "concurrent-workers",
            label: <T>Concurrent Workers</T>,
            value: config.bounds.maxConcurrentWorkers,
          },
          { id: "queue-depth", label: <T>Queue depth</T>, value: config.bounds.maxQueueDepth },
        ]}
      />
      <details className="text-xs">
        <summary className="cursor-pointer font-medium">
          <T>Recorded prompt and options</T>
        </summary>
        <pre className="mt-2 whitespace-pre-wrap break-words">{config.prompt}</pre>
        {config.modelSelection.options?.map(({ id, value }) => (
          <div key={id} className="break-words text-muted-foreground">
            {id}: {String(value)}
          </div>
        ))}
      </details>
      {run.status === "failed" && (
        <BotStatusAlert
          kind="failed"
          message={run.errorMessage}
          onOpen={() => {
            if (chat) onChat(chat);
          }}
          {...(onRun ? { onRetry: onRun, retryDisabled: !canRetry } : {})}
        />
      )}
      {onRun &&
        (run.status === "failed" ||
          (run.status === "skipped" && run.waitingReason === "host_offline")) && (
          <ScheduleTargetRecovery environmentId={environmentId} target={retryTarget} />
        )}
      <div className="grid gap-2">
        <BotSessionLink
          environmentId={environmentId}
          detail={detail}
          threadId={run.targetThreadId}
          onOpen={onOpenSession}
        />
        {run.status === "skipped" && run.waitingReason === "host_offline" && (
          <Button size="sm" variant="silk" disabled={!canRetry} onClick={onRun}>
            <PlayIcon />
            <T>Run once</T>
          </Button>
        )}
        {isActiveRun(run) && (
          <Button size="sm" variant="destructive-outline" disabled={!canStop} onClick={onStop}>
            <SquareIcon />
            {run.status === "queued" ? <T>Cancel queued run</T> : <T>Stop running</T>}
          </Button>
        )}
      </div>
    </section>
  );
}
