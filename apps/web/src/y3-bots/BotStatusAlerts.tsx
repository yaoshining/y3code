import {
  CircleAlertIcon,
  CircleCheckIcon,
  CirclePauseIcon,
  CircleXIcon,
  CloudOffIcon,
  ListTodoIcon,
  LogInIcon,
  PlayIcon,
  ShieldIcon,
  TimerIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { T, Var, msg, useGT, useMessages } from "gt-react";
import type {
  BotJobTaskStatus,
  BotRunState,
  BotRunStatus,
  BotWaitingReason,
  BotWorkerStatus,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { botCapabilityMessage, type BotCapabilityFailure } from "./botCapability";

type Status = BotRunState | BotRunStatus | BotWorkerStatus | BotJobTaskStatus | "network_error";
const statusStyles = {
  idle: { label: msg("Ready"), variant: "secondary" },
  archived: { label: msg("Archived"), variant: "secondary" },
  running: { label: msg("Running"), variant: "info", icon: PlayIcon },
  waiting: { label: msg("Waiting"), variant: "secondary", icon: TimerIcon },
  queued: { label: msg("Queued"), variant: "secondary", icon: ListTodoIcon },
  blocked: { label: msg("Blocked"), variant: "warning", icon: CircleAlertIcon },
  cancelled: {
    label: msg({ context: "Job status" })`Cancelled`,
    variant: "secondary",
    icon: CircleXIcon,
  },
  needs_you: {
    label: msg({ context: "Bot pending attention" })`Needs you`,
    variant: "warning",
    icon: ShieldIcon,
  },
  auth_pending: { label: msg("Sign-in required"), variant: "warning", icon: LogInIcon },
  network_error: { label: msg("Provider network error"), variant: "error", icon: CloudOffIcon },
  paused: { label: msg("Paused"), variant: "secondary", icon: CirclePauseIcon },
  offline: { label: msg("Host offline"), variant: "secondary", icon: CloudOffIcon },
  error: { label: msg("Failed"), variant: "error", icon: CircleXIcon },
  failed: { label: msg("Failed"), variant: "error", icon: CircleXIcon },
  completed: { label: msg("Completed"), variant: "success", icon: CircleCheckIcon },
  stopped: { label: msg("Stopped"), variant: "secondary", icon: CirclePauseIcon },
  skipped: { label: msg("Skipped"), variant: "secondary", icon: CloudOffIcon },
} as const;

export function BotStatusBadge({ status, job = false }: { status: Status; job?: boolean }) {
  const m = useMessages();
  const item = statusStyles[status];
  const label =
    job && status === "idle"
      ? msg({ context: "Job status" })`Idle`
      : job && status === "blocked"
        ? msg({ context: "Job status" })`Blocked`
        : item.label;
  const Icon = "icon" in item ? item.icon : null;
  return (
    <Badge size="sm" variant={item.variant}>
      {Icon && <Icon aria-hidden />}
      {m(label)}
    </Badge>
  );
}

const waitingLabels = {
  queued: msg("Waiting in the queue"),
  bot_busy: msg("Waiting for the Bot’s current run"),
  chat_busy: msg("Waiting for this chat’s current turn"),
  approval: msg("Waiting for your approval"),
  question: msg("Waiting for your answer"),
  owner_action: msg("Waiting for you to act"),
  worker_limit: msg("Waiting for a Worker slot"),
  worker_running: msg("Waiting for a Worker to report back"),
  host_offline: msg("The host is offline"),
  model_unavailable: msg("The saved model is unavailable"),
  bot_paused: msg("The Bot is paused"),
  bot_archived: msg("The Bot is archived"),
  chat_archived: msg("The destination chat is archived"),
  automation_paused: msg("The schedule is paused"),
  authorization_revoked: msg("Authorization changed"),
  budget_exhausted: msg("The run reached its limits"),
  queue_full: msg("The queue is full"),
} satisfies Record<BotWaitingReason, string>;

export function BotWaitingLabel({ reason }: { reason: BotWaitingReason | null }) {
  const m = useMessages();
  return reason ? m(waitingLabels[reason]) : null;
}

type Feedback =
  | {
      kind: "capability";
      reason: BotCapabilityFailure;
      onConnection: () => void;
      onProviders: () => void;
      onGateway: () => void;
      onChoose?: () => void;
      onChooseModel?: () => void;
      driver?: ServerProvider["driver"] | undefined;
    }
  | {
      kind: "queue";
      onView: () => void;
      onRetry: () => void;
      retryDisabled?: boolean;
      onDismiss: () => void;
    }
  | { kind: "missed"; onView: () => void }
  | {
      kind: "reported";
      title: string;
      chat: string;
      summary: string | null;
      onWorktree?: () => void;
      onOpen: () => void;
    }
  | { kind: "paused"; onHistory: () => void; onResume: () => void; resumeDisabled: boolean }
  | {
      kind: "failed";
      message: string | null;
      onOpen: () => void;
      onRetry?: () => void;
      retryDisabled?: boolean;
    };

export function BotCapabilityAlert({
  reason,
  onChoose,
  onChooseModel,
  environmentId,
  provider,
}: {
  reason: BotCapabilityFailure;
  onChoose?: () => void;
  onChooseModel?: () => void;
  environmentId: EnvironmentId;
  provider?: ServerProvider | undefined;
}) {
  const navigate = useNavigate();
  return (
    <BotStatusAlert
      kind="capability"
      reason={reason}
      {...(onChoose ? { onChoose } : {})}
      {...(onChooseModel ? { onChooseModel } : {})}
      onConnection={() => void navigate({ to: "/settings/connections" })}
      driver={provider?.driver}
      onProviders={() =>
        void navigate({
          to: "/settings/providers",
          search: {
            environmentId,
            ...(provider === undefined ? {} : { instanceId: provider.instanceId }),
          },
        })
      }
      onGateway={() =>
        void navigate({
          to: "/settings/labs",
          search: { machine: environmentId },
          hash: "mcp-gateway-beta",
        })
      }
    />
  );
}

export function BotStatusAlert(props: Feedback) {
  const gt = useGT();
  const [dismissed, setDismissed] = useState(false);
  const resolve = useMessages();
  const dismissible = props.kind !== "capability" && props.kind !== "paused";
  if (dismissible && dismissed) return null;
  const dismiss = dismissible && (
    <Button
      size="icon-sm"
      variant="ghost"
      aria-label={gt`Dismiss notification`}
      onClick={props.kind === "queue" ? props.onDismiss : () => setDismissed(true)}
    >
      <XIcon />
    </Button>
  );
  switch (props.kind) {
    case "capability": {
      const gateway = props.reason === "bot_mcp_gateway_unavailable";
      const signedOut = props.reason === "provider_unauthenticated";
      const networkError = props.reason === "provider_network_error";
      const connection = props.reason === "provider_unavailable" || networkError;
      const loginCommand = "claude auth login";
      return (
        <Alert variant="warning" size="compact" controlAlignment="first-line">
          <CircleAlertIcon />
          <AlertTitle>
            {signedOut ? (
              <BotStatusBadge status="auth_pending" />
            ) : networkError ? (
              resolve(statusStyles.network_error.label)
            ) : (
              <T>Bot runtime unavailable</T>
            )}
          </AlertTitle>
          <AlertDescription>
            {botCapabilityMessage(resolve, props.reason, props.driver)}
            {signedOut && props.driver === "claudeAgent" && (
              <span>
                <T>
                  On the Bot host, run{" "}
                  <code>
                    <Var>{loginCommand}</Var>
                  </code>
                  .
                </T>
              </span>
            )}
          </AlertDescription>
          <AlertAction className="max-w-full flex-wrap">
            {gateway ? (
              <Button size="sm" variant="outline" onClick={props.onGateway}>
                <T>Open gateway settings</T>
              </Button>
            ) : connection ? (
              <Button size="sm" variant="ghost" onClick={props.onConnection}>
                <T>Check connection</T>
              </Button>
            ) : (
              <Button size="sm" variant="ghost" onClick={props.onProviders}>
                {signedOut ? <T>Open provider sign-in settings</T> : <T>Provider settings</T>}
              </Button>
            )}
            {(props.onChooseModel || props.onChoose) && !gateway && (
              <Button size="sm" variant="outline" onClick={props.onChooseModel ?? props.onChoose}>
                {props.onChooseModel || props.reason === "model_unavailable" ? (
                  <T>Choose model</T>
                ) : (
                  <T>Migrate runtime</T>
                )}
              </Button>
            )}
          </AlertAction>
        </Alert>
      );
    }
    case "queue":
      return (
        <Alert variant="warning" size="compact" controlAlignment="first-line">
          <ListTodoIcon />
          <AlertTitle>
            <T>Not added to the queue</T>
          </AlertTitle>
          <AlertDescription>
            <T>The queue is full. Your input is kept so you can retry.</T>
          </AlertDescription>
          <AlertAction>
            <Button size="sm" variant="ghost" onClick={props.onView}>
              <T>View queue</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={props.retryDisabled}
              onClick={props.onRetry}
            >
              <T>Retry</T>
            </Button>
            {dismiss}
          </AlertAction>
        </Alert>
      );
    case "missed":
      return (
        <Alert size="compact" controlAlignment="first-line">
          <CloudOffIcon />
          <AlertTitle>
            <T>Skipped while host was offline</T>
          </AlertTitle>
          <AlertDescription>
            <T>Reconnecting does not replay the missed run.</T>
          </AlertDescription>
          <AlertAction>
            <Button size="sm" variant="ghost" onClick={props.onView}>
              <T>View schedule</T>
            </Button>
            <Button variant="outline" size="sm" disabled>
              <CloudOffIcon />
              <T>Host offline at trigger</T>
            </Button>
            {dismiss}
          </AlertAction>
        </Alert>
      );
    case "reported":
      return (
        <Alert variant="success" size="compact" controlAlignment="first-line">
          <CircleCheckIcon />
          <AlertTitle>
            <T>
              <Var>{props.title}</Var> reported back
            </T>
          </AlertTitle>
          <AlertDescription>
            <T>
              Result sent to <Var>{props.chat}</Var>.
            </T>
            {props.summary && <span>{props.summary}</span>}
          </AlertDescription>
          <AlertAction>
            {props.onWorktree && (
              <Button size="sm" variant="ghost" onClick={props.onWorktree}>
                <T>View worktree</T>
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={props.onOpen}>
              <T>Open session</T>
            </Button>
            {dismiss}
          </AlertAction>
        </Alert>
      );
    case "paused":
      return (
        <Alert size="compact" controlAlignment="first-line">
          <CirclePauseIcon />
          <AlertTitle>
            <T>Bot paused</T>
          </AlertTitle>
          <AlertDescription>
            <T>Resume the Bot to accept new work. Missed runs are not replayed.</T>
          </AlertDescription>
          <AlertAction>
            <Button size="sm" variant="ghost" onClick={props.onHistory}>
              <T>View history</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={props.resumeDisabled}
              onClick={props.onResume}
            >
              <T>Resume Bot</T>
            </Button>
          </AlertAction>
        </Alert>
      );
    case "failed":
      return (
        <Alert variant="error" size="compact" controlAlignment="first-line">
          <CircleXIcon />
          <AlertTitle>
            <T>Run failed</T>
          </AlertTitle>
          <AlertDescription>
            {props.message ?? <T>Open the session to inspect what happened.</T>}
          </AlertDescription>
          <AlertAction>
            <Button size="sm" variant="ghost" onClick={props.onOpen}>
              <T>Open session</T>
            </Button>
            {props.onRetry && (
              <Button
                size="sm"
                variant="outline"
                onClick={props.onRetry}
                disabled={props.retryDisabled}
              >
                <T>Run once</T>
              </Button>
            )}
            {dismiss}
          </AlertAction>
        </Alert>
      );
  }
}
