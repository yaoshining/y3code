import { useAtomValue } from "@effect/atom-react";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import type { BotDetail, BotRecord } from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { narrowerBotCeiling } from "@t3tools/y3-bots/permissions";
import { useQuietThreadShellSelector } from "../state/entities";
import { msg, useGT, useMessages } from "gt-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Button } from "../components/ui/button";
import { useStableCallback } from "../hooks/useStableCallback";
import { useConnectedEnvironmentIds, useEnvironment } from "../state/environments";
import { useManagedPolicy } from "../state/managedPolicy";
import { useAtomCommand } from "../state/use-atom-command";
import {
  botCapabilityFailureReason,
  botCapabilityMessage,
  botHostAccessSupport,
  effectiveBotAccessScope,
} from "./botCapability";
import { BotAccessScopeBadge } from "./BotAccessScopeBadge";
import { BotCard, useBotProviders } from "./BotControls";
import { y3Bots } from "./state";

const accessScopeAnchor = "bot-access-scope";
type AccessChangeFailure =
  | "host_access_teardown_unconfirmed"
  | "host_access_unsupported"
  | "full_access_required"
  | "confirmation_required"
  | "unverified";

const supportHints = {
  not_probed: msg(
    "Host Full Access has not been verified. Refresh the Home provider to check for Codey strict ACP v4.",
  ),
  probe_failed: msg(
    "The Home provider check failed. Refresh the provider to verify Codey strict ACP v4 support.",
  ),
};

function useBotHomeAccessSupport(environmentId: EnvironmentId, detail: BotDetail) {
  const providers = useBotProviders(environmentId);
  // A default model change can be pending while Home still uses its saved provider.
  const home = detail.chats.find(({ id, kind }) => id === detail.bot.homeChatId && kind === "home");
  const provider = providers.find(
    ({ instanceId }) => instanceId === home?.frozenModelSelection.providerInstanceId,
  );
  return { home, support: botHostAccessSupport(provider) };
}

export function BotHomeAccessScopeLink({
  environmentId,
  botId,
  scope,
}: {
  environmentId: EnvironmentId;
  botId: BotDetail["bot"]["id"];
  scope: ReturnType<typeof effectiveBotAccessScope>;
}) {
  const gt = useGT();
  const resolve = useMessages();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="xs"
        variant="ghost"
        render={
          <Link
            to="/bots/$environmentId/$botId"
            params={{ environmentId, botId }}
            search={{ tab: "settings" }}
            hash={accessScopeAnchor}
          />
        }
      >{gt`Manage access scope`}</Button>
      {scope === "unsupported" && (
        <p className="text-xs text-muted-foreground">
          {botCapabilityMessage(resolve, "host_access_unsupported")}
        </p>
      )}
    </div>
  );
}

export function BotAccessScopeSettings({
  environmentId,
  detail,
  fresh,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  fresh: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const router = useRouter();
  const location = useLocation();
  const { bot } = detail;
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const host = useEnvironment(environmentId)?.label ?? environmentId;
  const { home, support } = useBotHomeAccessSupport(environmentId, detail);
  const managed = useManagedPolicy(environmentId);
  const ceiling = narrowerBotCeiling(
    narrowerBotCeiling(bot.permissionCeiling, home?.permissionCeiling ?? "read-only"),
    managed?.limits?.maxRuntimeMode ?? "full-access",
  );
  const runtimeMode = useQuietThreadShellSelector(
    home ? scopeThreadRef(environmentId, home.threadId) : null,
    (shell) => shell?.runtimeMode,
  );
  const confirmationTarget = JSON.stringify([
    environmentId,
    bot.hostEnvironmentId,
    bot.id,
    home?.id,
    bot.accessScopeEpoch,
    ceiling,
    runtimeMode,
    support,
  ]);
  const canGrant = useAtomValue(y3Bots.grantHostAccess.permissionAtom(environmentId));
  const canRevoke = useAtomValue(y3Bots.revokeHostAccess.permissionAtom(environmentId));
  const grant = useAtomCommand(y3Bots.grantHostAccess, {
    reportFailure: false,
    reportDefect: false,
  });
  const revoke = useAtomCommand(y3Bots.revokeHostAccess, {
    reportFailure: false,
    reportDefect: false,
  });
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ revision: string; reason: AccessChangeFailure } | null>(
    null,
  );
  const scope = effectiveBotAccessScope(bot, fresh && connected, support);
  const isRevoking = scope === "revoking";
  const isConfigured = bot.accessScope === "host";
  const fullAccess = ceiling === "full-access" && runtimeMode === "full-access";
  const ready = fresh && connected && bot.hostEnvironmentId === environmentId && !pending;
  const grantReady =
    ready &&
    canGrant &&
    !isConfigured &&
    !isRevoking &&
    fullAccess &&
    bot.status === "active" &&
    home?.status === "active" &&
    support === "supported";
  const revokeReady = ready && canRevoke && (isConfigured || isRevoking);
  const isCurrentOrigin = useStableCallback(
    (
      origin: typeof location,
      id: BotRecord["id"],
      hostId: EnvironmentId,
      operation: "grant" | "revoke",
    ) =>
      router.latestLocation === origin &&
      location === origin &&
      bot.id === id &&
      environmentId === hostId &&
      (operation === "grant" ? canGrant : canRevoke),
  );
  async function changeScope(operation: "grant" | "revoke") {
    if (router.latestLocation !== location || !(operation === "grant" ? grantReady : revokeReady))
      return;
    setFailure(null);
    setPending(true);
    const input = { botId: bot.id, expectedUpdatedAt: bot.updatedAt };
    const result =
      operation === "grant"
        ? await grant({ environmentId, input: { ...input, confirmed: true } })
        : await revoke({ environmentId, input });
    setPending(false);
    if (result._tag !== "Failure" || !isCurrentOrigin(location, bot.id, environmentId, operation))
      return;
    const reason = botCapabilityFailureReason(result.cause);
    setFailure({
      revision: bot.updatedAt,
      reason:
        reason === "host_access_teardown_unconfirmed" ||
        (operation === "grant" &&
          (reason === "host_access_unsupported" ||
            reason === "full_access_required" ||
            reason === "confirmation_required"))
          ? reason
          : "unverified",
    });
  }

  return (
    <BotCard className="grid gap-3 p-4">
      <h3 id={accessScopeAnchor} className="font-semibold">{gt`Access Scope`}</h3>
      <p className="text-sm text-muted-foreground">{gt`Workspace is the default. Only Home Chat can be granted Host Full Access.`}</p>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div className="grid gap-1">
          <dt className="text-muted-foreground">{gt`Configured scope`}</dt>
          <dd>{isConfigured ? gt`Host Full Access` : m(msg("Workspace"))}</dd>
        </div>
        <div className="grid gap-1">
          <dt className="text-muted-foreground">{gt`Effective scope`}</dt>
          <dd>
            <BotAccessScopeBadge scope={scope} explainRevoking={!bot.hostAccessError} />
          </dd>
        </div>
      </dl>
      {support === "unsupported" ? (
        <p className="text-sm text-muted-foreground">
          {botCapabilityMessage(m, "host_access_unsupported")}
        </p>
      ) : support !== "supported" ? (
        <p className="text-sm text-muted-foreground">{m(supportHints[support])}</p>
      ) : !fullAccess && !isConfigured && !isRevoking ? (
        <p className="text-sm text-muted-foreground">
          {botCapabilityMessage(m, "full_access_required")}
        </p>
      ) : null}
      {isRevoking ? (
        bot.hostAccessError && (
          <p role="alert" className="text-sm break-words text-warning-foreground">
            {botCapabilityMessage(m, "host_access_teardown_unconfirmed")}
          </p>
        )
      ) : failure?.revision === bot.updatedAt ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {failure.reason === "unverified"
            ? gt`Could not confirm the access scope change. Check the latest status before retrying.`
            : botCapabilityMessage(m, failure.reason)}
        </p>
      ) : fresh && connected && !isConfigured && bot.accessScopeRevokedAt ? (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >{gt`Host Full Access revoked.`}</p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {isConfigured || isRevoking ? (
          <Button
            type="button"
            variant="destructive-outline"
            disabled={!revokeReady}
            onClick={() => void changeScope("revoke")}
          >
            {gt`Revoke Host Access`}
          </Button>
        ) : (
          <GrantHostAccessDialog
            key={confirmationTarget}
            botName={bot.name}
            host={host}
            ready={grantReady}
            onConfirm={() => void changeScope("grant")}
          />
        )}
      </div>
    </BotCard>
  );
}

function GrantHostAccessDialog({
  botName,
  host,
  ready,
  onConfirm,
}: {
  botName: string;
  host: string;
  ready: boolean;
  onConfirm: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <Button
        type="button"
        variant="outline"
        disabled={!ready}
        onClick={() => {
          if (ready) setOpen(true);
        }}
      >{gt`Grant Host Access`}</Button>
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>{gt`Grant Host Full Access to ${{ bot: botName }} on ${{ host }}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {gt`Home Chat can run commands as the host’s normal OS user, access its files and network, and use local device connections such as ADB, HDC, or SSH. The MCP gateway allowlist and Skill pins still apply. Job Chats, assigned threads, Workers, and automations do not inherit this access. Plan mode stays read-only. The current Home session will stop and restart cleanly with the new scope.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogClose
            render={<Button variant="outline" type="button" />}
          >{gt`Cancel`}</AlertDialogClose>
          <Button
            type="button"
            variant="destructive"
            disabled={!ready}
            onClick={() => {
              if (!ready) return;
              setOpen(false);
              onConfirm();
            }}
          >
            {gt`Confirm Host Access`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
