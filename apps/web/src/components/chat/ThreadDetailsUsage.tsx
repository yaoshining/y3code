import * as Arr from "effect/Array";
import * as Schema from "effect/Schema";
import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type LimitPace,
  type LimitPoolMember,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration, limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, TrendingUpIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject, type MouseEventHandler } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { AccountChip, accountInitials } from "../usage/UsageLimitsPooled";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_CHEVRON_CLASS } from "./threadDetailsPanelStyles";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  nextPoolReset,
  poolSources,
  resolveThreadDetailsLimits,
  resolveThreadHttpQuotas,
} from "./ThreadDetailsUsage.logic";
import { Badge } from "../ui/badge";
import { LedQuotaMeter } from "../usage/LedQuotaMeter";
import { PaceIcon } from "../usage/UsageLimits";

const LegacyCollapsedLimitGroups = Schema.Array(Schema.String);
const isLegacyCollapsed = Schema.is(LegacyCollapsedLimitGroups);
const CollapsedLimitGroups = Schema.Union([
  LegacyCollapsedLimitGroups,
  Schema.Record(Schema.String, Schema.Boolean),
]);

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
}

export type UsageTone = "error" | "warning" | null;
type SpotlightTrigger = MouseEventHandler<HTMLButtonElement>;

const SPOTLIGHT_CARD =
  "relative silk-hairline-top flex flex-col gap-2 rounded-xl border border-border bg-card p-3 stock-dark:border-(--silk-soft-edge) stock-dark:bg-(--silk-surface-glass) stock-dark:shadow-(--silk-card-shadow)";

function limitTone(left: number, ahead: boolean): UsageTone {
  if (left <= 10) return "error";
  if (left <= 20 || ahead) return "warning";
  return null;
}

export function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  model,
  sources,
  cwd,
  spotlight = false,
  onSpotlight,
}: Omit<ThreadDetailsUsageInput, "contextWindow"> & {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly spotlight?: boolean;
  readonly onSpotlight?: SpotlightTrigger;
}) {
  const gt = useGT();
  const m = useMessages();
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const limitsRef = useRef<HTMLDivElement>(null);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const resolved = resolveThreadDetailsLimits(providerInstanceId, model, providers, sources, now);
  const quotas = resolveThreadHttpQuotas(providerInstanceId, sources);

  const provider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
  const notice = limits && limitsNotice(limits, m);
  const windows =
    resolved?.kind === "pool" ? resolved.windows : notice ? [] : (limits?.windows ?? []);
  const rows = [
    ...windows.map((window) => ({
      key: `${window.kind}:${window.id}`,
      window,
      accountLabel: undefined,
      driver: "members" in window ? window.members[0]?.account.driver : provider?.driver,
    })),
    ...quotas.map((quota) => ({ ...quota, driver: provider?.driver })),
  ];
  const groups = Object.entries(
    Arr.groupBy(rows, ({ driver, accountLabel }) => JSON.stringify([driver, accountLabel])),
  ).map(([key, group]) => {
    const limits = group.map(({ key, window }) => ({
      key,
      reading: limitReading(window, now, showUsed),
    }));
    // Only native Claude windows use seven_day to distinguish the general allowance.
    const { driver, accountLabel } = group[0];
    const weeklyLimits = limits.filter(
      ({ reading }) =>
        reading.window.kind === "weekly" &&
        (accountLabel !== undefined ||
          driver !== "claudeAgent" ||
          reading.window.id === "seven_day"),
    );
    return { key, group, limits, weeklyLimits };
  });
  const [saved, setCollapsed] = useLocalStorage(
    `t3code:thread-details:collapsed-limits:${JSON.stringify([environmentId, providerInstanceId])}`,
    {},
    CollapsedLimitGroups,
  );
  function collapsedGroups(value: typeof saved) {
    if (!isLegacyCollapsed(value)) return value;
    // The old array implicitly marked every other visible group as open.
    return Object.fromEntries([
      ...groups.map(({ key }) => [key, false] as const),
      ...value.map((key) => [key, true] as const),
    ]);
  }
  const collapsed = collapsedGroups(saved);
  const access =
    limits?.needsUsageAccess && providerInstanceId !== null ? (
      <UsageAccessRow
        environmentId={environmentId}
        instanceId={providerInstanceId}
        providers={providers}
      />
    ) : null;
  if (spotlight) {
    return (
      <section className={SPOTLIGHT_CARD}>
        <h3 className="text-xs font-medium text-muted-foreground stock-dark:text-(--silk-violet)">
          {gt`Usage limits`}
        </h3>
        <div className="flex flex-col gap-3">
          {access}
          {!access && rows.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {notice ?? gt`No usage limits reported.`}
            </p>
          ) : null}
          {groups.flatMap(({ group, limits }) =>
            limits.map(({ key, reading }) => (
              <LimitRow
                key={key}
                anchor={limitsRef}
                now={now}
                showUsed={showUsed}
                accountLabel={group[0].accountLabel}
                reading={reading}
                spotlight
              />
            )),
          )}
        </div>
      </section>
    );
  }
  if (!resolved && quotas.length === 0) return null;

  return (
    <ThreadDetailsSection
      headingId="thread-details-usage-heading"
      title={gt`Usage limits`}
      showHeading={false}
      data-thread-details-compact-rows={
        limits?.needsUsageAccess || rows.length === 0 ? true : undefined
      }
    >
      <div
        ref={limitsRef}
        className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 gap-y-1 text-xs"
      >
        {access ??
          (notice && quotas.length === 0 ? (
            <UsageRow
              label={gt({ context: "usage limits row label" })`Limits`}
              fill={null}
              tone={null}
              value={gt`Unavailable`}
              description={[notice]}
              tooltip={<span className="text-foreground">{notice}</span>}
              onSpotlight={onSpotlight}
            />
          ) : null)}
        {groups.map(({ key, group, limits, weeklyLimits }) => {
          const { driver, accountLabel, window: first } = group[0];
          const pool = "members" in first ? first : null;
          const label =
            (driver === provider?.driver && !pool && provider?.displayName?.trim()) ||
            (driver ? (providerClients.get(driver)?.label ?? driver) : gt`Usage limits`);
          const count = pool?.columns.length ?? 1;
          const [weekly] = weeklyLimits;
          const summary = weekly ? [weekly] : limits.length > 3 ? limits.slice(0, 2) : limits;
          const overflow = (weekly ? weeklyLimits : limits).length - summary.length;
          return (
            <Collapsible
              key={key}
              open={!(collapsed[key] ?? Boolean(weekly))}
              onOpenChange={(open) =>
                setCollapsed((current) => ({ ...collapsedGroups(current), [key]: !open }))
              }
              className="col-span-3 min-w-0"
            >
              <CollapsibleTrigger render={<ThreadDetailsControl />} className="group/limits">
                {driver ? (
                  <ProviderInstanceIcon
                    driverKind={driver}
                    displayName={label}
                    iconClassName="size-4"
                  />
                ) : null}
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate">{label}</span>
                  {weekly ? (
                    <span className="truncate text-xs font-normal text-muted-foreground group-aria-expanded/limits:hidden">
                      {weekly.reading.window.label}
                    </span>
                  ) : null}
                  {accountLabel ? (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {accountLabel}
                    </span>
                  ) : count > 1 ? (
                    <span className="hidden truncate text-xs font-normal text-muted-foreground group-aria-expanded/limits:inline">
                      {m(
                        msg`${plural(
                          { count },
                          {
                            one: part`${{ count }} account`,
                            other: part`${{ count }} accounts`,
                          },
                        )}`,
                      )}
                    </span>
                  ) : null}
                </span>
                <span className="ms-auto flex shrink-0 items-center gap-2">
                  <span
                    className={cn(
                      "flex items-center text-xs tabular-nums group-aria-expanded/limits:hidden",
                      weekly ? "gap-1.5" : "gap-3",
                    )}
                  >
                    {summary.map(({ key, reading: { window, displayed, tone } }) => (
                      <span key={key} className={limitValueColor(tone)}>
                        {!weekly && <span className="sr-only">{window.label} </span>}
                        {displayed}%
                      </span>
                    ))}
                    {overflow > 0 ? (
                      <span className="text-muted-foreground">+{overflow}</span>
                    ) : null}
                  </span>
                  <span className="sr-only group-aria-expanded/limits:hidden">
                    {showUsed
                      ? gt({ context: "consumed usage" })`Used`
                      : gt({ context: "remaining usage" })`Left`}
                  </span>
                  <ChevronDownIcon
                    aria-hidden
                    className={cn(
                      THREAD_DETAILS_PANEL_CHEVRON_CLASS,
                      "-rotate-90 transition-transform group-aria-expanded/limits:rotate-0 motion-reduce:transition-none rtl:group-aria-[expanded=false]/limits:rotate-90",
                    )}
                  />
                </span>
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div className="mx-px flex flex-wrap gap-x-3 gap-y-1 px-2.5 pt-0.5">
                  {limits.flatMap(({ key, reading }) => {
                    const { weeklyMembers } = reading;
                    const props = { anchor: limitsRef, now, showUsed, accountLabel, onSpotlight };
                    if (!weeklyMembers) {
                      return <LimitRow key={key} {...props} reading={reading} />;
                    }
                    return weeklyMembers.map((member) => (
                      <LimitRow
                        key={JSON.stringify([key, member.account.key])}
                        {...props}
                        member={member}
                        reading={limitReading(member.window, now, showUsed)}
                      />
                    ));
                  })}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          );
        })}
      </div>
    </ThreadDetailsSection>
  );
}

/** Limits that need Y3 Code to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  return (
    <>
      <div className="col-span-3 grid h-6 grid-cols-subgrid items-center px-2.5">
        <span className="text-muted-foreground">
          {gt({ context: "usage limits row label" })`Limits`}
        </span>
        <span className="col-span-2 text-end">
          {canAnswer ? (
            <Button size="micro" variant="outline" onClick={() => setOpen(true)}>
              {gt({ context: "allow reading an agent's usage limits" })`Set up`}
            </Button>
          ) : (
            <span className="text-muted-foreground">{gt`Unavailable`}</span>
          )}
        </span>
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

const TELEMETRY_RING_RADIUS = 5.25;
const TELEMETRY_RING_CIRCUMFERENCE = 2 * Math.PI * TELEMETRY_RING_RADIUS;

function compactQuotaWindowLabel(label: string) {
  const normalized = label.trim().toLowerCase();
  if (normalized === "weekly" || normalized === "7-day" || normalized === "7 days") return "7d";
  if (normalized === "daily" || normalized === "1-day" || normalized === "24 hours") return "24h";
  const hours = normalized.match(/^(\d+)\s*(?:-|\s)?(?:h|hr|hrs|hour|hours)$/);
  if (hours) return `${hours[1]}h`;
  const days = normalized.match(/^(\d+)\s*(?:-|\s)?(?:d|day|days)$/);
  if (days) return `${days[1]}d`;
  return label;
}

function TelemetryRing({
  percent,
  className,
}: {
  readonly percent: number;
  readonly className: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const strokeDashoffset = TELEMETRY_RING_CIRCUMFERENCE * (1 - clamped / 100);
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 shrink-0 -rotate-90">
      <circle
        cx="8"
        cy="8"
        r={TELEMETRY_RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        className="text-border/80 stock-dark:text-(--silk-glass-border)"
      />
      <circle
        cx="8"
        cy="8"
        r={TELEMETRY_RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray={TELEMETRY_RING_CIRCUMFERENCE}
        strokeDashoffset={strokeDashoffset}
        className={className}
      />
    </svg>
  );
}

export function ComposerTelemetryStrip({
  usage,
  onOpenDetails,
}: {
  readonly usage: ThreadDetailsUsageInput & { readonly providers: readonly ServerProvider[] };
  readonly onOpenDetails?: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);

  const ctx = usage.contextWindow;
  const maxTokens = ctx?.maxTokens != null && ctx.maxTokens > 0 ? ctx.maxTokens : null;
  const usedPercent =
    maxTokens !== null && ctx?.usedPercentage != null
      ? Math.round(Math.max(0, Math.min(100, ctx.usedPercentage)))
      : null;
  const usedTokens = ctx ? formatContextWindowTokens(ctx.usedTokens, formattingLocale) : null;
  const tokenSummary =
    usedTokens !== null
      ? maxTokens !== null
        ? `${usedTokens}/${formatContextWindowTokens(maxTokens, formattingLocale)}`
        : usedTokens
      : null;
  const threshold = ctx?.autoCompactThreshold ?? null;
  const compactionMessage =
    threshold !== null && threshold > 0
      ? formatContextWindowCompactionMessage(threshold, m, formattingLocale)
      : null;

  const resolvedLimits = resolveThreadDetailsLimits(
    usage.providerInstanceId,
    usage.model,
    usage.providers,
    usage.sources,
    now,
  );
  const httpQuotas = resolveThreadHttpQuotas(usage.providerInstanceId, usage.sources);
  const quotaItems: Array<{
    readonly key: string;
    readonly shortLabel: string;
    readonly fullLabel: string;
    readonly left: number;
  }> = [];

  if (resolvedLimits?.kind === "pool") {
    for (const window of resolvedLimits.windows) {
      quotaItems.push({
        key: window.id,
        shortLabel: compactQuotaWindowLabel(window.label),
        fullLabel: window.label,
        left: limitReading(window, now, false).left,
      });
    }
  } else if (resolvedLimits?.kind === "instance" && limitsNotice(resolvedLimits.limits) === null) {
    for (const window of resolvedLimits.limits.windows) {
      const left = Math.round(remainingPercent(window));
      quotaItems.push({
        key: window.id,
        shortLabel: compactQuotaWindowLabel(window.label),
        fullLabel: window.label,
        left,
      });
    }
  }
  for (const quota of httpQuotas) {
    if (quota.window.usedPercent !== undefined) {
      quotaItems.push({
        key: quota.key,
        shortLabel: compactQuotaWindowLabel(quota.window.label),
        fullLabel: quota.window.label,
        left: Math.round(remainingPercent(quota.window)),
      });
    }
  }

  if (tokenSummary === null && quotaItems.length === 0) return null;

  const visibleQuotas = quotaItems.slice(0, 2);
  const extraQuotaCount = Math.max(0, quotaItems.length - visibleQuotas.length);
  const pillClassName =
    "inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-full border border-border/70 bg-card/80 px-3 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 stock-dark:border-(--silk-glass-border) stock-dark:bg-(--silk-surface-recessed)/90 stock-dark:hover:bg-(--silk-surface-well)";
  const contextBarClass =
    usedPercent !== null && usedPercent >= 90
      ? "bg-error stock-dark:silk-bar-error"
      : usedPercent !== null && usedPercent >= 80
        ? "bg-warning stock-dark:silk-bar-warning"
        : "bg-primary stock-dark:silk-bar-context";
  const contextAriaLabel =
    usedPercent !== null
      ? gt`Context: ${{ used: usedPercent }}% used`
      : gt`${{ usedTokens: usedTokens ?? "0" }} tokens used`;

  return (
    <div
      data-composer-telemetry-strip="true"
      className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 pt-2"
    >
      {tokenSummary !== null ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-composer-context-window="true"
                aria-label={contextAriaLabel}
                onClick={onOpenDetails}
                className={pillClassName}
              />
            }
          >
            <span className="shrink-0">{gt({ context: "context window row label" })`Context`}</span>
            {usedPercent !== null ? (
              <span className="relative h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted-foreground/20 sm:w-16 stock-dark:bg-(--silk-surface-well)">
                <span
                  className={cn("absolute inset-y-0 left-0 rounded-full", contextBarClass)}
                  style={{ width: `max(${usedPercent}%, 6px)` }}
                />
              </span>
            ) : null}
            <span className="font-medium text-foreground tabular-nums">{tokenSummary}</span>
            {usedPercent !== null ? (
              <span className="text-muted-foreground tabular-nums">{`${usedPercent}%`}</span>
            ) : null}
            <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 opacity-70" />
          </TooltipTrigger>
          <TooltipPopup side="top">
            <div className="grid gap-0.5">
              <span className="text-foreground">{contextAriaLabel}</span>
              {maxTokens !== null && ctx ? (
                <span className="text-muted-foreground">
                  {gt`${{ used: ctx.usedTokens.toLocaleString(formattingLocale) }} of ${{ max: maxTokens.toLocaleString(formattingLocale) }} tokens`}
                </span>
              ) : null}
              {compactionMessage ? (
                <span className="text-muted-foreground">{compactionMessage}</span>
              ) : null}
            </div>
          </TooltipPopup>
        </Tooltip>
      ) : (
        <span />
      )}

      {visibleQuotas.length > 0 ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                data-composer-quota-pill="true"
                aria-label={gt`Usage limits`}
                onClick={onOpenDetails}
                className={cn(pillClassName, "ml-auto")}
              />
            }
          >
            {visibleQuotas.map((item, idx) => {
              const tone = limitTone(item.left, false);
              const ringColor =
                tone === "error"
                  ? "text-error-foreground"
                  : tone === "warning"
                    ? "text-warning-foreground"
                    : idx === 0
                      ? "text-success-foreground"
                      : "text-primary stock-dark:text-(--silk-violet)";
              return (
                <span key={item.key} className="inline-flex items-center gap-1.5 tabular-nums">
                  <TelemetryRing percent={item.left} className={ringColor} />
                  <span>{item.shortLabel}</span>
                  <span className="font-semibold text-foreground">{`${item.left}%`}</span>
                </span>
              );
            })}
            {extraQuotaCount > 0 ? (
              <>
                <span
                  aria-hidden="true"
                  className="h-3 w-px bg-border/80 stock-dark:bg-(--silk-glass-border)"
                />
                <span className="text-muted-foreground tabular-nums">{`+${extraQuotaCount}`}</span>
              </>
            ) : null}
          </TooltipTrigger>
          <TooltipPopup side="top">
            <div className="grid gap-0.5">
              {quotaItems.map((item) => (
                <span key={item.key} className="text-foreground tabular-nums">
                  {gt`${{ label: item.fullLabel }}: ${{ left: item.left }}% left`}
                </span>
              ))}
            </div>
          </TooltipPopup>
        </Tooltip>
      ) : null}
    </div>
  );
}

/** The thread's context window. The bar fills as context is used; the tick marks auto-compaction. */
export function ThreadDetailsContext({
  usage,
  spotlight = false,
  onSpotlight,
}: {
  readonly usage: ContextWindowSnapshot | null;
  readonly spotlight?: boolean;
  readonly onSpotlight?: SpotlightTrigger;
}) {
  const maxTokens = usage?.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage?.usedPercentage != null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage?.autoCompactThreshold ?? null;
  const { inputTokens = null, cachedInputTokens = null, outputTokens = null } = usage ?? {};
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const usedTokens = usage ? formatContextWindowTokens(usage.usedTokens, formattingLocale) : null;
  const tokenCount =
    maxTokens !== null
      ? `${usedTokens} / ${formatContextWindowTokens(maxTokens, formattingLocale)}`
      : usedTokens;
  const compactionMessage =
    threshold !== null && threshold > 0
      ? formatContextWindowCompactionMessage(threshold, m, formattingLocale)
      : null;
  if (spotlight) {
    return (
      <section className={SPOTLIGHT_CARD}>
        <h3 className="text-xs font-medium text-muted-foreground stock-dark:text-(--silk-violet)">
          {gt`Context window`}
        </h3>
        {tokenCount ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xl font-semibold tabular-nums">{tokenCount}</p>
            {used !== null ? (
              <Badge variant="silk" size="pill-sm">
                {gt`${{ used }}% used`}
              </Badge>
            ) : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">{gt`No context usage reported.`}</p>
        )}
        {used !== null ? (
          <div
            role="meter"
            aria-label={gt`Context window`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={used}
            className="relative h-1.5 rounded-full bg-muted stock-dark:bg-(--silk-surface-well)"
          >
            <span
              className="absolute inset-y-0 left-0 rounded-full bg-primary stock-dark:bg-(image:--silk-accent)"
              style={{ width: `${used}%` }}
            />
            {tick !== null ? (
              <span
                aria-hidden
                className="absolute -inset-y-0.5 w-px -translate-x-1/2 bg-foreground ring-1 ring-background"
                style={{ left: `${tick}%` }}
              />
            ) : null}
          </div>
        ) : null}
        {compactionMessage ? (
          <p className="text-xs text-muted-foreground">{compactionMessage}</p>
        ) : null}
      </section>
    );
  }
  if (!usage || usedTokens === null || tokenCount === null) return null;
  // NVDA splits browse mode lines at 100 characters, so the spoken details stay shorter than the tooltip.
  const description = [
    maxTokens !== null
      ? gt`${{ used: usedTokens }} of ${{ max: formatContextWindowTokens(maxTokens, formattingLocale) }} tokens`
      : null,
    inputTokens !== null
      ? gt`Input: ${{ tokens: formatContextWindowTokens(inputTokens, formattingLocale) }}`
      : null,
    inputTokens !== null && cachedInputTokens !== null && cachedInputTokens > 0
      ? gt({
          context: "input tokens read from the cache",
        })`Cached: ${{ tokens: formatContextWindowTokens(cachedInputTokens, formattingLocale) }}`
      : null,
    outputTokens !== null
      ? gt`Output: ${{ tokens: formatContextWindowTokens(outputTokens, formattingLocale) }}`
      : null,
    threshold !== null && threshold > 0
      ? gt({
          context: "token count at which the context is compacted automatically",
        })`Compacts at ${{ tokens: formatContextWindowTokens(threshold, formattingLocale) }}`
      : null,
  ].filter((detail) => detail !== null);
  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt`Context window`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="grid grid-cols-[auto_minmax(3rem,1fr)_auto] gap-x-3 text-xs">
        <UsageRow
          label={gt({ context: "context window row label" })`Context`}
          fill={used}
          tone={used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null}
          tick={tick}
          muted
          value={tokenCount}
          onSpotlight={onSpotlight}
          ariaValue={used !== null ? gt`${{ used }}% used` : gt`${{ usedTokens }} tokens used`}
          description={description}
          tooltip={
            <>
              <span className="text-foreground">
                {used !== null
                  ? gt`Context: ${{ used }}% used`
                  : gt`Context: ${{ usedTokens }} tokens used`}
              </span>
              {maxTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt`${{ used: usage.usedTokens.toLocaleString(formattingLocale) }} of ${{ max: maxTokens.toLocaleString(formattingLocale) }} tokens`}
                </span>
              ) : null}
              {inputTokens !== null ? (
                <span className="text-muted-foreground">
                  {cachedInputTokens !== null && cachedInputTokens > 0
                    ? gt`Input: ${{ tokens: inputTokens.toLocaleString(formattingLocale) }}, ${{ cached: cachedInputTokens.toLocaleString(formattingLocale) }} cached`
                    : gt`Input: ${{ tokens: inputTokens.toLocaleString(formattingLocale) }}`}
                </span>
              ) : null}
              {outputTokens !== null ? (
                <span className="text-muted-foreground">
                  {gt`Output: ${{ tokens: outputTokens.toLocaleString(formattingLocale) }}`}
                </span>
              ) : null}
              {threshold !== null && threshold > 0 ? (
                <span className="text-muted-foreground">{compactionMessage}</span>
              ) : null}
            </>
          }
        />
      </div>
    </ThreadDetailsSection>
  );
}

function limitReading(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  now: number,
  showUsed: boolean,
) {
  const pool = "members" in window ? window : null;
  const weeklyMembers =
    pool?.kind === "weekly" && pool.columns.length > 1
      ? pool.columns.filter((column) => column.window !== null)
      : null;
  let left = pool ? pool.remainingPercent : remainingPercent(window);
  if (weeklyMembers) {
    // The Usage page weights some plans by capacity. Here each reporting account counts once.
    const used = weeklyMembers.reduce((sum, member) => sum + member.window.usedPercent, 0);
    left = Math.round(100 - used / weeklyMembers.length);
  }
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const pace = pool ? pool.pace : paceOf(window, now);
  const timeLeft = pool ? pool.paceRemainingPercent : paceRemainingPercent(window, now);
  const next = pool && nextPoolReset(pool, now);
  // A pooled limit can be ahead on average but refill before it runs out.
  const untilReset = pool ? next && paceRemainingPercent(next.member.window, now) : timeLeft;
  const ahead =
    pace === "ahead" && left > 0 && untilReset !== null && left < untilReset && untilReset < 100;
  const tone = limitTone(left, ahead);
  return { window, pool, weeklyMembers, left, displayed, pace, timeLeft, next, ahead, tone };
}

function limitValueColor(tone: UsageTone) {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : "text-foreground";
}

function LimitRow({
  anchor,
  reading,
  member,
  now,
  accountLabel,
  showUsed,
  spotlight = false,
  onSpotlight,
}: {
  readonly anchor: RefObject<HTMLDivElement | null>;
  readonly reading: ReturnType<typeof limitReading>;
  readonly member?: LimitPoolMember;
  readonly now: number;
  readonly accountLabel: string | undefined;
  readonly showUsed: boolean;
  readonly spotlight?: boolean;
  readonly onSpotlight?: SpotlightTrigger | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const { window, pool, left, displayed, pace, timeLeft, next, ahead, tone } = reading;
  const accounts = pool?.members.length ?? 1;
  const from = member ? poolSources({ members: [member] }) : pool && poolSources(pool);
  const name = member?.account.displayName ?? member?.account.email;
  const chip = name?.includes("@") ? name : null;
  const identity = chip ? gt`Account ${{ initials: accountInitials(chip) }}` : name;
  const sourceLabels = from
    ? [...from.hubs, ...(from.signedIn ? [gt`Signed-in accounts`] : [])]
    : [];
  const tick = timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed);
  const resetsAt = "members" in window ? next?.member.window.resetsAt : window.resetsAt;
  const resetAt = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  const reset =
    resetsAt && resetAt > now
      ? {
          duration: formatDuration(resetAt - now, m),
          time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
        }
      : null;
  const resetLabel = reset
    ? accounts > 1 && next
      ? gt`+${{ percent: next.restoresPercent }}% in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
      : gt`Resets in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
    : null;
  const source =
    sourceLabels.length > 0 ? gt`From ${{ sources: sourceLabels.join(", ") }}` : undefined;
  if (spotlight) {
    return (
      <SpotlightQuota
        label={window.label}
        left={left}
        pace={pace}
        timeLeft={timeLeft}
        reset={resetLabel}
        source={accountLabel ?? source}
      />
    );
  }
  const timing = [
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    resetLabel,
    source ?? null,
  ].filter((detail) => detail !== null);
  const account = identity || accountLabel;
  const details = account ? [account, ...timing] : timing;
  const title = showUsed
    ? accounts > 1
      ? gt`${{ label: window.label }}: ${{ used: displayed }}% used across ${{ accounts }} accounts`
      : gt`${{ label: window.label }}: ${{ used: displayed }}% used`
    : accounts > 1
      ? gt`${{ label: window.label }}: ${{ left }}% left across ${{ accounts }} accounts`
      : gt`${{ label: window.label }}: ${{ left }}% left`;
  const ariaValue = showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`;
  const wide = member !== undefined || window.label.length > 9 || window.label.includes("·");
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={onSpotlight}
            // A description is only read on focus, so NVDA browse mode would skip these details.
            aria-label={[
              accounts > 1 ? title : gt`${{ label: window.label }}: ${{ value: ariaValue }}`,
              ...timing,
              ...(account ? [account] : []),
            ].join(". ")}
            className={cn(
              "relative isolate flex cursor-pointer text-start min-h-8 min-w-[min(7rem,100%)] grow items-center justify-between gap-1 rounded-md px-2 py-1 text-foreground/80 outline-none hover:text-foreground hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] dark:data-popup-open:bg-white/[0.08]",
              wide ? "basis-full" : "basis-[45%]",
            )}
          />
        }
      >
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit] bg-foreground/[0.035] dark:bg-foreground/[0.055]"
        >
          <span
            className={cn(
              "absolute inset-y-0 start-0",
              tone === "error"
                ? "bg-error/15"
                : tone === "warning"
                  ? "bg-warning/15"
                  : "bg-foreground/10",
            )}
            style={{ width: `${displayed}%` }}
          />
          {tick !== null ? (
            <span
              className="absolute inset-y-0 w-px border-y-5 border-foreground/50"
              style={{ insetInlineStart: `clamp(3px, ${tick}%, calc(100% - 4px))` }}
            />
          ) : null}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 wrap-anywhere">
          {window.label}
          {chip ? (
            <AccountChip email={chip} />
          ) : name ? (
            <span className="truncate text-muted-foreground">{name}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-0.5 font-medium tabular-nums",
            limitValueColor(tone),
            tone && "light:brightness-85",
          )}
        >
          {ahead ? <TrendingUpIcon className="size-3" aria-hidden /> : null}
          {displayed}%
        </span>
      </TooltipTrigger>
      <TooltipPopup anchor={anchor} side="left" sideOffset={16} describesTrigger={false}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">
          <span className="text-foreground">{title}</span>
          {details.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
          <span>{gt`Open context & quotas`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

function SpotlightQuota({
  label,
  left,
  pace,
  timeLeft,
  reset,
  source,
}: {
  readonly label: string;
  readonly left: number;
  readonly pace: LimitPace | null;
  readonly timeLeft: number | null;
  readonly reset: string | null;
  readonly source: string | undefined;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="min-w-0 wrap-anywhere">{label}</span>
        <span className="flex shrink-0 items-center gap-1.5 font-medium tabular-nums">
          {pace ? <PaceIcon pace={pace} /> : null}
          {gt`${{ left }}% left`}
        </span>
      </div>
      <LedQuotaMeter
        size="md"
        ariaLabel={label}
        remainingPercent={left}
        paceRemainingPercent={timeLeft}
      />
      {reset || source ? (
        <div className="flex flex-wrap justify-between gap-x-2 text-2xs text-muted-foreground">
          {source ? <span className="min-w-0 wrap-anywhere">{source}</span> : null}
          {reset ? <span className="tabular-nums">{reset}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
/** One label, hairline, and value row; the whole row opens the details tooltip. With `onSpotlight` it opens context & quotas. */
export function UsageRow({
  label,
  fill,
  tone,
  tick = null,
  value,
  ariaValue = value,
  description = [],
  tooltip,
  muted = false,
  onSpotlight,
}: {
  readonly label: string;
  /** Bar fill from 0 to 100. Null hides the bar. */
  readonly fill: number | null;
  readonly tone: UsageTone;
  /** A marker on the bar, from 0 to 100. */
  readonly tick?: number | null;
  readonly value: string;
  readonly ariaValue?: string;
  /** Tooltip details a screen reader reads after the value, as part of the row's name. */
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly muted?: boolean;
  readonly onSpotlight?: SpotlightTrigger | undefined;
}) {
  const gt = useGT();
  // A description is only read on focus, so NVDA browse mode would skip these details.
  const rowProps = {
    "aria-label": [gt`${{ label }}: ${{ value: ariaValue }}`, ...description].join(". "),
    className: cn(
      "col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
      onSpotlight
        ? "group cursor-pointer text-start active:bg-black/[0.06] dark:active:bg-white/[0.12] stock-dark:hover:bg-(--silk-soft-edge)"
        : "cursor-default",
    ),
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          onSpotlight ? (
            <button type="button" onClick={onSpotlight} {...rowProps} />
          ) : (
            // Without a role, NVDA browse mode ignores the label and reads the visible text.
            <div role="img" tabIndex={0} {...rowProps} />
          )
        }
      >
        <span className="max-w-28 truncate text-muted-foreground group-hover:text-foreground">
          {label}
        </span>
        {fill !== null ? (
          <span className="relative h-[3px] rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline stock-dark:h-1 stock-dark:bg-(--silk-surface-well)">
            {fill > 0 ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full",
                  "forced-colors:bg-[Highlight]",
                  tone === "error"
                    ? "bg-error stock-dark:silk-bar-error"
                    : tone === "warning"
                      ? "bg-warning stock-dark:silk-bar-warning"
                      : muted
                        ? "bg-muted-foreground stock-dark:silk-bar-context"
                        : "bg-foreground/80 stock-dark:silk-bar-limits",
                )}
                style={{ width: `max(${fill}%, 6px)` }}
              />
            ) : null}
            {tick !== null ? (
              <span
                aria-hidden
                className="absolute -top-[3px] h-[9px] w-px -translate-x-1/2 bg-foreground/75"
                style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            // Text-only rows span the bar column so they never widen the shared value column.
            "text-end font-medium whitespace-nowrap tabular-nums",
            fill === null && "col-span-2",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : fill === null
                  ? "text-muted-foreground"
                  : "text-foreground/80",
          )}
        >
          {value}
        </span>
      </TooltipTrigger>
      {/* Rows sit 8px inside the card; clear its edge instead of overlapping it. */}
      <TooltipPopup side="left" sideOffset={16} describesTrigger={description.length === 0}>
        <div className="flex flex-col gap-0.5">
          {tooltip}
          {onSpotlight ? (
            <span className="text-muted-foreground">{gt`Open context & quotas`}</span>
          ) : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
