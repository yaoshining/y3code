import { useAtomValue } from "@effect/atom-react";
import { ServerIcon, ShieldCheckIcon } from "lucide-react";
import { T, msg, useGT, useMessages } from "gt-react";
import { useId, useState, type FormEventHandler, type ReactNode } from "react";
import { RuntimeMode, isRuntimeModeAbove } from "@t3tools/contracts/providerPolicy";
import type { BotModelSelection, BotPermissionCeiling } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { BotAccessScopeBadge } from "./BotAccessScopeBadge";
import { BOT_PROPOSAL_TOOL_NAMES } from "@t3tools/y3-bots/permissions";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useEnvironmentProviders } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { serverEnvironment } from "../state/server";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import { useClientSettings } from "../hooks/useSettings";
import { formatFullTimestamp, resolveHour12 } from "../timestampFormat";
import { cn } from "../lib/utils";
import { getProviderOptionDescriptors } from "@t3tools/shared/model";
import { useNonBotProjects } from "./state";
import {
  botCapabilityResult,
  botPermissionModeSupported,
  hasCodeyWorkspacePermissions,
  isBotProviderAuthBlocked,
  type BotCapabilityResult,
} from "./botCapability";
import { BotMcpServerStatus, type BotMcpCompatibility } from "./BotMcpCompatibility";
import { BotCapabilityAlert } from "./BotStatusAlerts";
import { botModelLabel, botProviderLabel, botRuntimeLabel } from "./botModelDisplay";

export function BotField({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <label className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span>{label}</span>
      {children}
      {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
    </label>
  );
}

type Choice<Value extends string> = { value: Value; label: string; disabled?: boolean };
export function BotSelect<Value extends string>({
  label,
  value,
  choices,
  onChange,
  disabled = false,
  open,
  onOpenChange,
}: {
  label: string;
  value: Value | null;
  choices: ReadonlyArray<Choice<Value>>;
  onChange: (value: Value) => void;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5 text-sm font-medium">
      <span id={id}>{label}</span>
      <Select
        value={value}
        items={choices}
        {...(open === undefined ? {} : { open })}
        {...(onOpenChange === undefined ? {} : { onOpenChange })}
        disabled={disabled}
        onValueChange={(next) => {
          if (next !== null && next !== value) onChange(next);
        }}
      >
        <SelectTrigger aria-labelledby={id}>
          <SelectValue placeholder={gt`Select an option`} />
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {choices.map((choice) => (
            <SelectItem
              key={choice.value}
              value={choice.value}
              label={choice.label}
              disabled={choice.disabled}
            >
              <span className="block max-w-[min(26rem,calc(var(--available-width)-1rem))] wrap-anywhere">
                {choice.label}
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

const permissionLabels = {
  "read-only": msg("Read-only"),
  "approval-required": msg("Approval required"),
  "auto-accept-edits": msg("Auto-accept edits"),
  auto: msg("Auto"),
  "full-access": msg("Full access"),
} satisfies Record<BotPermissionCeiling, string>;

export function BotPermissionLabel({ mode }: { mode: BotPermissionCeiling }) {
  const m = useMessages();
  return m(permissionLabels[mode]);
}

export function BotPermissionDimensions({
  ceiling,
  execution,
  plan,
  scope,
  job = false,
}: {
  ceiling: BotPermissionCeiling;
  execution: BotPermissionCeiling;
  plan: boolean;
  scope: React.ComponentProps<typeof BotAccessScopeBadge>["scope"];
  job?: boolean;
}) {
  return (
    <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-1.5">
        <dt>
          <T>Bot ceiling</T>
        </dt>
        <dd>
          <Badge size="sm" variant="outline">
            <BotPermissionLabel mode={ceiling} />
          </Badge>
        </dd>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <dt>{plan ? <T>Session permission (Plan)</T> : <T>Session permission</T>}</dt>
        <dd>
          <Badge size="sm" variant="outline">
            <BotPermissionLabel mode={plan ? "read-only" : execution} />
          </Badge>
        </dd>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <dt>
          <T>Access scope</T>
        </dt>
        <dd>
          <BotAccessScopeBadge
            scope={scope === "plan_workspace_readonly" ? "workspace" : scope}
            explainRevoking={false}
            singleRun={job}
          />
        </dd>
      </div>
    </dl>
  );
}

const workspacePermissionHints = {
  "read-only": msg("Read workspace files without changing them."),
  "approval-required": msg("Ask for approval before making changes in the Bot workspace."),
  "auto-accept-edits": msg(
    "Accept workspace file edits automatically; other actions can still require approval.",
  ),
  auto: msg("Apply the provider’s automatic approval policy within the Bot workspace."),
  "full-access": msg(
    "Full access auto-approves workspace actions. It does not grant Host Full Access.",
  ),
} satisfies Record<BotPermissionCeiling, string>;

export function BotWorkspacePermissionHint({
  mode,
  provider,
}: {
  mode: BotPermissionCeiling;
  provider: ServerProvider | undefined;
}) {
  const m = useMessages();
  if (mode !== "full-access" && !hasCodeyWorkspacePermissions(provider)) return null;
  return <p className="text-xs text-muted-foreground">{m(workspacePermissionHints[mode])}</p>;
}

export function BotPermissionSelect({
  value,
  onChange,
  ceiling,
  provider,
  disabled = false,
  includeReadOnly = true,
}: {
  value: BotPermissionCeiling;
  onChange: (value: BotPermissionCeiling) => void;
  ceiling?: BotPermissionCeiling;
  provider?: ServerProvider | undefined;
  disabled?: boolean;
  includeReadOnly?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const choices = (["read-only", ...RuntimeMode.literals] as const).filter((mode) =>
    mode === "read-only"
      ? includeReadOnly
      : ceiling !== "read-only" && !isRuntimeModeAbove(mode, ceiling),
  );
  return (
    <div className="grid gap-1">
      <BotSelect
        label={gt`Permission ceiling`}
        value={value}
        disabled={disabled}
        choices={choices.map((mode) => ({
          value: mode,
          label: m(permissionLabels[mode]),
          disabled: !botPermissionModeSupported(provider, mode),
        }))}
        onChange={onChange}
      />
      <BotWorkspacePermissionHint mode={value} provider={provider} />
    </div>
  );
}

export function BotProjectSelect({
  environmentId,
  value,
  onChange,
  authorizedProjectIds,
  allowDefault = false,
}: {
  environmentId: EnvironmentId;
  value: ProjectId | null;
  onChange: (value: ProjectId | null) => void;
  authorizedProjectIds: readonly ProjectId[];
  allowDefault?: boolean;
}) {
  const gt = useGT();
  const projects = useNonBotProjects().filter(
    (project) =>
      project.environmentId === environmentId &&
      !project.archivedAt &&
      !project.isScratch &&
      authorizedProjectIds.includes(project.id),
  );
  const choices: Choice<string>[] = projects.map((project) => ({
    value: project.id as string,
    label: project.title,
  }));
  const unavailable = value !== null && !choices.some((choice) => choice.value === value);
  if (unavailable) {
    const name = value;
    choices.push({
      value,
      disabled: true,
      label: authorizedProjectIds.includes(value)
        ? gt`${{ name }} (unavailable)`
        : gt`${{ name }} (authorization revoked)`,
    });
  }
  return (
    <BotSelect
      label={gt`Workspace project`}
      value={value ?? (allowDefault ? "" : null)}
      choices={allowDefault ? [{ value: "", label: gt`Bot workspace` }, ...choices] : choices}
      onChange={(next) => onChange(projects.find((project) => project.id === next)?.id ?? null)}
    />
  );
}

const providerAuthFailure = (provider: ServerProvider) => {
  const reason = botCapabilityResult(
    [provider],
    { providerInstanceId: provider.instanceId, model: "" },
    "read-only",
    [],
    true,
  );
  return isBotProviderAuthBlocked(reason) ? reason : undefined;
};
const providerSelectable = (provider: ServerProvider) =>
  provider.enabled &&
  provider.installed &&
  (provider.status !== "error" || providerAuthFailure(provider) !== undefined);
export function useBotProviders(environmentId: EnvironmentId) {
  return useEnvironmentProviders().get(environmentId) ?? [];
}

export function BotHomeModelSyncNotice() {
  return (
    <p role="status" className="text-sm text-muted-foreground">
      <T>
        Model or option changes have not been applied yet. Home Chat is still using the previous
        configuration.
      </T>
    </p>
  );
}

export function BotModelDisplay({
  environmentId,
  selection,
}: {
  environmentId: EnvironmentId;
  selection: Pick<BotModelSelection, "providerInstanceId" | "model">;
}) {
  const providers = useBotProviders(environmentId);
  const label = botRuntimeLabel(providers, selection);
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="wrap-anywhere" />}>{label}</TooltipTrigger>
      <TooltipPopup>{label}</TooltipPopup>
    </Tooltip>
  );
}

export function useBotGatewayAvailable(environmentId: EnvironmentId) {
  return (
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId))?.mcpGatewayEnabled === true
  );
}

export function BotRuntimeFields({
  environmentId,
  providers,
  selection,
  onChange,
  capability,
  disabled = false,
}: {
  environmentId: EnvironmentId;
  providers: ReadonlyArray<ServerProvider>;
  selection: BotModelSelection | null;
  capability: BotCapabilityResult;
  disabled?: boolean;
  onChange: (selection: BotModelSelection | null) => void;
}) {
  const gt = useGT();
  const [pickedProvider, setPickedProvider] = useState(selection?.providerInstanceId ?? null);
  const providerId = selection?.providerInstanceId ?? pickedProvider;
  const provider = providers.find(({ instanceId }) => instanceId === providerId);
  const failure = selection
    ? capability === "supported"
      ? undefined
      : capability
    : provider && providerAuthFailure(provider);
  const model = provider?.models.find(({ slug }) => slug === selection?.model);
  const providerChoices = providers.map((item) => ({
    value: item.instanceId,
    label: botProviderLabel(providers, item),
    disabled: !providerSelectable(item),
  }));
  const names = new Set<string>();
  const duplicateNames = new Set<string>();
  for (const instance of providers) {
    for (const { name } of instance.models) {
      if (names.has(name)) duplicateNames.add(name);
      names.add(name);
    }
  }
  const modelChoices =
    provider?.models.map((item) => ({
      value: item.slug,
      label: botModelLabel(item.slug, item, { exact: duplicateNames.has(item.name) }),
      disabled: !providerSelectable(provider),
    })) ?? [];
  const descriptors = model?.capabilities
    ? getProviderOptionDescriptors({ caps: model.capabilities })
    : [];
  function setOption(id: string, value: string | boolean | null) {
    if (selection === null) return;
    const rest = (selection.options ?? []).filter((option) => option.id !== id);
    onChange({ ...selection, options: value === null ? rest : [...rest, { id, value }] });
  }
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <BotSelect
          label={gt`Provider`}
          value={providerId}
          disabled={disabled}
          choices={
            providerId !== null && !provider
              ? [...providerChoices, { value: providerId, label: providerId, disabled: true }]
              : providerChoices
          }
          onChange={(id) => {
            setPickedProvider(id);
            onChange(null);
          }}
        />
        <BotSelect
          label={gt`Model`}
          value={selection?.model ?? null}
          choices={
            selection && !model
              ? [
                  ...modelChoices,
                  {
                    value: selection.model,
                    label: botModelLabel(selection.model),
                    disabled: true,
                  },
                ]
              : modelChoices
          }
          disabled={disabled || !provider || !providerSelectable(provider)}
          onChange={(slug) => {
            if (provider && provider.models.some((candidate) => candidate.slug === slug))
              onChange({ providerInstanceId: provider.instanceId, model: slug });
          }}
        />
      </div>
      {failure && (
        <BotCapabilityAlert reason={failure} environmentId={environmentId} provider={provider} />
      )}
      {selection &&
        model &&
        descriptors
          .filter(({ role }) => role !== "mode")
          .map((option) => {
            const value = selection.options?.find(({ id }) => id === option.id)?.value;
            return option.type === "select" ? (
              <BotSelect
                key={option.id}
                label={option.label}
                value={typeof value === "string" ? value : ""}
                disabled={disabled}
                choices={[
                  { value: "", label: gt`Provider default` },
                  ...option.options.map(({ id, label }) => ({ value: id, label })),
                ]}
                onChange={(next) => setOption(option.id, next || null)}
              />
            ) : (
              <BotSelect
                key={option.id}
                label={option.label}
                value={value === undefined ? "" : String(value)}
                disabled={disabled}
                choices={[
                  { value: "", label: gt`Provider default` },
                  { value: "true", label: gt`On` },
                  { value: "false", label: gt`Off` },
                ]}
                onChange={(next) => setOption(option.id, next === "" ? null : next === "true")}
              />
            );
          })}
    </div>
  );
}

export function BotSkillChoices({
  options,
  skills,
  disabled,
  onSkills,
}: {
  options: Iterable<string>;
  skills: readonly string[];
  disabled: boolean;
  onSkills: (values: readonly string[]) => void;
}) {
  const names = [...new Set([...skills, ...options])];
  return (
    <fieldset className="min-w-0 rounded-lg border p-2">
      <legend className="px-1 text-xs font-medium">
        <T>Enabled skills</T>
      </legend>
      <div className="grid max-h-28 gap-2 overflow-auto px-1 py-0.5">
        {names.map((name) => (
          <label key={name} className="flex min-w-0 items-start gap-2 text-xs">
            <Checkbox
              checked={skills.includes(name)}
              disabled={disabled}
              onCheckedChange={(enabled) =>
                onSkills(enabled ? [...skills, name] : skills.filter((item) => item !== name))
              }
            />
            <span className="wrap-anywhere">{name}</span>
          </label>
        ))}
        {names.length === 0 && (
          <p className="text-xs text-muted-foreground">
            <T>No skills discovered</T>
          </p>
        )}
      </div>
    </fieldset>
  );
}

export function BotAllowlistFields({
  environmentId,
  providers,
  skills,
  mcpServers,
  compatibility,
  disabled = false,
  onSkills,
  onMcpServers,
}: {
  environmentId: EnvironmentId;
  providers: ReadonlyArray<ServerProvider>;
  skills: readonly string[];
  mcpServers: readonly string[];
  compatibility?: BotMcpCompatibility;
  disabled?: boolean;
  onSkills: (values: readonly string[]) => void;
  onMcpServers: (values: readonly string[]) => void;
}) {
  const config = useAtomValue(
    serverEnvironment.configValueAtom(compatibility ? null : environmentId),
  );
  const discovered = useEnvironmentQuery(
    compatibility ? null : serverEnvironment.agentMcpServers({ environmentId, input: {} }),
  );
  const mcpStatusId = useId();
  const skillOptions = new Set([
    ...skills,
    ...providers.flatMap((provider) =>
      provider.skills.filter((skill) => skill.enabled).map((skill) => skill.name),
    ),
  ]);
  const avatarTool = `t3-code/${BOT_PROPOSAL_TOOL_NAMES[0]}`;
  const createTool = `t3-code/${BOT_PROPOSAL_TOOL_NAMES[1]}`;
  const servers = new Set([
    ...mcpServers,
    ...(compatibility?.servers.keys() ?? []),
    ...Object.keys(config?.settings.mcpServers ?? {}),
    ...(discovered.data?.servers.filter((server) => !server.unsupported).map(({ name }) => name) ??
      []),
  ]);
  const change = (values: readonly string[], value: string, enabled: boolean) =>
    enabled ? [...values, value] : values.filter((item) => item !== value);
  const isMcpDisabled = (name: string) =>
    disabled ||
    (compatibility !== undefined &&
      !mcpServers.includes(name) &&
      (compatibility.state !== "ready" || compatibility.servers.get(name)?.status !== "supported"));
  const externalServers = [...servers].filter(
    (value) => value !== avatarTool && value !== createTool,
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <BotSkillChoices
        options={skillOptions}
        skills={skills}
        disabled={disabled}
        onSkills={onSkills}
      />
      <fieldset className="min-w-0 rounded-lg border p-2">
        <legend className="px-1 text-xs font-medium">
          <T>Enabled MCP servers</T>
        </legend>
        <div className="grid max-h-28 gap-2 overflow-auto px-1 py-0.5">
          {externalServers.map((value, index) => (
            <label key={value} className="flex min-w-0 items-start gap-2 text-xs">
              <Checkbox
                aria-label={value}
                aria-describedby={compatibility ? `${mcpStatusId}-${index}` : undefined}
                checked={mcpServers.includes(value)}
                disabled={isMcpDisabled(value)}
                onCheckedChange={(enabled) => onMcpServers(change(mcpServers, value, enabled))}
              />
              <span className="wrap-anywhere">
                <span>{value}</span>
                {compatibility && (
                  <BotMcpServerStatus
                    id={`${mcpStatusId}-${index}`}
                    server={compatibility.servers.get(value)}
                  />
                )}
              </span>
            </label>
          ))}
          {externalServers.length === 0 && (!compatibility || compatibility.state === "ready") && (
            <p className="text-xs text-muted-foreground">
              <T>No MCP servers discovered</T>
            </p>
          )}
        </div>
      </fieldset>
      <fieldset className="min-w-0 rounded-lg border p-2 sm:col-span-2">
        <legend className="px-1 text-xs font-medium">
          <T>Built-in Bot proposal tools</T>
        </legend>
        <div className="grid gap-2 px-1 py-0.5">
          <label className="flex items-start gap-2 text-xs">
            <Checkbox
              checked={mcpServers.includes(avatarTool)}
              disabled={isMcpDisabled(avatarTool)}
              onCheckedChange={(enabled) => onMcpServers(change(mcpServers, avatarTool, enabled))}
            />
            <span>
              <T>Generate avatar candidates in chat</T>
              <span className="block text-muted-foreground">
                <T>The Bot can suggest new avatars. You decide whether to apply one.</T>
              </span>
              {compatibility && (
                <BotMcpServerStatus server={compatibility.servers.get(avatarTool)} />
              )}
            </span>
          </label>
          <label className="flex items-start gap-2 text-xs">
            <Checkbox
              checked={mcpServers.includes(createTool)}
              disabled={isMcpDisabled(createTool)}
              onCheckedChange={(enabled) => onMcpServers(change(mcpServers, createTool, enabled))}
            />
            <span>
              <T>Propose new Bots in chat</T>
              <span className="block text-muted-foreground">
                <T>The Bot can draft a new Bot for you to review. Only you can confirm creation.</T>
              </span>
              {compatibility && (
                <BotMcpServerStatus server={compatibility.servers.get(createTool)} />
              )}
            </span>
          </label>
        </div>
      </fieldset>
    </div>
  );
}

export function BotDialog({
  title,
  description,
  children,
  footer,
  status,
  onClose,
  onSubmit,
  width = "standard",
}: {
  title: ReactNode;
  description: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  status?: ReactNode;
  onClose: () => void;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  width?: "standard" | "history" | "job" | "schedule" | "avatar" | "roles";
}) {
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup
        variant="silk"
        className={cn(
          "max-h-[calc(100dvh-2rem)] max-sm:max-h-[calc(100dvh-3rem)]",
          width === "standard" && "max-w-[37.75rem]",
          width === "history" && "max-w-[36.875rem]",
          width === "job" && "max-w-[35.125rem]",
          width === "schedule" && "max-w-[37.375rem]",
          width === "avatar" && "max-w-lg",
          width === "roles" && "max-w-3xl",
        )}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {onSubmit ? (
          <form
            onSubmit={(event) => {
              event.stopPropagation();
              onSubmit(event);
            }}
            className="flex min-h-0 flex-col overflow-hidden"
          >
            <div className="grid min-h-0 gap-4 overflow-auto px-6 py-1 pb-5">{children}</div>
            {status}
            <DialogFooter className="shrink-0">
              <DialogClose render={<Button variant="outline" type="button" />}>
                <T>Cancel</T>
              </DialogClose>
              {footer}
            </DialogFooter>
          </form>
        ) : (
          <>
            <div className="grid min-h-0 gap-3 overflow-auto px-6 pb-5">{children}</div>
            {footer && <DialogFooter className="shrink-0">{footer}</DialogFooter>}
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function BotIdentityFields({
  name,
  role,
  avatar,
  onName,
  onRole,
}: {
  name: string;
  role: string;
  avatar: ReactNode;
  onName: (value: string) => void;
  onRole: (value: string) => void;
}) {
  const gt = useGT();
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
        <BotField label={gt`Name`}>
          <Input
            value={name}
            onChange={(event) => onName(event.target.value)}
            maxLength={100}
            required
          />
        </BotField>
        {avatar}
      </div>
      <BotField label={gt`Role`}>
        <Input value={role} maxLength={200} onChange={(event) => onRole(event.target.value)} />
      </BotField>
    </div>
  );
}

export function BotTime({
  value,
  relative = false,
  timezone,
}: {
  value: string | null;
  relative?: boolean;
  timezone?: string;
}) {
  const format = useClientSettings((settings) => settings.timestampFormat);
  const state = useRelativeTimeState(relative ? value : null);
  if (value === null) return null;
  const absolute = timezone
    ? new Intl.DateTimeFormat(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: timezone,
        hour12: resolveHour12(format),
      }).format(new Date(value))
    : formatFullTimestamp(value, format);
  return (
    <time dateTime={value} aria-label={absolute}>
      {relative && state.status === "relative" ? state.label : absolute}
    </time>
  );
}

export function BotCard({
  children,
  className,
  id,
  tabIndex,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  tabIndex?: number;
}) {
  return (
    <div
      id={id}
      tabIndex={tabIndex}
      className={cn(
        "rounded-xl border border-border bg-card/65 text-card-foreground stock-dark:silk-workbench-canvas",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function BotFacts({
  rows,
}: {
  rows: ReadonlyArray<{ id: string; label: ReactNode; value: ReactNode; icon?: ReactNode }>;
}) {
  return (
    <dl className="grid gap-2 text-xs">
      {rows.map(({ id, label, value, icon }) => (
        <div key={id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-start gap-2">
          <dt className="flex items-center gap-1.5 text-muted-foreground">
            {icon}
            {label}
          </dt>
          <dd className="m-0 text-end break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export const HostIcon = ServerIcon;
export const PermissionIcon = ShieldCheckIcon;
