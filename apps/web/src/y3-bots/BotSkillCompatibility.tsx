import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { botSkillIssues } from "@t3tools/client-runtime/state/y3Bots";
import type {
  BotCheckSkillCompatibilityInput,
  BotSkillCompatibility,
  BotSkillCompatibilityReason,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type * as Cause from "effect/Cause";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { useStableCallback } from "../hooks/useStableCallback";
import { y3Bots } from "./rpc";

const reasons = {
  too_large: msg("This skill exceeds the size limit."),
  unreadable: msg("The host could not read this skill."),
  not_found: msg("The host could not find this skill."),
  invalid_file: msg("This skill is not a valid skill file."),
  changed_since_pin: msg(
    "This skill changed since it was authorized. Remove it and review it before adding it again.",
  ),
} satisfies Record<BotSkillCompatibilityReason, string>;

export function useBotSkillCompatibility(
  environmentId: EnvironmentId,
  draft: BotCheckSkillCompatibilityInput | null,
) {
  const input =
    draft && draft.selectedSkills.length > 0
      ? {
          ...draft,
          ...(draft.authorizedProjectIds && {
            authorizedProjectIds: draft.authorizedProjectIds.toSorted(),
          }),
          selectedSkills: [...new Set(draft.selectedSkills)].sort(),
        }
      : null;
  const target = input && { environmentId, input };
  const key = JSON.stringify(target);
  const atom = y3Bots.checkSkillCompatibility(target);
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const [rejection, setRejection] = useState<{
    key: string;
    issues: readonly BotSkillCompatibility[];
  } | null>(null);
  if (rejection && rejection.key !== key) setRejection(null);
  const recordRejection = useStableCallback((cause: Cause.Cause<unknown>, submittedKey: string) => {
    const issues = botSkillIssues(cause);
    if (issues.length === 0) return false;
    if (key === submittedKey) setRejection({ key, issues });
    return true;
  });
  const checking = target !== null && result.waiting;
  const report = !checking && result._tag === "Success" ? result.value : null;
  const byName = new Map(report?.skills.map((skill) => [skill.name, skill]));
  const rejected = rejection?.key === key ? rejection.issues : [];
  const issues = new Map<string, BotSkillCompatibility>();
  for (const name of input?.selectedSkills ?? []) {
    const skill = byName.get(name);
    if (skill?.status === "unsupported") issues.set(name, skill);
  }
  for (const skill of rejected) issues.set(skill.name, skill);
  const failed =
    target !== null &&
    !checking &&
    (!report || input?.selectedSkills.some((name) => !byName.has(name)));
  return {
    issues,
    checking,
    failed,
    blocked: checking || failed || issues.size > 0,
    showRejection: (cause: Cause.Cause<unknown>) => recordRejection(cause, key),
    retry: () => {
      setRejection(null);
      refresh();
    },
  };
}

export type BotSkillCompatibilityState = ReturnType<typeof useBotSkillCompatibility>;

export function BotSkillCompatibilityNotice({
  compatibility,
}: {
  compatibility: BotSkillCompatibilityState;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  if (!compatibility.blocked) return null;
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const formatKiB = (bytes: number) => `${number.format(bytes / 1024)} KiB`;
  const formatBytes = (bytes: number) => `${number.format(bytes)} B`;
  return (
    <div className="grid justify-items-start gap-1 text-xs">
      {compatibility.checking && (
        <p role="status" className="text-muted-foreground">
          <T>Checking skill compatibility…</T>
        </p>
      )}
      {compatibility.failed && (
        <p role="alert" className="text-warning">
          <T>Could not check skill compatibility.</T>
        </p>
      )}
      {compatibility.issues.size > 0 && (
        <ul role="alert" className="grid max-h-32 gap-1 overflow-auto text-warning">
          {[...compatibility.issues.values()].map(({ name, reason, sizeBytes, maxBytes }) => {
            const oversized = reason === "too_large";
            const size =
              sizeBytes === undefined
                ? gt`Size unavailable`
                : oversized
                  ? formatBytes(sizeBytes)
                  : formatKiB(sizeBytes);
            const limit = oversized
              ? `${formatBytes(maxBytes)} (${formatKiB(maxBytes)})`
              : formatKiB(maxBytes);
            return (
              <li key={name} className="wrap-anywhere">
                <span className="font-medium">{name}</span>
                {": "}
                {size} / {limit}
                {" · "}
                {reason ? m(reasons[reason]) : gt`The host did not report a compatibility reason.`}
              </li>
            );
          })}
        </ul>
      )}
      {(compatibility.failed || compatibility.issues.size > 0) && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={compatibility.retry}
          disabled={compatibility.checking}
        >
          <T>Retry skill check</T>
        </Button>
      )}
    </div>
  );
}
