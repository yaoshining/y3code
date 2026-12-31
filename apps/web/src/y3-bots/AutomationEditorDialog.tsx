import { useAtomValue } from "@effect/atom-react";
import {
  BotUpsertAutomationInput,
  type BotAutomation,
  type BotDetail,
  type BotOfflinePolicy,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { T, msg, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Textarea } from "../components/ui/textarea";
import { useAtomCommand } from "../state/use-atom-command";
import { BotDialog, BotField, BotProjectSelect, BotSelect } from "./BotControls";
import { useBotProjectScope } from "./BotChatScope";
import { botChatProjectId, botProjectIds } from "./botProjectScope";
import { BotCapabilityAlert } from "./BotStatusAlerts";
import { useBotTargetCapabilities } from "./useBotTargetCapabilities";
import { y3Bots } from "./state";
import { botOnceAt, isBotTimezone, previewBotSchedule } from "./schedule.logic";

const weekdays = [
  msg("Sun"),
  msg("Mon"),
  msg("Tue"),
  msg("Wed"),
  msg("Thu"),
  msg("Fri"),
  msg("Sat"),
];
const isInput = Schema.is(BotUpsertAutomationInput);
const minute = 60_000;
const localTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
type Schedule = BotAutomation["schedule"];

export function AutomationEditorDialog({
  environmentId,
  detail,
  automation,
  onClose,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  automation: BotAutomation | null;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [now] = useState(() => Date.now());
  const [name, setName] = useState(automation?.name ?? "");
  const [prompt, setPrompt] = useState(automation?.prompt ?? "");
  const [timezone, setTimezone] = useState(automation?.timezone ?? localTimezone() ?? "UTC");
  const [type, setType] = useState<Schedule["type"]>(automation?.schedule.type ?? "fixed_time");
  const [once, setOnce] = useState(() =>
    automation?.schedule.type === "once"
      ? Option.getOrElse(
          Option.map(
            DateTime.makeZoned(automation.schedule.runAt, { timeZone: automation.timezone }),
            (value) => DateTime.formatIsoZoned(value).slice(0, 16),
          ),
          () => "",
        )
      : "",
  );
  const [time, setTime] = useState(
    automation?.schedule.type === "fixed_time"
      ? automation.schedule.timeOfDay.padStart(5, "0")
      : "09:00",
  );
  const [days, setDays] = useState<readonly number[]>(
    automation?.schedule.type === "fixed_time" ? (automation.schedule.weekdays ?? []) : [],
  );
  const [interval, setInterval] = useState(
    String(automation?.schedule.type === "interval" ? automation.schedule.everyMs / minute : 60),
  );
  const [destination, setDestination] = useState(
    automation?.needsRetarget
      ? null
      : automation?.destination.type === "job_chat"
        ? (automation.destination.jobChatId ?? "new")
        : "home",
  );
  const [projectId, setProjectId] = useState(
    automation?.destination.type === "job_chat" ? (automation.destination.projectId ?? null) : null,
  );
  const [jobTitle, setJobTitle] = useState(
    automation?.destination.type === "job_chat" ? (automation.destination.jobChatTitle ?? "") : "",
  );
  const [turns, setTurns] = useState(String(automation?.bounds.maxTurns ?? 6));
  const [elapsed, setElapsed] = useState(
    String((automation?.bounds.maxElapsedMs ?? 10 * minute) / minute),
  );
  const [workers, setWorkers] = useState(String(automation?.bounds.maxConcurrentWorkers ?? 0));
  const [queue, setQueue] = useState(String(automation?.bounds.maxQueueDepth ?? 3));
  const [offline, setOffline] = useState<BotOfflinePolicy>(automation?.offlinePolicy ?? "skip");
  const [pending, setPending] = useState(false);
  const allowed = useAtomValue(y3Bots.upsertAutomation.permissionAtom(environmentId));
  const upsert = useAtomCommand(y3Bots.upsertAutomation);
  const liveAutomation = automation && detail.automations.find(({ id }) => id === automation.id);
  const pausedRemotely = automation?.enabled === true && liveAutomation?.enabled === false;
  const tz = timezone.trim();
  const runAt = type === "once" && isBotTimezone(tz) ? botOnceAt(once, tz) : null;
  const scope = useBotProjectScope(environmentId, detail);
  const jobs = detail.chats.filter((chat) => chat.kind === "job" && chat.status === "active");
  const targetChat = jobs.find((chat) => chat.id === destination);
  const targetAllowed = targetChat
    ? scope.allows(botChatProjectId(detail, targetChat))
    : destination !== "new" || scope.allows(projectId ?? undefined);
  const base = {
    botId: detail.bot.id,
    ...(automation ? { id: automation.id } : {}),
    name: name.trim(),
    prompt,
    timezone: tz,
    offlinePolicy: offline,
    bounds: {
      maxTurns: Number(turns),
      maxElapsedMs: Number(elapsed) * minute,
      maxConcurrentWorkers: Number(workers),
      maxQueueDepth: Number(queue),
    },
    destination:
      destination === "home"
        ? { type: "home" as const }
        : {
            type: "job_chat" as const,
            ...(targetChat ? { jobChatId: targetChat.id } : {}),
            ...(destination === "new" && jobTitle.trim() ? { jobChatTitle: jobTitle.trim() } : {}),
            ...(destination === "new" && projectId ? { projectId } : {}),
          },
  };
  const input: BotUpsertAutomationInput =
    type === "once"
      ? { ...base, scheduleKind: "once", schedule: { type, runAt: runAt ?? "" } }
      : type === "interval"
        ? {
            ...base,
            scheduleKind: "recurring",
            schedule: { type, everyMs: Number(interval) * minute },
          }
        : {
            ...base,
            scheduleKind: "recurring",
            schedule: { type, timeOfDay: time, ...(days.length ? { weekdays: days } : {}) },
          };
  const capability = useBotTargetCapabilities(environmentId, detail).automation(input.destination);
  const target = destination === "home" || destination === "new" || targetChat ? capability : null;
  const valid =
    targetAllowed &&
    (!liveAutomation?.needsRetarget || destination === "home" || !!targetChat) &&
    isInput(input) &&
    [turns, elapsed, workers, queue].every((value) => value !== "") &&
    (type !== "interval" || (Number.isInteger(Number(interval)) && Number(interval) <= 525_600)) &&
    (destination === "home" ||
      !!targetChat ||
      (destination === "new" && detail.bot.status === "active"));
  const next = valid ? previewBotSchedule(input.schedule, tz, now) : null;
  const enabled =
    allowed &&
    (!automation || !!liveAutomation) &&
    !pending &&
    valid &&
    (automation !== null || target?.capability === "supported") &&
    (type !== "once" ||
      next !== null ||
      (automation?.schedule.type === "once" && automation.schedule.runAt === runAt));
  const stamp = next
    ? new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: tz,
      }).format(new Date(next))
    : null;
  return (
    <BotDialog
      title={automation ? <T>Edit schedule</T> : <T>New schedule</T>}
      description={
        <T>
          Deliver a prompt at a scheduled time using the destination chat’s saved runtime and these
          run limits.
        </T>
      }
      width="schedule"
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <Button type="submit" variant="silk" disabled={!enabled}>
          <T>Save schedule</T>
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!enabled) return;
        setPending(true);
        const result = await upsert({ environmentId, input });
        setPending(false);
        if (result._tag === "Success") onClose();
      }}
    >
      {!target ? (
        <p role="status" className="text-sm text-warning">
          <T>Edit the schedule and choose an active destination chat.</T>
        </p>
      ) : target.capability !== "supported" ? (
        <BotCapabilityAlert
          environmentId={environmentId}
          reason={target.capability}
          provider={target.provider}
        />
      ) : null}
      {pausedRemotely && (
        <p role="status" className="text-sm text-warning">
          <T>This schedule was paused elsewhere. Saving will keep it paused.</T>
        </p>
      )}
      {automation && !liveAutomation && (
        <p role="alert" className="text-sm text-destructive-foreground">
          <T>This schedule no longer exists.</T>
        </p>
      )}
      <BotField label={gt`Schedule name`}>
        <Input
          value={name}
          maxLength={100}
          required
          onChange={(event) => setName(event.target.value)}
        />
      </BotField>
      <BotField label={gt`Scheduled prompt`}>
        <Textarea
          value={prompt}
          maxLength={32768}
          rows={4}
          required
          onChange={(event) => setPrompt(event.target.value)}
        />
      </BotField>
      <div className="grid gap-3 sm:grid-cols-2">
        <BotSelect<Schedule["type"]>
          label={gt`Cadence`}
          value={type}
          choices={[
            { value: "once", label: gt`Once` },
            { value: "fixed_time", label: gt`Recurring at a time` },
            { value: "interval", label: gt`Recurring interval` },
          ]}
          onChange={setType}
        />
        {type === "once" ? (
          <BotField
            label={gt`Date and time`}
            hint={
              once && isBotTimezone(tz) && runAt === null ? (
                <T>
                  This wall time does not identify a single occurrence in the selected timezone.
                </T>
              ) : null
            }
          >
            <Input
              type="datetime-local"
              value={once}
              onChange={(event) => setOnce(event.target.value)}
              required
            />
          </BotField>
        ) : type === "fixed_time" ? (
          <BotField label={gt`Time of day`}>
            <Input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              required
            />
          </BotField>
        ) : (
          <BotField label={gt`Interval in minutes`}>
            <Input
              type="number"
              min={1}
              max={525600}
              value={interval}
              onChange={(event) => setInterval(event.target.value)}
              required
            />
          </BotField>
        )}
      </div>
      {type === "fixed_time" && (
        <fieldset className="flex flex-wrap gap-2 rounded-lg border px-3 py-2">
          <legend className="px-1 text-xs font-medium">
            <T>Weekdays (none selected means every day)</T>
          </legend>
          {weekdays.map((label, index) => (
            <label key={label} className="flex items-center gap-1 text-xs">
              <Checkbox
                checked={days.includes(index)}
                onCheckedChange={(active) =>
                  setDays(
                    active ? [...days, index].toSorted() : days.filter((day) => day !== index),
                  )
                }
              />
              {m(label)}
            </label>
          ))}
        </fieldset>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <BotField
          label={gt`IANA timezone`}
          hint={tz && !isBotTimezone(tz) ? <T>Enter a valid IANA timezone.</T> : null}
        >
          <Input
            value={timezone}
            onChange={(event) => setTimezone(event.target.value)}
            placeholder={gt`Asia/Shanghai`}
            required
          />
        </BotField>
        {liveAutomation?.needsRetarget && (
          <p className="text-sm text-muted-foreground">
            <T>
              Choose Home Chat or an active Job Chat. To use a new Job Chat, create it from the Chat
              tab, then return to select it.
            </T>
          </p>
        )}
        <BotSelect
          label={gt`Destination`}
          value={destination}
          choices={[
            { value: "home", label: gt`Home Chat` },
            ...jobs.map((chat) => ({
              value: chat.id,
              label: `${chat.title} · ${scope.chatLabel(chat)}`,
              disabled: !scope.allows(botChatProjectId(detail, chat)),
            })),
            {
              value: "new",
              label: gt`Create a job chat`,
              disabled:
                detail.bot.status !== "active" || automation?.destination.type === "job_chat",
            },
          ]}
          onChange={setDestination}
        />
      </div>
      {destination === "new" && (
        <>
          <BotField label={gt`New job chat title (optional)`}>
            <Input
              value={jobTitle}
              maxLength={200}
              onChange={(event) => setJobTitle(event.target.value)}
            />
          </BotField>
          <BotProjectSelect
            environmentId={environmentId}
            value={projectId}
            onChange={setProjectId}
            authorizedProjectIds={botProjectIds(detail)}
            allowDefault
          />
        </>
      )}
      <fieldset className="grid grid-cols-2 gap-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">
          <T>Run limits</T>
        </legend>
        <BotField label={gt`Maximum turns`}>
          <Input
            type="number"
            min={1}
            max={100}
            value={turns}
            onChange={(event) => setTurns(event.target.value)}
            required
          />
        </BotField>
        <BotField label={gt`Maximum minutes`}>
          <Input
            type="number"
            min={1}
            max={1440}
            value={elapsed}
            onChange={(event) => setElapsed(event.target.value)}
            required
          />
        </BotField>
        <BotField label={gt`Concurrent Workers`}>
          <Input
            type="number"
            min={0}
            max={16}
            value={workers}
            onChange={(event) => setWorkers(event.target.value)}
            required
          />
        </BotField>
        <BotField label={gt`Queue depth`}>
          <Input
            type="number"
            min={0}
            max={32}
            value={queue}
            onChange={(event) => setQueue(event.target.value)}
            required
          />
        </BotField>
      </fieldset>
      <BotSelect<BotOfflinePolicy>
        label={gt`If the host is offline`}
        value={offline}
        choices={[
          { value: "skip", label: gt`Skip missed runs` },
          { value: "skip_notify", label: gt`Skip and notify` },
        ]}
        onChange={setOffline}
      />
      <p className="text-xs text-muted-foreground">
        {stamp ? (
          gt`Next run preview: ${{ time: stamp }} (${{ timezone: tz }})`
        ) : (
          <T>No upcoming occurrence for these values.</T>
        )}
      </p>
    </BotDialog>
  );
}
