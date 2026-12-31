import {
  botActivationCapability,
  botCapabilityMessage,
  botCapabilityResult,
  botHostAccessSupport,
  effectiveBotAccessScope,
  botHomeCapabilityResult,
  botDisplayStatus,
  savedBotProviderReason,
} from "./botCapability";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarGenerationAction } from "./BotAvatarProposalCard";
import { useBotAvatarTimelineItems } from "./useBotAvatarTimelineItems";
import { useAtomValue } from "@effect/atom-react";
import { Link, useLocation, useNavigate, useRouter } from "@tanstack/react-router";
import type {
  BotChat,
  BotChatId,
  BotDetail,
  BotWorker,
  BotWorkerId,
} from "@t3tools/contracts/y3Bots";
import type { BotId } from "@t3tools/contracts/botIds";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { narrowerBotCeiling as narrowCeiling } from "@t3tools/y3-bots/permissions";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, Var, msg, useGT, useMessages, type Msg } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BotIcon,
  CalendarClockIcon,
  CpuIcon,
  FolderGit2Icon,
  GitBranchIcon,
  HistoryIcon,
  HomeIcon,
  ListChecksIcon,
  MessageSquareIcon,
  NotebookIcon,
  PanelRightIcon,
  PlusIcon,
  Settings2Icon,
  SquareIcon,
  WorkflowIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { ThreadRouteView } from "../components/ThreadRouteView";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../workspaceTitlebar";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useStableCallback } from "../hooks/useStableCallback";
import { cn, randomUUID } from "../lib/utils";
import { useRightPanelStore } from "../rightPanelStore";
import { MarkBotChatRead } from "./MarkBotChatRead";
import type { BotHomeTab } from "../routes/_chat.bots.$environmentId.$botId";
import {
  readProject,
  readThreadShell,
  useProject,
  useQuietThreadShell,
  useQuietThreadShellSelector,
} from "../state/entities";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../state/environments";
import { useManagedPolicy } from "../state/managedPolicy";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotMcpRuntimeAlerts, botMcpGatewaySendBlock } from "./BotMcpRuntimeAlert";
import { BotAutomationsTab, BotCadence } from "./BotAutomationsTab";
import {
  ChatHistoryDialog,
  DelegateWorkerDialog,
  BotChatModelBadge,
  BotChatModelFeedback,
  useBotChatModelControls,
  JobChatActions,
  MigrateChatDialog,
  NewJobChatDialog,
  RenameJobChatDialog,
  type JobChatDialogTarget,
  toThreadSelection,
} from "./BotChatDialogs";
import {
  BotCard,
  BotFacts,
  BotHomeModelSyncNotice,
  BotModelDisplay,
  BotPermissionDimensions,
  BotPermissionLabel,
  BotTime,
  HostIcon,
  useBotGatewayAvailable,
  PermissionIcon,
  useBotProviders,
} from "./BotControls";
import { BotMemoryTab } from "./BotMemoryTab";
import { BotPauseButton, BotSettingsTab } from "./BotSettingsTab";
import {
  BotCapabilityAlert,
  BotStatusAlert,
  BotStatusBadge,
  BotWaitingLabel,
} from "./BotStatusAlerts";
import { BotTasksTab } from "./BotTasksTab";
import { BotWorkerFollowup, BotWorkersContext } from "./BotWorkerFollowup";
import { useBotTargetCapabilities } from "./useBotTargetCapabilities";
import { BotWorkbench, type BotPanel } from "./BotWorkbench";
import { BotMenu } from "./BotsSidebarSection";
import { DeleteBotDialog } from "./DeleteBotDialog";
import { DeleteJobChatDialog } from "./DeleteJobChatDialog";
import { botHomeJobReportItems } from "./BotHomeJobReports";
import { useBotProjectScope } from "./BotChatScope";
import { botChatProjectId } from "./botProjectScope";
import { botWorkspaceGrant, useBotWorkspaceContext } from "./botWorkspaceContext";
import { BotChatScope } from "./BotChatScope";
import { BotAccessScopeBadge } from "./BotAccessScopeBadge";
import { BotHomeAccessScopeLink } from "./BotAccessScope";
import { BotHomeTasksPanel } from "./BotHomeTasksPanel";
import { BotJobHostAccessCard } from "./BotJobHostAccessCard";
import { BotJobLifecycle } from "./BotJobLifecycle";
import { botJobSendBlock } from "./botJobSendBlock";
import { useBotSessionPermissions } from "./useBotSessionPermissions";
import { ComposerBanner } from "../components/chat/ComposerBanner";
import { BOT_HOME_AUTHORIZATION_SYNCING } from "@t3tools/client-runtime/state/y3Bots";
import { BotChatRegenerateTitleButton } from "./BotChatRegenerateTitleButton";
import { useBotThreadAuthority, y3Bots } from "./state";
import { buildThreadRouteParams } from "../threadRoutes";
import { BotThreadAssignmentActions } from "./BotThreadAssignmentDialog";
import { BotHomeMode, BotHomeReferences } from "./BotHomeReferences";

const tabs = [
  { id: "chat", label: msg({ context: "Bot conversation tab" })`Chat`, icon: MessageSquareIcon },
  { id: "tasks", label: msg("Tasks"), icon: ListChecksIcon },
  { id: "automations", label: msg("Automations"), icon: CalendarClockIcon },
  { id: "memory", label: msg({ context: "Bot private memory tab" })`Memory`, icon: NotebookIcon },
  { id: "settings", label: msg("Settings"), icon: Settings2Icon },
] as const satisfies ReadonlyArray<{ id: BotHomeTab; label: string | Msg; icon: typeof BotIcon }>;

export function BotHomeView({
  environmentId,
  botId,
  tab,
  chatId,
  workerId,
}: {
  environmentId: EnvironmentId;
  botId: BotId;
  tab: BotHomeTab;
  chatId: BotChatId | null;
  workerId: BotWorkerId | null;
}) {
  const router = useRouter();
  const location = useLocation();
  const [jobDialog, setJobDialog] = useState<{
    target: JobChatDialogTarget;
    location: typeof location;
    instance: string;
  } | null>(null);
  if (jobDialog && jobDialog.location !== location) setJobDialog(null);
  const dialog = jobDialog?.location === location ? jobDialog : null;
  function openJobDialog(target: JobChatDialogTarget) {
    setJobDialog({ target, instance: randomUUID(), location });
  }
  function closeJobDialog() {
    setJobDialog((current) => (current === dialog ? null : current));
  }
  const enabled = useAtomValue(y3Bots.enabledAtom(environmentId));
  const canRead = useAtomValue(y3Bots.canReadAtom(environmentId));
  const query = useEnvironmentQuery(
    y3Bots.get(enabled ? { environmentId, input: { botId } } : null),
  );
  const detail = query.data?.bot.id === botId ? query.data : undefined;
  const worker = workerId ? detail?.workers.find(({ id }) => id === workerId) : undefined;
  const requestedChatId = chatId ?? worker?.chatId;
  const home = detail?.chats.find(({ kind }) => kind === "home");
  const selectedChat =
    workerId && (!worker || (chatId && worker.chatId !== chatId))
      ? undefined
      : requestedChatId
        ? detail?.chats.find(
            ({ id, kind }) =>
              id === requestedChatId && (kind !== "assigned" || worker !== undefined),
          )
        : home;
  const target = enabled && canRead ? dialog?.target : null;
  const chat =
    selectedChat ??
    (tab !== "chat" || (target?.kind === "delete" && target.chat.id === requestedChatId)
      ? home
      : undefined);
  const selectionMissing =
    enabled && canRead && !!detail && !chat && !query.isPending && !query.error;
  const finishJobDeletion = useStableCallback((instance: string) => {
    if (
      dialog?.instance !== instance ||
      router.latestLocation !== dialog.location ||
      requestedChatId !== dialog.target.chat.id
    )
      return;
    void router.navigate({
      to: "/bots/$environmentId/$botId",
      params: { environmentId, botId },
      search: tab === "chat" ? {} : { tab },
    });
  });
  return (
    <SidebarInset className="h-svh min-h-0 overflow-hidden md:h-dvh">
      {!enabled || !canRead || !detail || !chat ? (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              {!enabled ? (
                <T>Bots unavailable</T>
              ) : !canRead ? (
                <T>Bot access unavailable</T>
              ) : selectionMissing ? (
                workerId ? (
                  <T>Worker not found</T>
                ) : (
                  <T>Chat not found</T>
                )
              ) : query.error ? (
                <T>Could not open Bot</T>
              ) : (
                <T>Opening Bot…</T>
              )}
            </EmptyTitle>
            <EmptyDescription>
              {!enabled ? (
                <T>This host has not enabled Y3 Bots.</T>
              ) : !canRead ? (
                <T>This connection needs permission to read Bot sessions.</T>
              ) : (
                query.error
              )}
            </EmptyDescription>
          </EmptyHeader>
          {selectionMissing && (chatId || workerId) ? (
            <Button
              variant="outline"
              render={
                <Link
                  to="/bots/$environmentId/$botId"
                  params={{ environmentId, botId }}
                  search={{}}
                />
              }
            >
              <T>Back to Home Chat</T>
            </Button>
          ) : (
            <Button variant="outline" render={<Link to="/" />}>
              <T>Back to home</T>
            </Button>
          )}
        </Empty>
      ) : (
        <BotHome
          key={`${environmentId}:${botId}`}
          environmentId={environmentId}
          detail={detail}
          detailFresh={query.isSuccess && !query.isPending}
          chat={chat}
          tab={tab}
          requestedWorker={worker}
          jobDialogOpen={target != null}
          onJobDialog={openJobDialog}
        />
      )}
      {dialog && target?.kind === "rename" && (
        <RenameJobChatDialog
          key={dialog.instance}
          environmentId={environmentId}
          chat={target.chat}
          onClose={closeJobDialog}
        />
      )}
      {dialog && target?.kind === "delete" && (
        <DeleteJobChatDialog
          key={dialog.instance}
          environmentId={environmentId}
          chat={target.chat}
          onClose={closeJobDialog}
          onDeleted={() => finishJobDeletion(dialog.instance)}
        />
      )}
    </SidebarInset>
  );
}

function BotHome({
  environmentId,
  detail,
  detailFresh,
  chat,
  tab,
  requestedWorker,
  jobDialogOpen,
  onJobDialog,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  detailFresh: boolean;
  chat: BotChat;
  tab: BotHomeTab;
  requestedWorker: BotWorker | undefined;
  jobDialogOpen: boolean;
  onJobDialog: (target: JobChatDialogTarget) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  const { bot } = detail;
  const [desktopPanelOpen, setDesktopPanelOpen] = useState<boolean | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetFocusTarget = useRef<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<
    "history" | "new" | "delegate" | "delete" | "migrate" | null
  >(null);
  const wide = useMediaQuery({ min: 1160 });
  const panelOpen = wide ? desktopPanelOpen : sheetOpen;
  const setPanelOpen = wide ? setDesktopPanelOpen : setSheetOpen;
  const panel: BotPanel = {
    open: panelOpen,
    onOpenChange: setPanelOpen,
    closeOnNavigation: (focusTarget) => {
      if (!wide && sheetOpen) sheetFocusTarget.current = focusTarget ?? null;
      setSheetOpen(false);
    },
    returnSheetFocus: () => {
      const target = sheetFocusTarget.current;
      sheetFocusTarget.current = null;
      if (!target?.isConnected) return true;
      target.scrollIntoView({ block: "nearest" });
      return target;
    },
  };
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const summary = useAtomValue(y3Bots.index(environmentId), (result) =>
    AsyncResult.getOrElse(result, () => null)?.bots.find(({ id }) => id === bot.id),
  );
  const capabilityReason = summary?.capabilityReason ?? detail.capabilityReason;
  const status = botDisplayStatus(
    !connected
      ? "offline"
      : bot.status === "archived"
        ? "archived"
        : bot.status === "paused"
          ? "paused"
          : (summary?.runState ?? "idle"),
    capabilityReason,
  );
  const worker = tab === "chat" ? requestedWorker : undefined;
  const params = { environmentId, botId: bot.id };
  const selectedChat = chat.kind === "job" ? { chat: chat.id } : {};
  const botWorkers = detail.workers.filter(({ chatId }) => chatId === chat.id);
  const canCreateChat = useAtomValue(y3Bots.createChat.permissionAtom(environmentId));
  const canDelegate = useAtomValue(y3Bots.delegateWorker.permissionAtom(environmentId));
  const active = bot.status === "active";
  const modelControls = useBotChatModelControls({
    ref: scopeThreadRef(environmentId, chat.threadId),
    detail,
    chat,
    fresh: detailFresh && connected,
  });
  const title =
    worker?.title ?? (tab === "chat" ? chat.title : m(tabs.find(({ id }) => id === tab)!.label));
  function openChat(target: BotChat) {
    setDialog(null);
    panel.closeOnNavigation();
    if (target.kind === "assigned") {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, target.threadId)),
      });
      return;
    }
    void navigate({
      to: "/bots/$environmentId/$botId",
      params,
      search: target.kind === "home" ? {} : { chat: target.id },
    });
  }
  function onArchived(target: BotChat) {
    if (router.latestLocation === location && target.id === chat.id) {
      panel.closeOnNavigation();
      void navigate({ to: "/bots/$environmentId/$botId", params, search: {} });
    }
  }
  function openWorker(target: BotWorker) {
    panel.closeOnNavigation();
    void navigate({
      to: "/bots/$environmentId/$botId",
      params,
      search: { chat: target.chatId, worker: target.id },
    });
  }
  function openSettings() {
    void navigate({
      to: "/bots/$environmentId/$botId",
      params,
      search: { ...selectedChat, tab: "settings" },
    });
  }
  function openWorktree(target: BotWorker) {
    if (!target.workerThreadId || !target.worktreePath || target.chatId !== chat.id) return;
    const threadRef = scopeThreadRef(environmentId, target.workerThreadId);
    const projectId = botChatProjectId(detail, chat);
    if (!projectId || botWorkspaceGrant(projectId, summary, detail) !== "active") return;
    const project = readProject(scopeProjectRef(environmentId, projectId));
    if (
      !project ||
      project.archivedAt ||
      project.isScratch ||
      readThreadShell(threadRef)?.projectId !== projectId
    )
      return;
    useRightPanelStore.getState().open(threadRef, "diff");
    openWorker(target);
  }
  const botSummary = (
    <BotSummaryPanel environmentId={environmentId} detail={detail} status={status} />
  );
  return (
    <>
      <header
        className={cn(
          "drag-region flex h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 sm:px-5 wco:pr-(--workspace-native-controls-inset)",
          COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
      >
        <div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground [-webkit-app-region:no-drag]">
          <BotIcon className="size-4 shrink-0 text-primary" />
          <span className="max-sm:sr-only">
            <T>Bots</T>
          </span>
          <span aria-hidden className="max-sm:hidden">
            /
          </span>
          <Link
            to="/bots/$environmentId/$botId"
            params={params}
            search={{}}
            className="min-w-0 truncate rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {bot.name}
          </Link>
          <span aria-hidden>/</span>
          <h1 className="min-w-0 truncate font-semibold text-foreground">{title}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          {tab === "chat" && !worker && chat.kind === "job" && (
            <>
              <BotChatRegenerateTitleButton
                environmentId={environmentId}
                chat={chat}
                detail={detail}
              />
              <JobChatActions
                key={chat.id}
                environmentId={environmentId}
                chat={chat}
                botActive={active}
                modelControls={modelControls}
                sendBlock={botMcpGatewaySendBlock(detail, m)}
                job={detail.jobSessions?.find(({ chatId }) => chatId === chat.id)}
                fresh={detailFresh && connected}
                onDialog={onJobDialog}
                onArchived={onArchived}
              />
            </>
          )}
          {tab === "chat" && !worker && chat.kind === "job" && chat.status === "archived" ? (
            <BotStatusBadge status="archived" />
          ) : (
            <div
              className={
                status === "auth_pending" || status === "network_error"
                  ? undefined
                  : "hidden sm:block"
              }
            >
              <BotStatusBadge status={status} />
            </div>
          )}
          <div className="hidden sm:block">
            <BotPauseButton compact environmentId={environmentId} detail={detail} />
          </div>
          <BotMenu
            environmentId={environmentId}
            bot={bot}
            capabilityReason={capabilityReason}
            onSettings={openSettings}
            onDelete={() => setDialog("delete")}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={gt`Toggle Bot details`}
            aria-pressed={panelOpen ?? wide}
            onClick={() => setPanelOpen(!(panelOpen ?? wide))}
          >
            <PanelRightIcon />
          </Button>
        </div>
      </header>
      <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-border/55 px-3 py-2 sm:px-6">
        <nav
          className="flex min-w-0 flex-nowrap gap-1 overflow-x-auto"
          aria-label={gt`Bot sections`}
        >
          {tabs.map(({ id, label, icon: Icon }) => (
            <Link
              key={id}
              to="/bots/$environmentId/$botId"
              params={params}
              search={id === "chat" ? selectedChat : { ...selectedChat, tab: id }}
              onClick={() => panel.closeOnNavigation()}
              aria-current={id === tab ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-transparent px-2 py-1.5 text-xs font-medium text-muted-foreground outline-none hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-3",
                id === tab && "border-border bg-accent text-foreground stock-dark:silk-active-tab",
              )}
            >
              <Icon className="size-3.5" />
              {m(label)}
              {id === "tasks" && !!summary?.needsYouCount && (
                <Badge size="pill-sm" variant="warning">
                  {summary.needsYouCount}
                </Badge>
              )}
            </Link>
          ))}
        </nav>
        {tab === "chat" && !worker && (
          <div className="flex shrink-0 gap-1">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Chat history`}
              onClick={() => setDialog("history")}
            >
              <HistoryIcon />
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label={gt`New Job Chat`}
              disabled={!active || !canCreateChat}
              onClick={() => setDialog("new")}
            >
              <PlusIcon />
              <span className="hidden lg:inline">
                <T>New Job Chat</T>
              </span>
            </Button>
          </div>
        )}
      </div>
      {tab === "chat" &&
        (worker ? (
          <WorkerView
            environmentId={environmentId}
            detail={detail}
            chat={chat}
            worker={worker}
            panel={panel}
            onBack={() => openChat(chat)}
            onWorktree={() => openWorktree(worker)}
          />
        ) : (
          <BotChatView
            environmentId={environmentId}
            detail={detail}
            detailFresh={detailFresh}
            homeControlsReady={
              detailFresh && (summary === undefined || summary.status === "active")
            }
            homeIndexReadOnly={summary?.permissionCeiling === "read-only"}
            chat={chat}
            panel={panel}
            context={
              <>
                {botSummary}
                <BotAssignedProjectThreads environmentId={environmentId} detail={detail} />
                <BotChatTree
                  detail={detail}
                  current={chat}
                  onChat={openChat}
                  onWorker={openWorker}
                  onHistory={() => setDialog("history")}
                />
              </>
            }
            workers={botWorkers}
            canDelegate={active && chat.status === "active" && canDelegate}
            onDelegate={() => setDialog("delegate")}
            onHistory={() => setDialog("history")}
            onMigrate={chat.kind === "job" ? modelControls.switchModel : () => setDialog("migrate")}
            modelControls={modelControls}
            onSettings={openSettings}
            onChat={openChat}
            onWorker={openWorker}
            onWorktree={openWorktree}
          />
        ))}
      {tab === "tasks" && (
        <BotTasksTab
          environmentId={environmentId}
          detail={detail}
          fresh={detailFresh && connected}
          panel={panel}
          onChat={openChat}
          onWorker={openWorker}
        />
      )}
      {tab === "automations" && (
        <BotAutomationsTab
          environmentId={environmentId}
          detail={detail}
          panel={panel}
          onChat={openChat}
        />
      )}
      {tab === "memory" && (
        <BotMemoryTab environmentId={environmentId} botId={bot.id} panel={panel} />
      )}
      {tab === "settings" && (
        <BotSettingsTab
          environmentId={environmentId}
          detail={detail}
          detailFresh={detailFresh}
          panel={panel}
          summary={botSummary}
          onDelete={() => setDialog("delete")}
        />
      )}
      {dialog === "history" && !jobDialogOpen && (
        <ChatHistoryDialog
          environmentId={environmentId}
          detail={detail}
          fresh={detailFresh && connected}
          selected={chat}
          onOpen={openChat}
          onArchived={onArchived}
          onJobDialog={onJobDialog}
          onCreate={() => setDialog("new")}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "new" && (
        <NewJobChatDialog
          environmentId={environmentId}
          detail={detail}
          onCreated={openChat}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delegate" && (
        <DelegateWorkerDialog
          environmentId={environmentId}
          detail={detail}
          chat={chat}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "migrate" && (
        <MigrateChatDialog
          environmentId={environmentId}
          detail={detail}
          chat={chat}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === "delete" && (
        <DeleteBotDialog
          environmentId={environmentId}
          bot={bot}
          onClose={() => setDialog(null)}
          onDeleted={() => void navigate({ to: "/" })}
        />
      )}
    </>
  );
}

function BotSummaryPanel({
  environmentId,
  detail,
  status,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  status: ReturnType<typeof botDisplayStatus>;
}) {
  const { bot } = detail;
  const host = useEnvironmentIdentities().find((item) => item.environmentId === environmentId);
  const managed = useManagedPolicy(environmentId);
  const ceiling = narrowCeiling(
    bot.permissionCeiling,
    managed?.limits?.maxRuntimeMode ?? "full-access",
  );
  return (
    <div className="grid gap-4 p-4">
      <div className="flex items-start gap-2.5">
        <BotAvatar avatar={bot.avatar} environmentId={environmentId} botId={bot.id} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{bot.name}</h2>
          <BotStatusBadge status={status} />
        </div>
      </div>
      {bot.role && <p className="break-words text-xs text-muted-foreground">{bot.role}</p>}
      <BotFacts
        rows={[
          {
            id: "host",
            label: <T>Host</T>,
            value: host?.label ?? environmentId,
            icon: <HostIcon className="size-3.5" />,
          },
          {
            id: "workspace",
            label: <T>Workspace</T>,
            value: <T>Independent Bot Home</T>,
            icon: <FolderGit2Icon className="size-3.5" />,
          },
          {
            id: "permission-ceiling",
            label: <T>Permission ceiling</T>,
            value: <BotPermissionLabel mode={ceiling} />,
            icon: <PermissionIcon className="size-3.5" />,
          },
          {
            id: "default-model",
            label: <T>Default model</T>,
            value: (
              <BotModelDisplay
                environmentId={environmentId}
                selection={bot.defaultModelSelection}
              />
            ),
            icon: <CpuIcon className="size-3.5" />,
          },
        ]}
      />
    </div>
  );
}

function BotAssignedProjectThreads({
  environmentId,
  detail,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
}) {
  const chats = detail.chats.filter(({ kind }) => kind === "assigned");
  if (chats.length === 0) return null;
  return (
    <section className="grid gap-3 border-t p-4">
      <h3 className="text-sm font-semibold">
        <T>Assigned project threads</T>
      </h3>
      {chats.map((chat) => (
        <BotAssignedProjectThread
          key={chat.id}
          environmentId={environmentId}
          detail={detail}
          chat={chat}
        />
      ))}
    </section>
  );
}

function BotAssignedProjectThread({
  environmentId,
  detail,
  chat,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
}) {
  const threadRef = scopeThreadRef(environmentId, chat.threadId);
  const thread = useQuietThreadShell(threadRef);
  const authority = useBotThreadAuthority(threadRef);
  const assignment = authority?.assignment;
  const projectId = thread?.projectId ?? chat.projectId;
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const detached =
    chat.detachedAt !== undefined || (authority !== undefined && assignment?.chatId !== chat.id);
  const request =
    thread?.hasPendingApprovals ||
    thread?.hasPendingUserInput ||
    detail.items.some((item) => item.kind === "runtime_request" && item.request.chatId === chat.id);
  const runs = detail.items.flatMap((item) =>
    item.kind === "run" && item.run.chatId === chat.id ? [item.run] : [],
  );
  const latest = runs.reduce<(typeof runs)[number] | undefined>(
    (last, run) => (!last || run.updatedAt > last.updatedAt ? run : last),
    undefined,
  );
  const result = runs.reduce<(typeof runs)[number] | undefined>(
    (last, run) => (run.resultSummary && (!last || run.updatedAt > last.updatedAt) ? run : last),
    undefined,
  );
  const running =
    thread?.source.activityRunStatus === "running" ||
    thread?.source.activityRunStatus === "starting";
  const preview = result?.resultSummary ?? chat.latestMessagePreview;
  return (
    <div className="grid min-w-0 gap-1.5 rounded-lg border p-2.5">
      <p className="truncate text-xs text-muted-foreground">
        {project?.title ?? chat.workspaceLabel}
      </p>
      <Link
        className="truncate text-sm font-medium hover:underline"
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(threadRef)}
      >
        {thread?.title ?? chat.title}
      </Link>
      <div>
        {!detached ? (
          <BotStatusBadge
            status={request ? "needs_you" : running ? "running" : (latest?.status ?? "idle")}
          />
        ) : (
          <Badge variant="secondary" size="sm">
            <T>Past assignment</T>
          </Badge>
        )}
      </div>
      {!detached && latest?.waitingReason && (
        <p className="text-xs text-muted-foreground">
          <BotWaitingLabel reason={latest.waitingReason} />
        </p>
      )}
      {preview && <p className="line-clamp-3 text-xs text-muted-foreground">{preview}</p>}
      {!detached && assignment && (
        <BotThreadAssignmentActions assignment={assignment} showBot={false} />
      )}
    </div>
  );
}

function BotChatTree({
  detail,
  current,
  onChat,
  onWorker,
  onHistory,
}: {
  detail: BotDetail;
  current: BotChat;
  onChat: (chat: BotChat) => void;
  onWorker: (worker: BotWorker) => void;
  onHistory: () => void;
}) {
  const gt = useGT();
  const chats = detail.chats
    .filter(({ kind }) => kind !== "assigned")
    .filter(({ status }) => status === "active")
    .toSorted(
      (a, b) =>
        Number(b.kind === "home") - Number(a.kind === "home") ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  return (
    <section className="grid gap-2 border-t p-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">
          <T>Conversations</T>
        </h3>
        <Button size="icon-sm" variant="ghost" aria-label={gt`Chat history`} onClick={onHistory}>
          <HistoryIcon />
        </Button>
      </div>
      <ul className="grid gap-1">
        {chats.map((chat) => (
          <li key={chat.id} className="min-w-0">
            <button
              type="button"
              aria-current={current.id === chat.id ? "page" : undefined}
              onClick={() => onChat(chat)}
              className={cn(
                "flex w-full cursor-pointer items-center gap-2 rounded-lg border border-transparent px-2 py-2 text-start text-xs outline-none hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                current.id === chat.id && "border-border bg-accent stock-dark:silk-active-tab",
              )}
            >
              {chat.kind === "home" ? (
                <HomeIcon className="size-3.5 shrink-0 text-primary" />
              ) : (
                <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate">{chat.title}</span>
            </button>
            <ul className="ms-3 border-s border-border ps-2">
              {detail.workers
                .filter(({ chatId }) => chatId === chat.id)
                .map((worker) => (
                  <li key={worker.id}>
                    <button
                      type="button"
                      onClick={() => onWorker(worker)}
                      className="flex w-full cursor-pointer items-center gap-1.5 rounded-md p-1.5 text-start text-xs outline-none hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <WorkflowIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{worker.title}</span>
                      <BotStatusBadge status={worker.status} />
                    </button>
                  </li>
                ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  );
}

function BotChatView({
  environmentId,
  detail,
  detailFresh,
  homeControlsReady,
  homeIndexReadOnly,
  chat,
  panel,
  context,
  workers,
  canDelegate,
  onDelegate,
  onHistory,
  onMigrate,
  modelControls,
  onSettings,
  onChat,
  onWorker,
  onWorktree,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  panel: BotPanel;
  context: React.ReactNode;
  detailFresh: boolean;
  homeControlsReady: boolean;
  homeIndexReadOnly: boolean;
  workers: readonly BotWorker[];
  canDelegate: boolean;
  onDelegate: () => void;
  onHistory: () => void;
  onMigrate: () => void;
  modelControls: ReturnType<typeof useBotChatModelControls>;
  onSettings: () => void;
  onChat: (chat: BotChat) => void;
  onWorker: (worker: BotWorker) => void;
  onWorktree: (worker: BotWorker) => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { bot } = detail;
  const providers = useBotProviders(environmentId);
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const runs = useEnvironmentQuery(
    y3Bots.listRuns(
      chat.kind === "job"
        ? { environmentId, input: { botId: bot.id, chatId: chat.id, limit: 30 } }
        : null,
    ),
  );
  const run = runs.data?.items.find((item) => item.automationId !== undefined);
  const schedule = detail.automations.find(({ id }) => id === run?.automationId);
  const resume = useAtomCommand(y3Bots.resume);
  const canResume = useAtomValue(y3Bots.resume.permissionAtom(environmentId));
  const canMigrate = useAtomValue(y3Bots.migrateChatRuntime.permissionAtom(environmentId));
  const canUpdate = useAtomValue(y3Bots.update.permissionAtom(environmentId));
  const resolve = useMessages();
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const threadRef = scopeThreadRef(environmentId, chat.threadId);
  const shell = useQuietThreadShell(threadRef);
  const [detailsTriggerContainer, setDetailsTriggerContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const detailsAnchor = useRef<HTMLDivElement>(null);
  const chatProjectId = botChatProjectId(detail, chat);
  const botWorkspace = useBotWorkspaceContext({
    environmentId,
    thread: shell,
    projectId: chatProjectId ?? bot.backingProjectId,
    privateScope: chatProjectId === undefined,
    detail,
  });
  const activityStatus = useQuietThreadShellSelector(
    threadRef,
    (shell) => shell?.source.activityRunStatus ?? null,
  );
  const runningParent = activityStatus === "running";
  const avatarItems = useBotAvatarTimelineItems(
    { environmentId, botId: bot.id, chatId: chat.id },
    activityStatus,
  );
  const { projectLabel, jobReportLabel, chatLabel, jobLabel } = useBotProjectScope(
    environmentId,
    detail,
  );
  const reports = botHomeJobReportItems(detail, chat, jobReportLabel, chatLabel, onChat);
  const job =
    chat.kind === "job" ? detail.jobSessions?.find(({ chatId }) => chatId === chat.id) : undefined;
  const jobBlock = botJobSendBlock(job);
  const sessionPermissions = chat.kind === "home" ? detail.homePermissions : job?.permissions;
  const extraTimelineItems = reports.length ? [...avatarItems, ...reports] : avatarItems;
  const managed = useManagedPolicy(environmentId);
  const ceiling = narrowCeiling(
    narrowCeiling(bot.permissionCeiling, chat.permissionCeiling),
    managed?.limits?.maxRuntimeMode ?? "full-access",
  );
  const homeReadOnly = ceiling === "read-only" || homeIndexReadOnly;
  const homePlan = shell?.interactionMode === "plan";
  const homeRuntimeCeiling = homeReadOnly
    ? "read-only"
    : narrowCeiling(ceiling, shell?.runtimeMode ?? ceiling);
  const shellSelection = shell?.modelSelection;
  const model = shellSelection
    ? {
        providerInstanceId: shellSelection.instanceId,
        model: shellSelection.model,
        ...(shellSelection.options === undefined ? {} : { options: shellSelection.options }),
      }
    : chat.frozenModelSelection;
  const provider = providers.find(({ instanceId }) => instanceId === model.providerInstanceId);
  const homeScope =
    chat.kind === "home"
      ? effectiveBotAccessScope(
          bot,
          detailFresh && connected,
          botHostAccessSupport(provider),
          shell ? homePlan : undefined,
        )
      : null;
  const homeRevoking = homeScope === "revoking";
  const sessionPermission = useBotSessionPermissions(
    environmentId,
    bot,
    chat.permissionCeiling,
    shell,
    sessionPermissions,
  );
  const permissionScope =
    homeScope === "host"
      ? (sessionPermissions?.effectiveAccessScope ?? homeScope)
      : (homeScope ??
        (job?.activeHostGrant?.state === "revoking" || job?.activeHostGrant?.teardownUnconfirmed
          ? "revoking"
          : (sessionPermissions?.effectiveAccessScope ?? "workspace")));
  const homeActionsActive =
    homeControlsReady &&
    connected &&
    !homeRevoking &&
    bot.status === "active" &&
    chat.status === "active";
  const capability =
    savedBotProviderReason(model, bot.defaultModelSelection, detail.capabilityReason) ??
    (chat.kind === "home"
      ? botHomeCapabilityResult(
          providers,
          model,
          homeRuntimeCeiling,
          bot.enabledMcpServers,
          gatewayAvailable,
          {
            plan: homePlan,
            accessScope: bot.accessScope,
          },
        )
      : botCapabilityResult(providers, model, ceiling, bot.enabledMcpServers, gatewayAvailable));
  const activation = botActivationCapability(
    providers,
    bot,
    gatewayAvailable,
    detail.capabilityReason,
  );
  const recovery = bot.status === "paused" ? activation : capability;
  const recoveryProvider =
    bot.status === "paused"
      ? providers.find(
          ({ instanceId }) => instanceId === bot.defaultModelSelection.providerInstanceId,
        )
      : provider;
  const gatewaySendBlock = botMcpGatewaySendBlock(detail, resolve);
  const delegateReady =
    !gatewaySendBlock &&
    !homeRevoking &&
    !jobBlock &&
    canDelegate &&
    botWorkspace?.kind === "project" &&
    runningParent &&
    ceiling !== "read-only";
  const sendBlock =
    gatewaySendBlock ??
    (jobBlock
      ? resolve(jobBlock)
      : homeRevoking
        ? botCapabilityMessage(resolve, "host_access_teardown_unconfirmed")
        : bot.status === "archived"
          ? gt`Restore the Bot to continue chatting.`
          : bot.status === "paused"
            ? gt`Resume the Bot to continue chatting.`
            : chat.status === "archived"
              ? gt`Restore this job chat from history to continue.`
              : chat.kind === "job" && modelControls.syncing
                ? gt`Syncing chat model…`
                : chatProjectId && botWorkspace?.kind === "blocked"
                  ? botWorkspace.reason
                  : homeScope === "unsupported"
                    ? botCapabilityMessage(resolve, "host_access_unsupported")
                    : homeScope === "unverified"
                      ? resolve(BOT_HOME_AUTHORIZATION_SYNCING)
                      : connected && capability !== "supported"
                        ? botCapabilityMessage(resolve, capability, provider?.driver)
                        : undefined);
  const isActiveWorker = (worker: BotWorker) =>
    worker.status === "running" || worker.status === "needs_you";
  const selectedWorkers = workers
    .toSorted((a, b) => Number(isActiveWorker(b)) - Number(isActiveWorker(a)))
    .slice(0, 8);
  return (
    <BotWorkbench
      panel={panel}
      context={
        <>
          {chat.kind === "job" && (
            <section className="grid gap-2 border-b p-4">
              <h3 className="text-sm font-semibold">
                <T>Job chat runtime</T>
              </h3>
              <BotFacts
                rows={[
                  {
                    id: "frozen-model",
                    label: <T>Saved chat model</T>,
                    value: modelControls.syncing ? (
                      <T>Syncing chat model…</T>
                    ) : (
                      <BotModelDisplay
                        environmentId={environmentId}
                        selection={chat.frozenModelSelection}
                      />
                    ),
                  },
                  {
                    id: "session-permission",
                    label: <T>Session permission</T>,
                    value: <BotPermissionLabel mode={sessionPermission.execution} />,
                  },
                ]}
              />
            </section>
          )}
          {context}
        </>
      }
      scroll={false}
      main={
        <>
          <div className="mx-auto grid max-h-[min(38dvh,45%)] w-full max-w-4xl shrink-0 content-start gap-2 overflow-auto overscroll-contain px-4 pt-3 pb-2 sm:px-6 lg:px-10">
            <div ref={detailsAnchor} className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                <MessageSquareIcon className="size-3.5 shrink-0" />
                <span className="truncate">
                  <BotChatScope environmentId={environmentId} detail={detail} chat={chat} />
                </span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <BotAvatarGenerationAction
                  environmentId={environmentId}
                  bot={bot}
                  chatId={chat.id}
                />
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={botWorkspace?.kind === "blocked"}
                  onClick={() => useRightPanelStore.getState().open(threadRef, "files")}
                >
                  <FolderGit2Icon />
                  <T>Files</T>
                </Button>
                <div ref={setDetailsTriggerContainer} />
                <Button size="sm" variant="outline" disabled={!delegateReady} onClick={onDelegate}>
                  <WorkflowIcon />
                  <T>Delegate Worker</T>
                </Button>
              </div>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <BotPermissionDimensions
                {...sessionPermission}
                scope={
                  permissionScope === "host" && sessionPermission.execution !== "full-access"
                    ? "workspace"
                    : permissionScope
                }
                job={chat.kind === "job"}
              />
              {homeScope !== null && (
                <BotHomeAccessScopeLink
                  environmentId={environmentId}
                  botId={bot.id}
                  scope={homeScope}
                />
              )}
            </div>
            {homeRevoking && (
              <p className="text-xs wrap-anywhere text-muted-foreground" role="status">
                <T>Home Chat is blocked until the previous session stops.</T>
              </p>
            )}
            {jobBlock && (
              <ComposerBanner.Root detached variant="warning" density="spacious">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p role="status" className="wrap-anywhere">
                    {resolve(jobBlock)}
                  </p>
                  {job &&
                    !job.drainPending &&
                    (job.controlState === "paused" || job.controlState === "cancelled") && (
                      <BotJobLifecycle
                        key={chat.id}
                        environmentId={environmentId}
                        chat={chat}
                        job={job}
                        fresh={detailFresh && connected}
                        botActive={bot.status === "active"}
                        sendBlock={gatewaySendBlock}
                        only={job.controlState === "paused" ? "resume" : "reopen"}
                      />
                    )}
                </div>
              </ComposerBanner.Root>
            )}
            {job?.activeHostGrant && (
              <div className="min-w-0">
                <BotJobHostAccessCard
                  environmentId={environmentId}
                  detail={detail}
                  chat={chat}
                  job={job}
                  workspace={jobLabel(job)}
                  fresh={detailFresh && connected}
                />
              </div>
            )}
            {bot.status === "paused" && (
              <BotStatusAlert
                kind="paused"
                onHistory={onHistory}
                onResume={() => void resume({ environmentId, input: { botId: bot.id } })}
                resumeDisabled={!canResume || activation !== "supported"}
              />
            )}
            {canDelegate && !delegateReady && (
              <p className="text-xs text-muted-foreground">
                {botWorkspace?.kind !== "project" ? (
                  <T>Workers require a chat in an authorized project.</T>
                ) : ceiling === "read-only" ? (
                  <T>Read-only chats cannot delegate worktree changes.</T>
                ) : (
                  <T>Start a Bot turn before delegating a Worker.</T>
                )}
              </p>
            )}
            {chat.kind === "home" && (
              <>
                <BotHomeTasksPanel
                  environmentId={environmentId}
                  detail={detail}
                  fresh={detailFresh && connected}
                  onChat={onChat}
                  compact
                />
                <BotHomeMode
                  key={`mode:${chat.id}`}
                  environmentId={environmentId}
                  chat={chat}
                  active={
                    homeActionsActive &&
                    shell !== null &&
                    shell.archivedAt === null &&
                    shell.deletedAt === null
                  }
                  readOnly={homeReadOnly}
                />
                <BotHomeReferences
                  key={`references:${chat.id}`}
                  environmentId={environmentId}
                  detail={detail}
                  chat={chat}
                  active={homeActionsActive}
                  readOnly={homeReadOnly}
                  projectLabel={projectLabel}
                />
              </>
            )}
            {chat.kind === "job" && (
              <BotChatModelFeedback
                environmentId={environmentId}
                detail={detail}
                controls={modelControls}
              />
            )}
            {chat.kind === "home" && chat.homeModelSyncPending && <BotHomeModelSyncNotice />}
            <BotMcpRuntimeAlerts environmentId={environmentId} detail={detail} />
            {connected && recovery !== "supported" && bot.status !== "archived" && (
              <BotCapabilityAlert
                environmentId={environmentId}
                provider={recoveryProvider}
                reason={recovery}
                {...(chat.kind === "home"
                  ? canUpdate && { onChooseModel: onSettings }
                  : canMigrate && bot.status === "active" && { onChoose: onMigrate })}
              />
            )}
            {run && (
              <BotCard className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-xs">
                <div className="grid min-w-0 gap-1">
                  <strong className="flex items-center gap-2 text-sm">
                    <CalendarClockIcon className="size-4 text-primary" />
                    {run.title ?? <T>Scheduled job chat</T>}
                  </strong>
                  <span className="text-muted-foreground">
                    <BotTime
                      value={run.configSnapshot.scheduledFor ?? run.createdAt}
                      timezone={run.configSnapshot.timezone}
                    />{" "}
                    · {run.configSnapshot.timezone} ·{" "}
                    <BotPermissionLabel mode={run.configSnapshot.permissionCeiling} />
                  </span>
                  {schedule && (
                    <span className="text-muted-foreground">
                      <T>Current cadence</T>: <BotCadence automation={schedule} />
                    </span>
                  )}
                  <code className="break-all text-muted-foreground">{run.id}</code>
                </div>
                <div className="flex items-center gap-2">
                  <BotStatusBadge status={run.status} />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void navigate({
                        to: "/bots/$environmentId/$botId",
                        params: { environmentId, botId: bot.id },
                        search: { tab: "automations", chat: chat.id },
                      })
                    }
                  >
                    <HistoryIcon />
                    <T>Run history</T>
                  </Button>
                </div>
              </BotCard>
            )}
          </div>
          <MarkBotChatRead
            environmentId={environmentId}
            botId={chat.botId}
            chatId={chat.id}
            threadId={chat.threadId}
            enabled={connected}
          />
          <BotWorkersContext value={{ environmentId, workers }}>
            <ThreadRouteView
              target={{ kind: "server", threadRef }}
              workspace={{
                hideHeader: true,
                botWorkspace,
                ...(chat.kind === "home" ? { botHome: bot } : {}),
                detailsTriggerContainer,
                detailsAnchor,
                modelSelection: toThreadSelection(model),
                ...(chat.kind === "job"
                  ? {
                      modelSyncing: modelControls.syncing,
                      modelControl: (
                        <BotChatModelBadge
                          environmentId={environmentId}
                          chat={chat}
                          controls={modelControls}
                        />
                      ),
                    }
                  : {}),
                ...(sendBlock ? { sendBlock } : {}),
                extraTimelineItems,
                timelineAfter: (
                  <>
                    {selectedWorkers.length > 0 && (
                      <div className="grid gap-2 py-2">
                        {selectedWorkers.map((worker) => (
                          <WorkerCard
                            key={worker.id}
                            environmentId={environmentId}
                            detail={detail}
                            chat={chat}
                            worker={worker}
                            onOpen={() => onWorker(worker)}
                            onWorktree={() => onWorktree(worker)}
                          />
                        ))}
                        {workers.length > selectedWorkers.length && (
                          <Button
                            size="sm"
                            variant="ghost"
                            render={
                              <Link
                                to="/bots/$environmentId/$botId"
                                params={{ environmentId, botId: bot.id }}
                                search={{
                                  tab: "tasks",
                                  ...(chat.kind === "job" ? { chat: chat.id } : {}),
                                }}
                              />
                            }
                          >
                            <T>View all workers</T>
                          </Button>
                        )}
                      </div>
                    )}
                  </>
                ),
              }}
            />
          </BotWorkersContext>
        </>
      }
    />
  );
}

function WorkerCard({
  environmentId,
  detail,
  chat,
  worker,
  onOpen,
  onWorktree,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  worker: BotWorker;
  onOpen: () => void;
  onWorktree: () => void;
}) {
  const ref = worker.workerThreadId ? scopeThreadRef(environmentId, worker.workerThreadId) : null;
  const shell = useQuietThreadShell(ref);
  const workspace = useBotWorkspaceContext({
    environmentId,
    thread: shell,
    projectId: botChatProjectId(detail, chat),
    detail,
  });
  const worktreePath = workspace?.kind === "project" ? worker.worktreePath : null;
  return (
    <BotCard className="grid gap-2 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-2 text-sm font-semibold">
          <WorkflowIcon className="size-4 shrink-0 text-primary" />
          <span className="truncate">{worker.title}</span>
        </h3>
        {worker.latestFollowupRunId === undefined && <BotStatusBadge status={worker.status} />}
      </div>
      <p className="break-words text-xs text-muted-foreground">
        <T>
          Delegated by <Var>{detail.bot.name}</Var>
        </T>{" "}
        · <BotModelDisplay environmentId={environmentId} selection={worker} /> ·{" "}
        <BotPermissionLabel mode={worker.permissionCeiling} />
      </p>
      {worker.waitingReason && (
        <p className="text-xs text-warning-foreground">
          <BotWaitingLabel reason={worker.waitingReason} />
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {workspace?.kind === "project" && worker.branch && (
            <>
              <GitBranchIcon className="size-3.5 shrink-0" />
              <code className="truncate">{worker.branch}</code>
            </>
          )}
        </span>
        <div className="flex flex-wrap gap-1.5">
          <WorkerPullRequestLink url={worker.prUrl} />
          {worktreePath && !worker.reportedBackAt && (
            <Button size="sm" variant="ghost" onClick={onWorktree}>
              <GitBranchIcon />
              <T>View worktree</T>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={worker.workerThreadId === null}
            onClick={onOpen}
          >
            <ArrowUpRightIcon />
            <T>Take over</T>
          </Button>
          <WorkerStopButton environmentId={environmentId} worker={worker} />
        </div>
      </div>
      {worktreePath && (
        <code className="min-w-0 break-all text-xs text-muted-foreground">{worktreePath}</code>
      )}
      <BotWorkerFollowup worker={worker} />
      {worker.latestFollowupRunId === undefined &&
        worker.reportedBackAt &&
        worker.workerThreadId && (
          <BotStatusAlert
            kind="reported"
            title={worker.title}
            chat={chat.title}
            summary={worker.summary}
            onOpen={onOpen}
            {...(worktreePath ? { onWorktree } : {})}
          />
        )}
    </BotCard>
  );
}

function WorkerPullRequestLink({ url }: { url: string | null }) {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  return (
    <Button size="sm" variant="outline" render={<a href={url} target="_blank" rel="noreferrer" />}>
      <ArrowUpRightIcon />
      <T>Open pull request</T>
    </Button>
  );
}

function WorkerStopButton({
  environmentId,
  worker,
}: {
  environmentId: EnvironmentId;
  worker: BotWorker;
}) {
  const canStop = useAtomValue(y3Bots.stopWorker.permissionAtom(environmentId));
  const stop = useAtomCommand(y3Bots.stopWorker);
  if (worker.status !== "running" && worker.status !== "queued" && worker.status !== "needs_you")
    return null;
  return (
    <Button
      size="sm"
      variant="destructive-outline"
      disabled={!canStop}
      onClick={() =>
        void stop({ environmentId, input: { botId: worker.botId, workerId: worker.id } })
      }
    >
      <SquareIcon />
      <T>Stop Worker</T>
    </Button>
  );
}

function WorkerView({
  environmentId,
  detail,
  chat,
  worker,
  panel,
  onBack,
  onWorktree,
}: {
  environmentId: EnvironmentId;
  detail: BotDetail;
  chat: BotChat;
  worker: BotWorker;
  panel: BotPanel;
  onBack: () => void;
  onWorktree: () => void;
}) {
  const gt = useGT();
  const host = useEnvironmentIdentities().find((item) => item.environmentId === environmentId);
  const ref = worker.workerThreadId ? scopeThreadRef(environmentId, worker.workerThreadId) : null;
  const shell = useQuietThreadShell(ref);
  const [detailsTriggerContainer, setDetailsTriggerContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const detailsAnchor = useRef<HTMLDivElement>(null);
  const projectId = botChatProjectId(detail, chat);
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  const botWorkspace = useBotWorkspaceContext({ environmentId, thread: shell, projectId, detail });
  const resolve = useMessages();
  const { capability, provider, ceiling } = useBotTargetCapabilities(environmentId, detail).session(
    chat,
    worker,
  );
  const sendBlock =
    botMcpGatewaySendBlock(detail, resolve) ??
    (detail.bot.status === "archived"
      ? gt`Restore the Bot to continue chatting.`
      : detail.bot.status === "paused"
        ? gt`Resume the Bot to continue chatting.`
        : chat.status === "archived"
          ? gt`Restore this job chat from history to continue.`
          : capability !== "supported"
            ? botCapabilityMessage(resolve, capability, provider?.driver)
            : undefined);
  const modelSelection =
    shell?.modelSelection?.instanceId === worker.providerInstanceId &&
    shell.modelSelection.model === worker.model
      ? shell.modelSelection
      : { instanceId: worker.providerInstanceId, model: worker.model };
  return (
    <BotWorkbench
      panel={panel}
      scroll={false}
      context={
        <section className="grid gap-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              <T>Worker details</T>
            </h3>
            <BotStatusBadge status={worker.status} />
          </div>
          <BotFacts
            rows={[
              { id: "host", label: <T>Host</T>, value: host?.label ?? environmentId },
              {
                id: "access-scope",
                label: <T>Access Scope</T>,
                value: <BotAccessScopeBadge scope="workspace" />,
              },
              { id: "project", label: <T>Project</T>, value: project?.title ?? <T>Unknown</T> },
              ...(botWorkspace?.kind === "project"
                ? [
                    {
                      id: "worktree",
                      label: <T>Worktree</T>,
                      value: (
                        <code className="break-all">
                          {worker.worktreePath ?? <T>Not created</T>}
                        </code>
                      ),
                    },
                    {
                      id: "branch",
                      label: <T>Branch</T>,
                      value: worker.branch ?? <T>Not created</T>,
                    },
                  ]
                : []),
              { id: "origin-chat", label: <T>Origin chat</T>, value: chat.title },
              {
                id: "permission-ceiling",
                label: <T>Permission ceiling</T>,
                value: <BotPermissionLabel mode={ceiling} />,
              },
              {
                id: "model",
                label: <T>Model</T>,
                value: <BotModelDisplay environmentId={environmentId} selection={worker} />,
              },
            ]}
          />
          <p className="text-xs text-muted-foreground">
            <T>Taking over opens the same session with unchanged permissions.</T>
          </p>
          {capability !== "supported" && (
            <BotCapabilityAlert
              environmentId={environmentId}
              reason={capability}
              provider={provider}
            />
          )}
          {botWorkspace?.kind === "project" && worker.worktreePath && ref && (
            <Button size="sm" variant="outline" onClick={onWorktree}>
              <GitBranchIcon />
              <T>View worktree</T>
            </Button>
          )}
          <WorkerPullRequestLink url={worker.prUrl} />
          <WorkerStopButton environmentId={environmentId} worker={worker} />
        </section>
      }
      main={
        <>
          <div
            ref={detailsAnchor}
            className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 sm:px-5"
          >
            <Button size="sm" variant="ghost" onClick={onBack}>
              <ArrowLeftIcon />
              {gt`Back to ${{ bot: detail.bot.name }} / ${{ chat: chat.title }}`}
            </Button>
            <div className="flex items-center gap-2">
              <BotStatusBadge status={worker.status} />
              <div ref={setDetailsTriggerContainer} />
            </div>
          </div>
          <BotMcpRuntimeAlerts environmentId={environmentId} detail={detail} />
          {ref ? (
            <ThreadRouteView
              target={{ kind: "server", threadRef: ref }}
              workspace={{
                hideHeader: true,
                botWorkspace,
                detailsTriggerContainer,
                detailsAnchor,
                modelSelection,
                ...(sendBlock ? { sendBlock } : {}),
              }}
            />
          ) : (
            <div className="p-4 text-sm text-muted-foreground">
              <BotWaitingLabel reason={worker.waitingReason} />
              <p>
                <T>The Worker session is not available yet.</T>
              </p>
            </div>
          )}
        </>
      }
    />
  );
}
