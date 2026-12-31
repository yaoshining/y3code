import { BotTimezone, type BotAutomation } from "@t3tools/contracts/y3Bots";
import { MIN_SCHEDULED_TASK_INTERVAL_MS } from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const isBotTimezone = Schema.is(BotTimezone);

export function botOnceAt(value: string, timeZone: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !isBotTimezone(timeZone)) return null;
  const local = Option.getOrNull(
    DateTime.makeZoned(`${value}:00Z`, {
      timeZone,
      adjustForTimeZone: true,
      disambiguation: "reject",
    }),
  );
  return local && DateTime.formatIsoZoned(local).slice(0, 16) === value
    ? DateTime.formatIso(local)
    : null;
}

// A preview only: the host scheduler owns admission and the persisted next occurrence.
export function previewBotSchedule(
  schedule: BotAutomation["schedule"],
  timeZone: string,
  now: number,
): string | null {
  if (!isBotTimezone(timeZone)) return null;
  if (schedule.type === "once") return Date.parse(schedule.runAt) > now ? schedule.runAt : null;
  if (schedule.type === "interval") {
    const slot = DateTime.make(now + schedule.everyMs);
    return schedule.everyMs >= MIN_SCHEDULED_TASK_INTERVAL_MS
      ? Option.getOrNull(Option.map(slot, DateTime.formatIso))
      : null;
  }
  const time = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(schedule.timeOfDay);
  if (!time) return null;
  const from = DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(now), timeZone);
  const fromWeekday = DateTime.toParts(from).weekDay;
  for (let offset = -1; offset <= 7; offset += 1) {
    if (schedule.weekdays && !schedule.weekdays.includes((fromWeekday + offset + 7) % 7)) continue;
    const candidate = DateTime.mutate(from, (date) => {
      date.setUTCDate(date.getUTCDate() + offset);
      date.setUTCHours(Number(time[1]), Number(time[2]), 0, 0);
    });
    if (DateTime.toEpochMillis(candidate) > now) return DateTime.formatIso(candidate);
  }
  return null;
}
