import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  BotAcceptanceDelivery,
  BotChat,
  BotCoordinatorReason,
  BotDetail,
  BotThreadReferenceId,
} from "@t3tools/contracts/y3Bots";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  botCoordinatorToolFailureReason,
  turnItemDetailRevision,
} from "@t3tools/client-runtime/work-log/item-detail";
import { isBotCoordinatorToolId, resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, T, useGT, useMessages } from "gt-react";
import { useContext, useState } from "react";
import { Alert, AlertDescription } from "../components/ui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group";
import { useNowAfterDeadlines } from "../hooks/useDeadline";
import { useQuietThreadShell, useQuietThreadVisibleTurnItems } from "../state/entities";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQueryData } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { BotCard, BotPermissionLabel } from "./BotControls";
import { BOT_PROJECT_AUTHORIZATIONS_ANCHOR } from "./BotProjectAuthorizations";
import { botCoordinatorRemedy } from "./botCoordinatorCopy";
import { botProjectIds } from "./botProjectScope";
import { y3Bots } from "./state";

const receiptLabels = {
  pending: msg("Delivery pending"),
  queued: msg("Delivery queued"),
  delivered: msg("Delivered"),
  awaiting_verdict: msg("Awaiting verdict"),
  approved: msg("Approved"),
  changes_requested: msg("Changes requested"),
  failed: msg("Delivery failed"),
  revoked: msg("Revoked before delivery"),
} satisfies Record<BotAcceptanceDelivery["status"], string>;

function rpcReason(cause: Cause.Cause<unknown>): BotCoordinatorReason {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (typeof error === "object" && error !== null && "coordinatorReason" in error) {
    const reason = error.coordinatorReason;
    if (typeof reason === "string" && Object.hasOwn(botCoordinatorRemedy, reason)) {
      return reason as BotCoordinatorReason;
    }
  }
  return "internal";
}

function HomeGuidance({
  reason,
  environmentId,
  botId,
  onDismiss,
}: {
  reason: BotCoordinatorReason;
  environmentId: EnvironmentId;
  botId: BotDetail["bot"]["id"];
  onDismiss?: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  return (
    <Alert>
      <AlertDescription>
        <p>{m(botCoordinatorRemedy[reason])}</p>
        {onDismiss && (
          <Button size="xs" variant="ghost" onClick={onDismiss}>
            {gt`Dismiss`}
          </Button>
        )}
        {reason === "project_not_authorized" && (
          <div className="mt-1">
            <Button
              size="xs"
              variant="outline"
              render={
                <Link
                  to="/bots/$environmentId/$botId"
                  params={{ environmentId, botId }}
                  search={{ tab: "settings" }}
                  hash={BOT_PROJECT_AUTHORIZATIONS_ANCHOR}
                />
              }
            >
              <T>Open project authorizations</T>
            </Button>
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}

export function BotHomeMode({
  environmentId,
  chat,
  readOnly,
  active,
}: {
  environmentId: EnvironmentId;
  chat: BotChat;
  readOnly: boolean;
  active: boolean;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(scopeThreadRef(environmentId, chat.threadId));
  const permitted = useAtomValue(y3Bots.setChatInteractionMode.permissionAtom(environmentId));
  const setMode = useAtomCommand(y3Bots.setChatInteractionMode, {
    reportFailure: false,
    reportDefect: false,
  });
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<BotCoordinatorReason | null>(null);
  const mode = shell?.interactionMode;
  if (!readOnly && (!permitted || !mode) && mode !== "plan" && !failure) return null;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {readOnly ? (
          <Badge variant="outline">
            <BotPermissionLabel mode="read-only" />
          </Badge>
        ) : permitted && mode ? (
          <ToggleGroup
            aria-label={gt`Home interaction mode`}
            value={[mode]}
            disabled={pending || !active}
            onValueChange={async ([value]) => {
              if (
                !active ||
                readOnly ||
                pending ||
                !permitted ||
                value === mode ||
                (value !== "plan" && value !== "default")
              )
                return;
              setPending(true);
              setFailure(null);
              const result = await setMode({
                environmentId,
                input: { botId: chat.botId, chatId: chat.id, interactionMode: value },
              });
              setPending(false);
              if (result._tag === "Failure") setFailure(rpcReason(result.cause));
            }}
          >
            <ToggleGroupItem value="plan">
              <T>Plan mode</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="default">
              <T>Execution mode</T>
            </ToggleGroupItem>
          </ToggleGroup>
        ) : mode === "plan" ? (
          <Badge variant="outline">
            <T>Plan mode</T>
          </Badge>
        ) : null}
        {mode === "plan" && !readOnly && (
          <p className="text-xs text-muted-foreground">
            <T>Job dispatch and acceptance delivery are paused in Plan mode.</T>
          </p>
        )}
      </div>
      {failure && (
        <HomeGuidance reason={failure} environmentId={environmentId} botId={chat.botId} />
      )}
    </>
  );
}

export function BotHomeReferences({
  environmentId,
  detail,
  chat,
  active,
  readOnly,
  projectLabel,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  active: boolean;
  readOnly: boolean;
  projectLabel: (id: BotAcceptanceDelivery["targetProjectId"]) => string;
}) {
  const gt = useGT();
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const target = { environmentId, input: { botId: detail.bot.id } };
  const query = y3Bots.get(target);
  const queryResult = useAtomValue(query);
  const detailReady =
    active &&
    AsyncResult.isSuccess(queryResult) &&
    !queryResult.waiting &&
    queryResult.value.bot.status === "active";
  const canGrant = useAtomValue(y3Bots.grantThreadReferenceDelivery.permissionAtom(environmentId));
  const canRevoke = useAtomValue(y3Bots.revokeThreadReference.permissionAtom(environmentId));
  const canVerdict = useAtomValue(y3Bots.recordAcceptanceVerdict.permissionAtom(environmentId));
  const grant = useAtomCommand(y3Bots.grantThreadReferenceDelivery, {
    reportFailure: false,
    reportDefect: false,
  });
  const revoke = useAtomCommand(y3Bots.revokeThreadReference, {
    reportFailure: false,
    reportDefect: false,
  });
  const verdict = useAtomCommand(y3Bots.recordAcceptanceVerdict, {
    reportFailure: false,
    reportDefect: false,
  });
  const [confirmation, setConfirmation] = useState<{
    referenceId: BotThreadReferenceId;
    kind: "grant" | "revoke";
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [failure, setFailure] = useState<{
    scope: string;
    targetId: string;
    reason: BotCoordinatorReason;
  } | null>(null);
  const items = useQuietThreadVisibleTurnItems(scopeThreadRef(environmentId, chat.threadId));
  const lastRun = items.findLast(
    ({ item, sourceThreadId }) => sourceThreadId === chat.threadId && item.runId !== null,
  )?.item.runId;
  const latestTool = items.findLast(
    ({ item, sourceThreadId }) =>
      sourceThreadId === chat.threadId &&
      item.runId === lastRun &&
      item.type === "dynamic_tool" &&
      isBotCoordinatorToolId(resolveT3McpToolId(item.toolName)) &&
      (item.status === "failed" ||
        (item.status === "completed" && item.outputOmitted === true) ||
        compactDynamicToolOutput(item.output, item.toolName)?.isError === true),
  );
  const toolItem = latestTool?.item.type === "dynamic_tool" ? latestTool.item : undefined;
  const inlineReason = toolItem
    ? compactDynamicToolOutput(toolItem.output, toolItem.toolName)?.botCoordinatorReason
    : undefined;
  const toolRevision = toolItem ? turnItemDetailRevision(toolItem) : "";
  const fullToolItem = useEnvironmentQueryData(
    latestTool && toolItem?.outputOmitted && inlineReason === undefined
      ? orchestrationEnvironment.turnItem({
          environmentId,
          input: {
            threadId: latestTool.sourceThreadId,
            itemId: latestTool.sourceItemId,
            revision: toolRevision,
          },
        })
      : null,
  );
  const toolReason =
    inlineReason ??
    (fullToolItem?.item
      ? botCoordinatorToolFailureReason(fullToolItem.item)
      : toolItem && !toolItem.outputOmitted
        ? botCoordinatorToolFailureReason(toolItem)
        : undefined);
  const failureScope = `${lastRun ?? ""}:${latestTool?.sourceItemId ?? ""}:${toolRevision}:${toolReason ?? ""}`;
  const references = (detail.threadReferences ?? []).filter(
    (ref) => ref.homeChatId === chat.id && ref.targetEnvironmentId === environmentId,
  );
  const deliveries = (detail.acceptanceDeliveries ?? []).filter(
    (delivery) => delivery.homeChatId === chat.id,
  );
  const referencesById = new Map(references.map((ref) => [ref.referenceId, ref]));
  const now = useNowAfterDeadlines(references.map(({ expiresAt }) => Date.parse(expiresAt)));
  const projectIds = botProjectIds(detail);
  const revokedAfterDelivery = <T>Access revoked after delivery</T>;
  const confirming = confirmation ? referencesById.get(confirmation.referenceId) : undefined;
  const confirmationExpired = confirming !== undefined && Date.parse(confirming.expiresAt) <= now;
  const localFailure =
    failure?.scope === failureScope &&
    (!confirmation || confirmation.referenceId === failure.targetId) &&
    (references.some(({ referenceId }) => referenceId === failure.targetId) ||
      deliveries.some(({ deliveryId }) => deliveryId === failure.targetId))
      ? failure
      : null;
  const reason = localFailure?.reason ?? toolReason;
  const mayConfirm =
    !!confirming &&
    confirming.revokedAt === null &&
    !confirmationExpired &&
    detailReady &&
    (confirmation?.kind === "grant"
      ? canGrant &&
        !readOnly &&
        confirming.readGranted &&
        !!confirming.targetTitle &&
        !confirming.deliveryGranted &&
        confirming.deliveryConsumedAt === null &&
        projectIds.includes(confirming.targetProjectId)
      : canRevoke);

  function currentDetail() {
    const result = registry.get(query);
    return active &&
      AsyncResult.isSuccess(result) &&
      !result.waiting &&
      result.value.bot.status === "active"
      ? result.value
      : null;
  }

  async function changeAccess() {
    if (!confirmation || pending) return;
    const { referenceId, kind } = confirmation;
    const latest = currentDetail();
    const ref = latest?.threadReferences?.find(
      (candidate) => candidate.referenceId === referenceId,
    );
    if (!ref || ref.revokedAt !== null) return;
    if (Date.parse(ref.expiresAt) <= Date.now()) {
      setConfirmation(null);
      setFailure({ scope: failureScope, targetId: referenceId, reason: "grant_expired" });
      return;
    }
    if (!mayConfirm) return;
    if (
      kind === "grant" &&
      (!ref.readGranted ||
        !ref.targetTitle ||
        ref.deliveryGranted ||
        ref.deliveryConsumedAt !== null ||
        !latest ||
        !botProjectIds(latest).includes(ref.targetProjectId))
    )
      return;
    setPending(true);
    setFailure(null);
    setConfirmation(null);
    const result = await (kind === "grant" ? grant : revoke)({
      environmentId,
      input: { botId: detail.bot.id, referenceId },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setFailure({ scope: failureScope, targetId: referenceId, reason: rpcReason(result.cause) });
    }
  }

  async function record(delivery: BotAcceptanceDelivery, value: "approved" | "changes_requested") {
    if (
      !canVerdict ||
      pending ||
      currentDetail()?.acceptanceDeliveries?.find(
        ({ deliveryId }) => deliveryId === delivery.deliveryId,
      )?.status !== "awaiting_verdict"
    )
      return;
    setPending(true);
    setFailure(null);
    const result = await verdict({
      environmentId,
      input: { botId: detail.bot.id, deliveryId: delivery.deliveryId, verdict: value },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setFailure({
        scope: failureScope,
        targetId: delivery.deliveryId,
        reason: rpcReason(result.cause),
      });
    }
  }

  return (
    <>
      {reason && (
        <HomeGuidance
          reason={reason}
          environmentId={environmentId}
          botId={detail.bot.id}
          {...(localFailure ? { onDismiss: () => setFailure(null) } : {})}
        />
      )}
      {(references.length > 0 || deliveries.length > 0) && (
        <details
          className="min-w-0 rounded-lg border bg-card"
          open={historyOpen}
          onToggle={(event) => setHistoryOpen(event.currentTarget.open)}
        >
          <summary className="cursor-pointer px-3 py-2 text-sm font-medium">
            <T>Thread references and acceptance</T>
          </summary>
          {historyOpen && (
            <div className="grid max-h-[min(30vh,18rem)] gap-2 overflow-y-auto px-3 pb-3">
              {references.map((ref) => {
                const expired = Date.parse(ref.expiresAt) <= now;
                const readable =
                  !expired &&
                  ref.readGranted &&
                  ref.revokedAt === null &&
                  projectIds.includes(ref.targetProjectId) &&
                  !!ref.targetTitle;
                return (
                  <BotCard
                    key={ref.referenceId}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                      <strong className="wrap-anywhere">
                        {ref.targetTitle ?? gt`Referenced thread`}
                      </strong>
                      <Badge variant="outline">{projectLabel(ref.targetProjectId)}</Badge>
                      <Badge variant="secondary">
                        {ref.revokedAt !== null
                          ? gt`Access revoked`
                          : expired
                            ? gt`Reference expired`
                            : readable
                              ? gt`Read granted`
                              : gt`Reference unavailable`}
                      </Badge>
                      {readable && ref.deliveryGranted && (
                        <Badge variant="outline">
                          {ref.deliveryConsumedAt === null
                            ? gt`Delivery authorized`
                            : gt`Delivery grant used`}
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {readable &&
                        !ref.deliveryGranted &&
                        ref.deliveryConsumedAt === null &&
                        canGrant &&
                        !readOnly && (
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!detailReady || pending}
                            onClick={() => {
                              setFailure(null);
                              setConfirmation({ referenceId: ref.referenceId, kind: "grant" });
                            }}
                          >
                            <T>Authorize acceptance delivery</T>
                          </Button>
                        )}
                      {!expired && ref.revokedAt === null && canRevoke && (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={!detailReady || pending}
                          onClick={() => {
                            setFailure(null);
                            setConfirmation({ referenceId: ref.referenceId, kind: "revoke" });
                          }}
                        >
                          <T>Revoke access</T>
                        </Button>
                      )}
                    </div>
                  </BotCard>
                );
              })}
              {deliveries.map((delivery) => {
                const ref = referencesById.get(delivery.referenceId);
                return (
                  <BotCard key={delivery.deliveryId} className="grid gap-1.5 px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="wrap-anywhere">
                        {ref?.targetTitle ?? delivery.targetThreadId}
                      </strong>
                      <Badge variant="outline">{projectLabel(delivery.targetProjectId)}</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="secondary">
                        {delivery.status === "revoked" && delivery.targetMessageId !== null
                          ? revokedAfterDelivery
                          : m(receiptLabels[delivery.status])}
                      </Badge>
                      {delivery.status !== "revoked" &&
                        delivery.targetMessageId !== null &&
                        ref?.revokedAt != null && (
                          <Badge variant="outline">{revokedAfterDelivery}</Badge>
                        )}
                    </div>
                    <p className="line-clamp-2 wrap-anywhere">{delivery.summary}</p>
                    <div className="flex flex-wrap gap-1">
                      <Button
                        size="xs"
                        variant="ghost"
                        render={
                          <Link
                            to="/$environmentId/$threadId"
                            params={buildThreadRouteParams(
                              scopeThreadRef(environmentId, delivery.targetThreadId),
                            )}
                          />
                        }
                      >
                        <T>Open target thread</T>
                      </Button>
                      {delivery.status === "awaiting_verdict" && canVerdict && (
                        <>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!detailReady || pending}
                            onClick={() => void record(delivery, "approved")}
                          >
                            <T>Approve</T>
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!detailReady || pending}
                            onClick={() => void record(delivery, "changes_requested")}
                          >
                            <T>Request changes</T>
                          </Button>
                        </>
                      )}
                    </div>
                  </BotCard>
                );
              })}
            </div>
          )}
        </details>
      )}
      <AlertDialog
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmation?.kind === "grant" ? (
                <T>Authorize acceptance delivery</T>
              ) : (
                <T>Revoke thread access</T>
              )}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmation?.kind === "grant" ? (
                <T>
                  Allow this Bot to send one acceptance report to this thread. This does not send
                  the report now.
                </T>
              ) : (
                <T>
                  Permanently revoke this reference’s read and delivery access. Any report already
                  sent stays in the target thread.
                </T>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirming && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <strong className="wrap-anywhere">
                {confirming.targetTitle ?? confirming.targetThreadId}
              </strong>
              <Badge variant="outline">{projectLabel(confirming.targetProjectId)}</Badge>
            </div>
          )}
          {confirmationExpired && (
            <p role="status" className="text-sm text-muted-foreground">
              {m(botCoordinatorRemedy.grant_expired)}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button disabled={!mayConfirm || pending} onClick={() => void changeAccess()}>
              {confirmation?.kind === "grant" ? <T>Authorize delivery</T> : <T>Revoke access</T>}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
