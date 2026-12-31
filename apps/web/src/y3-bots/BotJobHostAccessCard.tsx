import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  BotChat,
  BotDetail,
  BotJobHostGrantSummary,
  BotJobSessionSummary,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useDeadlinePassed } from "../hooks/useDeadline";
import { useNowSecond } from "../hooks/useNowSecond";
import { useQuietThreadShell } from "../state/entities";
import { useEnvironment } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAccessScopeBadge } from "./BotAccessScopeBadge";
import { botChatModelSyncing } from "./BotChatDialogs";
import { BotTime, useBotGatewayAvailable, useBotProviders } from "./BotControls";
import { botCapabilityResult, botHostAccessSupport } from "./botCapability";
import { y3Bots } from "./state";
import { useBotSessionPermissions } from "./useBotSessionPermissions";

type Props = {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  job: BotJobSessionSummary;
  workspace: string;
  fresh: boolean;
};

export function BotJobHostAccessCard(props: Props) {
  const { job, environmentId, detail } = props;
  const grant = job.activeHostGrant;
  if (
    !grant ||
    grant.state === "closed" ||
    grant.chatId !== job.chatId ||
    grant.botId !== detail.bot.id
  )
    return null;
  return (
    <JobHostAccessRequest
      key={JSON.stringify([
        environmentId,
        grant.botId,
        grant.chatId,
        grant.requestId,
        grant.scopeEpoch,
        grant.expectedJobGeneration,
        job.controlGeneration,
      ])}
      {...props}
      grant={grant}
    />
  );
}

const quiet = { reportFailure: false, reportDefect: false };

function JobHostAccessRequest({
  environmentId,
  detail,
  chat,
  job,
  workspace,
  fresh,
  grant,
}: Props & { grant: BotJobHostGrantSummary }) {
  const gt = useGT();
  const hostName = useEnvironment(environmentId)?.label;
  const providers = useBotProviders(environmentId);
  const gateway = useBotGatewayAvailable(environmentId);
  const shell = useQuietThreadShell(scopeThreadRef(environmentId, chat.threadId));
  const permission = useBotSessionPermissions(
    environmentId,
    detail.bot,
    chat.permissionCeiling,
    shell,
    job.permissions,
  );
  const model = chat.frozenModelSelection;
  const provider = providers.find(({ instanceId }) => instanceId === model.providerInstanceId);
  const strict =
    provider?.botCapabilities?.strictHostAccess?.status === "supported" &&
    botHostAccessSupport(provider) === "supported";
  const modelReady =
    strict &&
    !botChatModelSyncing(chat, shell?.modelSelection) &&
    botCapabilityResult(
      providers,
      model,
      "full-access",
      detail.bot.enabledMcpServers,
      gateway,
      true,
    ) === "supported";
  const requested = grant.state === "requested" && !grant.teardownUnconfirmed;
  const revoking = grant.state === "revoking" || grant.teardownUnconfirmed;
  const deadline = Date.parse(grant.expiresAt);
  // Translate the host-issued timestamp to the client clock; the shared
  // second tick also picks up a new offset after a reconnect or host wake.
  const now = useNowSecond();
  const clientDeadline = deadline - (toServerClock(environmentId, now) - now);
  const expired = useDeadlinePassed(requested ? clientDeadline : null);
  const canConfirm = useAtomValue(y3Bots.confirmJobHostAccess.permissionAtom(environmentId));
  const canDeny = useAtomValue(y3Bots.denyJobHostAccess.permissionAtom(environmentId));
  const canRevoke = useAtomValue(y3Bots.revokeJobHostAccess.permissionAtom(environmentId));
  const confirm = useAtomCommand(y3Bots.confirmJobHostAccess, quiet);
  const deny = useAtomCommand(y3Bots.denyJobHostAccess, quiet);
  const revoke = useAtomCommand(y3Bots.revokeJobHostAccess, quiet);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const taskPrompt = grant.taskPrompt;
  const blocker = !requested
    ? null
    : expired
      ? gt`This request has expired.`
      : !taskPrompt
        ? gt`The host did not provide the task prompt. Deny this request and ask the Bot to try again.`
        : !fresh || !hostName
          ? gt`Waiting for current task details.`
          : permission.plan
            ? gt`Host access is not available in Plan mode.`
            : permission.execution !== "full-access"
              ? gt`This task needs Full access before it can run on the host.`
              : !modelReady
                ? gt`The saved task model must support Codey strict ACP v4 Host access.`
                : detail.bot.hostEnvironmentId !== environmentId ||
                    detail.bot.status !== "active" ||
                    chat.status !== "active" ||
                    job.controlState !== "open" ||
                    job.drainPending ||
                    job.controlGeneration !== grant.expectedJobGeneration ||
                    job.pendingRequestCount > 0 ||
                    job.activeWorkerCount > 0 ||
                    job.status === "running" ||
                    job.status === "queued" ||
                    job.status === "needs_you" ||
                    job.blockedReason === "workspace_unavailable" ||
                    shell?.source.activeRunId != null ||
                    shell?.source.status === "queued" ||
                    shell?.source.pendingRuntimeRequest != null
                  ? gt`The Job must be open and idle before it can run on the host.`
                  : !canConfirm
                    ? gt`This connection cannot approve Host access.`
                    : null;

  async function run(action: "confirm" | "deny" | "revoke") {
    if (inFlight.current) return;
    if (
      action === "confirm" &&
      (!requested || blocker !== null || toServerClock(environmentId, Date.now()) >= deadline)
    )
      return;
    if (action === "deny" && (!requested || !canDeny)) return;
    if (action === "revoke" && (requested || !canRevoke)) return;
    inFlight.current = true;
    setPending(true);
    setFailed(false);
    const input = { botId: grant.botId, chatId: grant.chatId, requestId: grant.requestId };
    const result = await (action === "confirm"
      ? confirm({
          environmentId,
          input: {
            ...input,
            expectedScopeEpoch: grant.scopeEpoch,
            expectedJobGeneration: grant.expectedJobGeneration,
            expectedUpdatedAt: job.updatedAt,
          },
        })
      : action === "deny"
        ? deny({
            environmentId,
            input: { ...input, expectedJobGeneration: grant.expectedJobGeneration },
          })
        : revoke({ environmentId, input }));
    inFlight.current = false;
    setPending(false);
    if (result._tag === "Failure") setFailed(true);
  }

  if (!requested)
    return (
      <Alert>
        <AlertDescription>
          <div className="flex flex-wrap items-center gap-2">
            <BotAccessScopeBadge
              scope={revoking ? "revoking" : "host"}
              explainRevoking={false}
              singleRun
            />
            <Button
              size="xs"
              variant="outline"
              disabled={!canRevoke || pending}
              onClick={() => void run("revoke")}
            >
              {revoking ? <T>Retry revoke</T> : <T>Revoke</T>}
            </Button>
          </div>
          {revoking && (
            <p className="wrap-anywhere" role="status">
              <T>
                The host has not confirmed that the session stopped. This Job cannot send messages
                yet.
              </T>
            </p>
          )}
          {failed && (
            <p role="alert">
              <T>Could not update Host access. Check the request and try again.</T>
            </p>
          )}
        </AlertDescription>
      </Alert>
    );

  return (
    <Alert>
      <AlertTitle>
        <T>Task Host access request</T>
      </AlertTitle>
      <AlertDescription>
        <dl className="grid min-w-0 gap-x-4 gap-y-1 text-sm wrap-anywhere sm:grid-cols-[auto_minmax(0,1fr)]">
          <dt className="font-medium">
            <T>Task</T>
          </dt>
          <dd>{job.title}</dd>
          <dt className="font-medium">
            <T>Bot</T>
          </dt>
          <dd>{detail.bot.name}</dd>
          <dt className="font-medium">
            <T>Host</T>
          </dt>
          <dd>{hostName ?? gt`Bot host`}</dd>
          <dt className="font-medium">
            <T>Workspace</T>
          </dt>
          <dd>{workspace}</dd>
          <dt className="font-medium">
            <T>Requested reason</T>
          </dt>
          <dd className="whitespace-pre-wrap">{grant.reason}</dd>
          {taskPrompt && (
            <>
              <dt className="font-medium">
                <T>Task prompt</T>
              </dt>
              <dd className="max-h-40 overflow-auto whitespace-pre-wrap">{taskPrompt}</dd>
            </>
          )}
          <dt className="font-medium">
            <T>Expires</T>
          </dt>
          <dd>
            <BotTime value={grant.expiresAt} />
          </dd>
        </dl>
        <p className="wrap-anywhere">
          <T>
            The confirmed run can access files and run commands on this host outside the workspace.
          </T>
        </p>
        {blocker && (
          <p className="wrap-anywhere" role="status">
            {blocker}
          </p>
        )}
        {failed && (
          <p role="alert">
            <T>Could not update Host access. Check the request and try again.</T>
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <div className="grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)]">
            <Button
              size="sm"
              disabled={blocker !== null || pending}
              onClick={() => void run("confirm")}
            >
              <span className="whitespace-normal leading-tight">
                <T>Confirm &amp; Run with Host Access</T>
              </span>
            </Button>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={!canDeny || pending}
            onClick={() => void run("deny")}
          >
            <T>Deny</T>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
