import {
  botCapabilityFailureReason,
  botCapabilityResult,
  savedBotProviderReason,
} from "./botCapability";
import { useAtomValue } from "@effect/atom-react";
import { botChatProjectId, botProjectIds } from "./botProjectScope";
import { BotChatScope, useBotProjectScope } from "./BotChatScope";
import { BotAccessScopeBadge } from "./BotAccessScopeBadge";
import { BotChatRegenerateTitleButton } from "./BotChatRegenerateTitleButton";
import {
  BotClientRequestId,
  isRuntimeModeAbove,
  Y3BotsError,
  type BotChat,
  type BotDetail,
  type BotModelSelection,
  type BotPermissionCeiling,
  type BotProviderCapabilityReason,
  type EnvironmentId,
  type ProjectId,
  type ModelSelection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { narrowerBotCeiling } from "@t3tools/y3-bots/permissions";
import { useManagedPolicy } from "../state/managedPolicy";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { msg, T, Var, useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useQuietThreadShellSelector } from "../state/entities";
import { botRuntimeLabel } from "./botModelDisplay";
import {
  ArchiveIcon,
  EllipsisIcon,
  HomeIcon,
  LockIcon,
  MessageSquareIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "../components/ui/badge";
import { BotCapabilityAlert } from "./BotStatusAlerts";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Textarea } from "../components/ui/textarea";
import { useAtomCommand } from "../state/use-atom-command";
import { randomUUID } from "../lib/utils";
import {
  BotDialog,
  BotField,
  BotPermissionSelect,
  BotProjectSelect,
  BotRuntimeFields,
  BotModelDisplay,
  BotTime,
  useBotGatewayAvailable,
  useBotProviders,
} from "./BotControls";
import { y3Bots } from "./state";

export const toThreadSelection = (selection: BotModelSelection) => ({
  instanceId: selection.providerInstanceId,
  model: selection.model,
  ...(selection.options === undefined ? {} : { options: selection.options }),
});

export const switchBotModelLabel = msg("Switch model");
export const syncBotDefaultModelLabel = msg("Sync to Bot default model");

const isBotError = Schema.is(Y3BotsError);
export function botModelUpdateFailure(cause: Cause.Cause<unknown>) {
  const error = Option.getOrUndefined(Cause.findErrorOption(cause));
  if (isBotError(error)) {
    if (error.blockingReasonCode === "runtime_request_pending" && error.detail === undefined)
      return msg("Respond to the pending approval before changing the model.");
    if (error.blockingReasonCode !== undefined || error.code === "invalid_transition")
      return msg("This chat is busy. Wait until it is idle before changing the model.");
    if (error.code === "conflict")
      return msg("The chat changed elsewhere. Reopen the model menu and try again.");
    if (error.reason !== undefined || error.code === "invalid_input")
      return msg("The selected model is incompatible with this chat.");
  }
  return msg("Could not update the chat model. Try again.");
}

export function botChatModelSyncing(chat: BotChat, shellModel: ModelSelection | null | undefined) {
  return (
    shellModel != null &&
    !modelSelectionsEqual(shellModel, toThreadSelection(chat.frozenModelSelection))
  );
}

export function canSyncBotDefaultModel(detail: BotDetail, chat: BotChat) {
  return !modelSelectionsEqual(
    toThreadSelection(chat.frozenModelSelection),
    toThreadSelection(detail.bot.defaultModelSelection),
  );
}

function modelUpdateVersion(chat: BotChat) {
  return { expectedAuthorityEpoch: chat.authorityEpoch ?? 0, expectedUpdatedAt: chat.updatedAt };
}

export function syncBotDefaultModel(environmentId: EnvironmentId, chat: BotChat) {
  return runAtomCommand(
    appAtomRegistry,
    y3Bots.migrateChatRuntime,
    {
      environmentId,
      input: {
        botId: chat.botId,
        chatId: chat.id,
        useBotDefault: true,
        ...modelUpdateVersion(chat),
      },
    },
    { reportFailure: false },
  );
}

export function useBotChatModelControls({
  ref,
  detail,
  chat,
  fresh,
}: {
  ref: ScopedThreadRef;
  detail: BotDetail | undefined;
  chat: BotChat | undefined;
  fresh: boolean;
}) {
  const shellModel = useQuietThreadShellSelector(ref, (shell) => shell?.modelSelection);
  const permitted = useAtomValue(y3Bots.migrateChatRuntime.permissionAtom(ref.environmentId));
  const [action, setAction] = useState<{
    chat: BotChat;
    status: "editing" | "pending" | "failed";
    failure?: string;
  } | null>(null);
  if (action && action.chat.id !== chat?.id) setAction(null);
  const current = action?.chat.id === chat?.id ? action : null;
  const pending = current?.status === "pending";
  const syncing = !chat || botChatModelSyncing(chat, shellModel);
  const enabled =
    fresh &&
    permitted &&
    !syncing &&
    !pending &&
    detail?.bot.status === "active" &&
    chat?.status === "active";
  return {
    shellModel,
    syncing,
    enabled,
    pending,
    failure: current?.failure,
    editing: current?.status === "editing" ? current.chat : null,
    showSync: !!detail && !!chat && canSyncBotDefaultModel(detail, chat),
    switchModel: () => {
      if (enabled && chat) setAction({ chat, status: "editing" });
    },
    closeEditor: () => setAction((latest) => (latest === current ? null : latest)),
    syncModel: async () => {
      if (!enabled || !chat) return;
      const started = { chat, status: "pending" } as const;
      setAction(started);
      const result = await syncBotDefaultModel(ref.environmentId, chat);
      setAction((current) =>
        current !== started
          ? current
          : result._tag === "Failure"
            ? { chat, status: "failed", failure: botModelUpdateFailure(result.cause) }
            : null,
      );
    },
  };
}

type ChatModelControls = ReturnType<typeof useBotChatModelControls>;

function BotChatModelMenuItems({ controls }: { controls: ChatModelControls }) {
  const m = useMessages();
  return (
    <>
      <MenuItem disabled={!controls.enabled} onClick={controls.switchModel}>
        {m(switchBotModelLabel)}
      </MenuItem>
      {controls.showSync && (
        <MenuItem disabled={!controls.enabled} onClick={() => void controls.syncModel()}>
          {m(syncBotDefaultModelLabel)}
        </MenuItem>
      )}
    </>
  );
}

export function BotChatModelBadge({
  environmentId,
  chat,
  controls,
}: {
  environmentId: EnvironmentId;
  chat: BotChat | undefined;
  controls: ChatModelControls;
}) {
  const providers = useBotProviders(environmentId);
  const selection = controls.shellModel
    ? { providerInstanceId: controls.shellModel.instanceId, model: controls.shellModel.model }
    : chat?.frozenModelSelection;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="xs"
            variant="ghost"
            disabled={!controls.enabled}
            aria-busy={controls.syncing || controls.pending}
          />
        }
      >
        <LockIcon aria-hidden />
        {selection && <span className="truncate">{botRuntimeLabel(providers, selection)}</span>}
        {controls.syncing && (
          <span className="text-muted-foreground">
            <T>Syncing chat model…</T>
          </span>
        )}
      </MenuTrigger>
      <MenuPopup align="start">
        <BotChatModelMenuItems controls={controls} />
      </MenuPopup>
    </Menu>
  );
}

export function BotChatModelFeedback({
  environmentId,
  detail,
  controls,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail | undefined;
  controls: ChatModelControls;
}) {
  const m = useMessages();
  return (
    <>
      {controls.failure && (
        <p role="alert" className="text-xs text-destructive">
          {m(controls.failure)}
        </p>
      )}
      {controls.editing && detail && (
        <MigrateChatDialog
          key={controls.editing.id}
          environmentId={environmentId}
          detail={detail}
          chat={controls.editing}
          modelOnly
          onClose={controls.closeEditor}
        />
      )}
    </>
  );
}

export type JobChatDialogTarget = { kind: "rename" | "delete"; chat: BotChat };

export function JobChatActions({
  environmentId,
  chat,
  botActive,
  onDialog,
  onArchived,
  modelControls,
}: {
  environmentId: EnvironmentId;
  chat: BotChat;
  botActive: boolean;
  modelControls?: ChatModelControls;
  onDialog: (target: JobChatDialogTarget) => void;
  onArchived: (chat: BotChat) => void;
}) {
  const gt = useGT();
  const [pending, setPending] = useState(false);
  const [failedAction, setFailedAction] = useState<"archive" | "restore" | null>(null);
  const canArchive = useAtomValue(y3Bots.archiveChat.permissionAtom(environmentId));
  const canRestore = useAtomValue(y3Bots.restoreChat.permissionAtom(environmentId));
  const canRename = useAtomValue(y3Bots.renameChat.permissionAtom(environmentId));
  const canPreview = useAtomValue(y3Bots.previewDeleteChatPermissionAtom(environmentId));
  const canDelete = useAtomValue(y3Bots.deleteChat.permissionAtom(environmentId));
  const archive = useAtomCommand(y3Bots.archiveChat, { reportFailure: false });
  const restore = useAtomCommand(y3Bots.restoreChat, { reportFailure: false });
  if (chat.kind !== "job") return null;
  const archived = chat.status === "archived";
  async function changeStatus() {
    setPending(true);
    setFailedAction(null);
    const result = await (archived ? restore : archive)({
      environmentId,
      input: { botId: chat.botId, chatId: chat.id },
    });
    setPending(false);
    if (result._tag === "Failure") setFailedAction(archived ? "restore" : "archive");
    else if (!archived) onArchived(chat);
  }
  return (
    <>
      {failedAction && (
        <p role="alert" className="text-xs text-destructive">
          {failedAction === "archive" ? (
            <T>Could not archive Job Chat. Try again.</T>
          ) : (
            <T>Could not restore Job Chat. Try again.</T>
          )}
        </p>
      )}
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              disabled={pending}
              aria-busy={pending}
              aria-label={pending ? gt`Updating Job Chat…` : gt`Job Chat actions`}
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          {modelControls && !archived && <BotChatModelMenuItems controls={modelControls} />}
          <MenuItem disabled={!canRename} onClick={() => onDialog({ kind: "rename", chat })}>
            <PencilIcon /> <T>Rename Job Chat</T>
          </MenuItem>
          <MenuItem
            disabled={archived ? !canRestore || !botActive : !canArchive}
            onClick={() => void changeStatus()}
          >
            {archived ? (
              <>
                <RotateCcwIcon /> <T>Restore</T>
              </>
            ) : (
              <>
                <ArchiveIcon /> <T>Archive Job Chat</T>
              </>
            )}
          </MenuItem>
          <MenuItem
            variant="destructive"
            disabled={!canPreview || !canDelete}
            onClick={() => onDialog({ kind: "delete", chat })}
          >
            <Trash2Icon /> <T>Permanently delete Job Chat</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );
}

export function RenameJobChatDialog({
  environmentId,
  chat,
  onClose,
}: {
  environmentId: EnvironmentId;
  chat: BotChat;
  onClose: () => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState(chat.title);
  const [requestId, setRequestId] = useState<BotClientRequestId | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const permitted = useAtomValue(y3Bots.renameChat.permissionAtom(environmentId));
  const rename = useAtomCommand(y3Bots.renameChat, { reportFailure: false });
  const value = title.trim();
  const valid =
    chat.kind === "job" &&
    permitted &&
    !pending &&
    value.length > 0 &&
    value.length <= 200 &&
    value !== chat.title;
  return (
    <BotDialog
      title={<T>Rename Job Chat</T>}
      description={<T>Change the title without changing the conversation or its workspace.</T>}
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <Button type="submit" disabled={!valid}>
          {pending ? <T>Saving…</T> : <T>Save</T>}
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid) return;
        const clientRequestId = requestId ?? BotClientRequestId.make(randomUUID());
        setRequestId(clientRequestId);
        setPending(true);
        setFailed(false);
        const result = await rename({
          environmentId,
          input: { botId: chat.botId, chatId: chat.id, title: value, clientRequestId },
        });
        setPending(false);
        if (result._tag === "Success") onClose();
        else setFailed(true);
      }}
    >
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          <T>Could not rename Job Chat. Try again.</T>
        </p>
      )}
      <BotField label={gt`Chat title`}>
        <Input
          value={title}
          maxLength={200}
          disabled={pending}
          onChange={(event) => {
            setTitle(event.target.value);
            setRequestId(null);
          }}
        />
      </BotField>
    </BotDialog>
  );
}

export function ChatHistoryDialog({
  environmentId,
  detail,
  selected,
  onOpen,
  onArchived,
  onJobDialog,
  onCreate,
  onClose,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  selected: BotChat;
  onOpen: (chat: BotChat) => void;
  onArchived: (chat: BotChat) => void;
  onJobDialog: (target: JobChatDialogTarget) => void;
  onCreate: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const permitted = useAtomValue(y3Bots.createChat.permissionAtom(environmentId));
  const chats = detail.chats.filter(
    (chat) =>
      chat.kind !== "assigned" &&
      `${chat.title} ${chat.latestMessagePreview ?? ""}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );
  return (
    <BotDialog
      title={<T>Chat history</T>}
      description={<T>Return to a running conversation or restore an archived job chat.</T>}
      onClose={onClose}
      width="history"
      footer={
        <Button
          size="sm"
          disabled={!permitted || detail.bot.status !== "active"}
          onClick={onCreate}
        >
          <PlusIcon />
          <T>New Job Chat</T>
        </Button>
      }
    >
      <Input
        aria-label={gt`Search Bot chats`}
        placeholder={gt`Search chats…`}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {chats.length === 0 && (
        <p className="text-sm text-muted-foreground">
          <T>No matching chats</T>
        </p>
      )}
      {(["active", "archived"] as const).map((status) => {
        const group = chats.filter((chat) => chat.status === status);
        if (group.length === 0) return null;
        return (
          <section key={status} className="grid gap-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">
              {status === "active" ? <T>Active chats</T> : <T>Archived chats</T>}
            </h3>
            {group.map((chat) => (
              <div
                key={chat.id}
                className="flex items-center gap-2 rounded-lg border bg-card/55 p-2.5"
              >
                {chat.kind === "home" ? (
                  <HomeIcon className="size-4 shrink-0 text-primary" />
                ) : (
                  <MessageSquareIcon className="size-4 shrink-0 text-muted-foreground" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium">{chat.title}</span>
                    <span className="text-xs text-muted-foreground">
                      <BotChatScope environmentId={environmentId} detail={detail} chat={chat} />
                    </span>
                    {chat.id === selected.id && (
                      <Badge size="sm" variant="secondary">
                        <T>Current</T>
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {chat.latestMessagePreview ?? <BotTime value={chat.updatedAt} relative />}
                  </p>
                  <code className="block text-xs text-muted-foreground">
                    <BotModelDisplay
                      environmentId={environmentId}
                      selection={chat.frozenModelSelection}
                    />
                  </code>
                </div>
                {status === "active" && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => onOpen(chat)}>
                      <T>Open chat</T>
                    </Button>
                    {chat.kind === "job" && (
                      <BotChatRegenerateTitleButton
                        environmentId={environmentId}
                        chat={chat}
                        detail={detail}
                        compact
                      />
                    )}
                  </>
                )}
                <JobChatActions
                  environmentId={environmentId}
                  chat={chat}
                  botActive={detail.bot.status === "active"}
                  onDialog={onJobDialog}
                  onArchived={onArchived}
                />
              </div>
            ))}
          </section>
        );
      })}
    </BotDialog>
  );
}

export function NewJobChatDialog({
  environmentId,
  detail,
  onCreated,
  onClose,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  onCreated: (chat: BotChat) => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const { bot } = detail;
  const [title, setTitle] = useState("");
  const [projectId, setProject] = useState<ProjectId | null>(null);
  const scope = useBotProjectScope(environmentId, detail);
  const [model, setModel] = useState<BotModelSelection | null>(bot.defaultModelSelection);
  const [ceiling, setCeiling] = useState(bot.permissionCeiling);
  const [pending, setPending] = useState(false);
  const providers = useBotProviders(environmentId);
  const canCreate = useAtomValue(y3Bots.createChat.permissionAtom(environmentId));
  const create = useAtomCommand(y3Bots.createChat);
  const effectiveCeiling = bot.permissionCeiling === "read-only" ? "read-only" : ceiling;
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const capability =
    savedBotProviderReason(model, bot.defaultModelSelection, detail.capabilityReason) ??
    botCapabilityResult(
      providers,
      model,
      effectiveCeiling,
      bot.enabledMcpServers,
      gatewayAvailable,
    );
  const trimmedTitle = title.trim();
  const canSubmit =
    !pending &&
    bot.status === "active" &&
    canCreate &&
    scope.allows(projectId ?? undefined) &&
    capability === "supported" &&
    trimmedTitle.length <= 200;
  return (
    <BotDialog
      title={<T>New Job Chat</T>}
      description={
        <T>
          Keep a job separate from Home Chat. Its runtime stays fixed until you explicitly migrate
          it.
        </T>
      }
      width="job"
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <Button type="submit" variant="silk" disabled={!canSubmit}>
          <T>Create job chat</T>
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!canSubmit || model === null) return;
        const usesDefaultModel = modelSelectionsEqual(
          toThreadSelection(model),
          toThreadSelection(bot.defaultModelSelection),
        );
        setPending(true);
        const result = await create({
          environmentId,
          input: {
            botId: bot.id,
            ...(trimmedTitle ? { title: trimmedTitle } : {}),
            ...(projectId === null ? {} : { projectId }),
            ...(usesDefaultModel ? {} : { modelSelection: model }),
            ...(effectiveCeiling === bot.permissionCeiling
              ? {}
              : { permissionCeiling: effectiveCeiling }),
          },
        });
        setPending(false);
        if (result._tag === "Success") onCreated(result.value);
      }}
    >
      <BotAccessScopeBadge scope="workspace" />
      <BotField label={gt`Chat title (optional)`}>
        <Input
          value={title}
          placeholder={gt`Generated from the first message`}
          maxLength={200}
          disabled={pending}
          onChange={(event) => setTitle(event.target.value)}
        />
      </BotField>
      <BotProjectSelect
        environmentId={environmentId}
        value={projectId}
        onChange={setProject}
        authorizedProjectIds={botProjectIds(detail)}
        allowDefault
      />
      <BotRuntimeFields
        environmentId={environmentId}
        providers={providers}
        selection={model}
        capability={capability}
        onChange={setModel}
      />
      <BotPermissionSelect
        value={effectiveCeiling}
        provider={providers.find(({ instanceId }) => instanceId === model?.providerInstanceId)}
        onChange={setCeiling}
        ceiling={bot.permissionCeiling}
      />
    </BotDialog>
  );
}

export function MigrateChatDialog({
  environmentId,
  detail,
  chat,
  modelOnly = false,
  onClose,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  modelOnly?: boolean;
  onClose: () => void;
}) {
  const m = useMessages();
  const isHome = chat.kind === "home";
  const [jobModel, setModel] = useState<BotModelSelection | null>(chat.frozenModelSelection);
  const model = isHome ? chat.frozenModelSelection : jobModel;
  const [ceiling, setCeiling] = useState<BotPermissionCeiling>(chat.permissionCeiling);
  const [pending, setPending] = useState(false);
  const providers = useBotProviders(environmentId);
  const permitted = useAtomValue(y3Bots.migrateChatRuntime.permissionAtom(environmentId));
  const migrate = useAtomCommand(y3Bots.migrateChatRuntime, { reportFailure: false });
  const [failure, setFailure] = useState<string | null>(null);
  const [capabilityFailure, setCapabilityFailure] = useState<BotProviderCapabilityReason | null>(
    null,
  );
  const effectiveCeiling = modelOnly
    ? narrowerBotCeiling(detail.bot.permissionCeiling, chat.permissionCeiling)
    : detail.bot.permissionCeiling === "read-only"
      ? "read-only"
      : ceiling;
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const capability =
    savedBotProviderReason(model, detail.bot.defaultModelSelection, detail.capabilityReason) ??
    botCapabilityResult(
      providers,
      model,
      effectiveCeiling,
      detail.bot.enabledMcpServers,
      gatewayAvailable,
    );
  const enabled =
    permitted &&
    !pending &&
    detail.bot.status === "active" &&
    chat.status === "active" &&
    (!isHome || modelOnly || effectiveCeiling !== chat.permissionCeiling) &&
    (!modelOnly ||
      (model !== null &&
        !modelSelectionsEqual(
          toThreadSelection(model),
          toThreadSelection(chat.frozenModelSelection),
        ))) &&
    capability === "supported";
  return (
    <BotDialog
      title={
        modelOnly ? (
          m(switchBotModelLabel)
        ) : isHome ? (
          <T>Adjust permission ceiling</T>
        ) : (
          <T>Migrate chat runtime</T>
        )
      }
      description={
        modelOnly ? (
          <T>
            Change the model for <Var>{chat.title}</Var> without changing permissions or history.
            The chat must be idle.
          </T>
        ) : isHome ? (
          <T>Change the permission ceiling for Home Chat. The chat must be idle.</T>
        ) : (
          <T>
            Change the saved runtime for <Var>{chat.title}</Var>. Existing messages are kept. The
            chat must be idle.
          </T>
        )
      }
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <Button type="submit" disabled={!enabled}>
          {modelOnly || isHome ? <T>Save</T> : <T>Migrate runtime</T>}
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!enabled || model === null) return;
        setPending(true);
        setFailure(null);
        setCapabilityFailure(null);
        const result = await migrate({
          environmentId,
          input: {
            botId: detail.bot.id,
            chatId: chat.id,
            ...(isHome ? {} : { modelSelection: model }),
            ...modelUpdateVersion(chat),
            ...(modelOnly ? {} : { permissionCeiling: effectiveCeiling }),
          },
        });
        setPending(false);
        if (result._tag === "Success") onClose();
        else {
          const reason = botCapabilityFailureReason(result.cause);
          if (reason === null) setFailure(botModelUpdateFailure(result.cause));
          else setCapabilityFailure(reason);
        }
      }}
    >
      {isHome ? (
        <p className="text-sm text-muted-foreground">
          <T>To change the Home Chat model, use Bot Settings.</T>
        </p>
      ) : (
        <BotRuntimeFields
          environmentId={environmentId}
          providers={providers}
          selection={model}
          capability={capability}
          onChange={(value) => {
            setModel(value);
            setFailure(null);
            setCapabilityFailure(null);
          }}
        />
      )}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {m(failure)}
        </p>
      )}
      {capabilityFailure && capabilityFailure !== capability && (
        <BotCapabilityAlert
          reason={capabilityFailure}
          environmentId={environmentId}
          provider={providers.find(({ instanceId }) => instanceId === model?.providerInstanceId)}
        />
      )}
      {!modelOnly && (
        <BotPermissionSelect
          value={effectiveCeiling}
          provider={providers.find(({ instanceId }) => instanceId === model?.providerInstanceId)}
          onChange={(value) => {
            setCeiling(value);
            setFailure(null);
            setCapabilityFailure(null);
          }}
          ceiling={detail.bot.permissionCeiling}
        />
      )}
    </BotDialog>
  );
}

export function DelegateWorkerDialog({
  environmentId,
  detail,
  chat,
  onClose,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  onClose: () => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState("");
  const [prompt, setPrompt] = useState("");
  const [model, setModel] = useState<BotModelSelection | null>(null);
  const project = botChatProjectId(detail, chat);
  const scope = useBotProjectScope(environmentId, detail);
  const [ceiling, setCeiling] = useState<BotPermissionCeiling>("approval-required");
  const [pending, setPending] = useState(false);
  const [requestId, setRequestId] = useState<BotClientRequestId | null>(null);
  const providers = useBotProviders(environmentId);
  const permitted = useAtomValue(y3Bots.delegateWorker.permissionAtom(environmentId));
  const delegate = useAtomCommand(y3Bots.delegateWorker);
  const managed = useManagedPolicy(environmentId);
  const maxWorkerCeiling = narrowerBotCeiling(
    narrowerBotCeiling(detail.bot.permissionCeiling, chat.permissionCeiling),
    managed?.limits?.maxRuntimeMode ?? "full-access",
  );
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const capability = botCapabilityResult(
    providers,
    model,
    ceiling,
    detail.bot.enabledMcpServers,
    gatewayAvailable,
  );
  const enabled =
    permitted &&
    !pending &&
    detail.bot.status === "active" &&
    chat.status === "active" &&
    ceiling !== "read-only" &&
    maxWorkerCeiling !== "read-only" &&
    !isRuntimeModeAbove(ceiling, maxWorkerCeiling) &&
    title.trim() !== "" &&
    prompt.trim() !== "" &&
    project !== undefined &&
    scope.allows(project) &&
    capability === "supported";
  function changed() {
    setRequestId(null);
  }
  return (
    <BotDialog
      title={<T>Delegate Worker</T>}
      description={
        <T>
          Start a separate session in an isolated Git worktree. The result returns to this chat.
        </T>
      }
      onClose={() => {
        if (!pending) onClose();
      }}
      footer={
        <Button type="submit" disabled={!enabled}>
          <T>Delegate Worker</T>
        </Button>
      }
      onSubmit={async (event) => {
        event.preventDefault();
        if (!enabled || model === null || project === undefined) return;
        const clientRequestId = requestId ?? BotClientRequestId.make(randomUUID());
        setRequestId(clientRequestId);
        setPending(true);
        const result = await delegate({
          environmentId,
          input: {
            botId: detail.bot.id,
            chatId: chat.id,
            clientRequestId,
            title: title.trim(),
            prompt,
            modelSelection: model,
            projectId: project,
            permissionCeiling: ceiling,
          },
        });
        setPending(false);
        if (result._tag === "Success") onClose();
      }}
    >
      <BotAccessScopeBadge scope="workspace" />
      <BotField label={gt`Worker task title`}>
        <Input
          value={title}
          maxLength={200}
          required
          onChange={(event) => {
            changed();
            setTitle(event.target.value);
          }}
        />
      </BotField>
      <BotField label={gt`Instructions`}>
        <Textarea
          value={prompt}
          maxLength={32768}
          required
          rows={4}
          onChange={(event) => {
            changed();
            setPrompt(event.target.value);
          }}
        />
      </BotField>
      <p className="text-sm text-muted-foreground">
        {project ? (
          scope.projectLabel(project)
        ) : (
          <T>Workers require a chat in an authorized project.</T>
        )}
      </p>
      <BotRuntimeFields
        environmentId={environmentId}
        providers={providers}
        selection={model}
        capability={capability}
        onChange={(value) => {
          changed();
          setModel(value);
        }}
      />
      <BotPermissionSelect
        value={ceiling}
        provider={providers.find(({ instanceId }) => instanceId === model?.providerInstanceId)}
        onChange={(value) => {
          changed();
          setCeiling(value);
        }}
        ceiling={maxWorkerCeiling}
        includeReadOnly={false}
      />
    </BotDialog>
  );
}
