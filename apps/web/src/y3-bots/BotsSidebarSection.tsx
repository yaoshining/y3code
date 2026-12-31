import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import type { BotRecord, BotSummary } from "@t3tools/contracts/y3Bots";
import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { useSidebarMobile } from "../components/ui/sidebar";
import { formatEnvironmentQueryError } from "../state/query";
import { T, Var, useGT, useMessages } from "gt-react";
import {
  ArchiveIcon,
  EllipsisIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  Settings2Icon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../components/ui/menu";
import { contextMenuSourceOf } from "../contextMenuSource";
import { attachSidebarTree } from "../lib/sidebarTree";
import { cn } from "../lib/utils";
import { readLocalApi } from "../localApi";
import { useConnectedEnvironmentIds, useEnvironmentIdentities } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useAtomCommand } from "../state/use-atom-command";
import { BotAvatar } from "./BotAvatar";
import { BotDialog, BotTime, useBotGatewayAvailable, useBotProviders } from "./BotControls";
import { BotRolePresetsDialog } from "./BotRolePresetsDialog";
import { BotStatusBadge } from "./BotStatusAlerts";
import {
  botActivationCapability,
  botCapabilityMessage,
  botDisplayStatus,
  type BotCapabilityFailure,
} from "./botCapability";
import { CreateBotDialogHost, openCreateBot } from "./CreateBotDialog";
import { DeleteBotDialog } from "./DeleteBotDialog";
import { BotDeletionReportsButton } from "./BotDeletionReports";
import { useBotsIndex, useBotWritableHosts, y3Bots } from "./state";

const botActionIcons = {
  settings: Settings2Icon,
  pause: PauseIcon,
  resume: PlayIcon,
  archive: ArchiveIcon,
  restore: RotateCcwIcon,
  delete: Trash2Icon,
};

type BotActionId = keyof typeof botActionIcons;

function useBotActions({
  environmentId,
  bot,
  capabilityReason,
  onSettings,
  onDelete,
}: {
  environmentId: EnvironmentId;
  bot: BotRecord;
  capabilityReason?: BotCapabilityFailure | undefined;
  onSettings: () => void;
  onDelete: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const providers = useBotProviders(environmentId);
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const activation = botActivationCapability(providers, bot, gatewayAvailable, capabilityReason);
  const blocked =
    activation === "supported"
      ? undefined
      : botCapabilityMessage(
          resolve,
          activation,
          providers.find(
            ({ instanceId }) => instanceId === bot.defaultModelSelection.providerInstanceId,
          )?.driver,
        );
  const pause = useAtomCommand(y3Bots.pause);
  const resume = useAtomCommand(y3Bots.resume);
  const archive = useAtomCommand(y3Bots.archive);
  const restore = useAtomCommand(y3Bots.restore);
  const canPause = useAtomValue(y3Bots.pause.permissionAtom(environmentId));
  const canResume = useAtomValue(y3Bots.resume.permissionAtom(environmentId));
  const canArchive = useAtomValue(y3Bots.archive.permissionAtom(environmentId));
  const canRestore = useAtomValue(y3Bots.restore.permissionAtom(environmentId));
  const canDelete = useAtomValue(y3Bots.delete.permissionAtom(environmentId));
  const target = { environmentId, input: { botId: bot.id } };
  const items: ContextMenuItem<BotActionId>[] = [{ id: "settings", label: gt`Bot settings` }];
  if (bot.status === "active") {
    items.push({ id: "pause", label: gt`Pause Bot`, disabled: !canPause });
  } else if (bot.status === "paused") {
    items.push({
      id: "resume",
      label: gt`Resume Bot`,
      disabled: !canResume || blocked !== undefined,
    });
  }
  if (bot.status === "archived") {
    items.push({
      id: "restore",
      label: gt`Restore Bot`,
      disabled: !canRestore || blocked !== undefined,
    });
  } else {
    items.push({ id: "archive", label: gt`Archive Bot`, disabled: !canArchive });
  }
  items.push({
    id: "delete",
    label: gt`Delete Bot`,
    destructive: true,
    separatorBefore: true,
    disabled: !canDelete,
  });

  function run(id: BotActionId) {
    const item = items.find((item) => item.id === id);
    if (!item || item.disabled) return;
    switch (id) {
      case "settings":
        return onSettings();
      case "pause":
        return void pause(target);
      case "resume":
        return void resume(target);
      case "archive":
        return void archive(target);
      case "restore":
        return void restore(target);
      case "delete":
        return onDelete();
    }
  }
  return { items, run, blocked };
}

export function BotMenu(props: Parameters<typeof useBotActions>[0]) {
  const gt = useGT();
  const { items, run, blocked } = useBotActions(props);
  const deleteItem = items.at(-1);
  return (
    <Menu>
      <MenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={gt`Bot actions`} />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {items.slice(0, -1).map(({ id, label, disabled }) => {
          const Icon = botActionIcons[id];
          return (
            <MenuItem
              key={id}
              disabled={disabled ?? false}
              title={id === "resume" || id === "restore" ? blocked : undefined}
              onClick={() => run(id)}
            >
              <Icon />
              {label}
            </MenuItem>
          );
        })}
        {props.bot.status !== "active" && blocked && (
          <div className="max-w-64 px-2 py-1 text-xs text-muted-foreground">{blocked}</div>
        )}
        <MenuSeparator />
        {deleteItem && (
          <MenuItem
            variant="destructive"
            disabled={deleteItem.disabled ?? false}
            onClick={() => run("delete")}
          >
            <Trash2Icon />
            {deleteItem.label}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}

export function BotsSidebarSection({
  excludedEnvironmentIds,
}: {
  excludedEnvironmentIds: ReadonlySet<EnvironmentId>;
}) {
  const gt = useGT();
  const { hosts, bots, readyHosts } = useBotsIndex();
  const connected = useConnectedEnvironmentIds();
  const [expanded, setExpanded] = useState(true);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [rolesOpen, setRolesOpen] = useState(false);
  const visibleHosts = hosts.filter((id) => !excludedEnvironmentIds.has(id));
  const writableHosts = useBotWritableHosts();
  const canCreate = visibleHosts.some((id) => writableHosts.has(id));
  const visibleBots = bots
    .filter(
      ({ environmentId, bot }) => visibleHosts.includes(environmentId) && bot.status !== "archived",
    )
    .toSorted((a, b) =>
      (b.bot.latestActivityAt ?? b.bot.createdAt).localeCompare(
        a.bot.latestActivityAt ?? a.bot.createdAt,
      ),
    );
  if (hosts.length === 0) return null;
  return (
    <>
      <CreateBotDialogHost />
      {visibleHosts.length > 0 && (
        <section className="mx-2 mb-2 border-b border-sidebar-border/60 pb-2" aria-label={gt`Bots`}>
          <div className="flex items-center gap-0.5">
            <div className="min-w-0 flex-1">
              <CollapsibleSectionHeader expanded={expanded} onClick={() => setExpanded(!expanded)}>
                <T>Bots</T>
              </CollapsibleSectionHeader>
            </div>
            <Menu>
              <MenuTrigger
                render={<Button size="icon-sm" variant="ghost" aria-label={gt`Bots menu`} />}
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem onClick={() => setRolesOpen(true)}>
                  <Settings2Icon />
                  <T>Manage role presets</T>
                </MenuItem>
                <MenuItem onClick={() => setArchivedOpen(true)}>
                  <ArchiveIcon />
                  <T>Archived Bots</T>
                </MenuItem>
              </MenuPopup>
            </Menu>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`New Bot`}
              disabled={!canCreate}
              onClick={() => openCreateBot(visibleHosts.length === 1 ? visibleHosts[0] : null)}
            >
              <PlusIcon />
            </Button>
          </div>
          {expanded && (
            <ul ref={attachSidebarTree} className="grid gap-1">
              {visibleBots.map(({ environmentId, bot }) => (
                <BotRow
                  key={`${environmentId}:${bot.id}`}
                  bot={bot}
                  environmentId={environmentId}
                  offline={!connected.includes(environmentId)}
                />
              ))}
              {visibleHosts.map((environmentId) => (
                <BotIndexError key={environmentId} environmentId={environmentId} />
              ))}
              {visibleBots.length === 0 && visibleHosts.every((id) => readyHosts.has(id)) && (
                <li className="px-2 py-1.5 text-xs text-sidebar-muted-foreground">
                  <T>No active Bots</T>
                </li>
              )}
            </ul>
          )}
        </section>
      )}
      {rolesOpen && visibleHosts[0] && (
        <BotRolePresetsDialog
          environmentId={visibleHosts[0]}
          hosts={visibleHosts}
          onClose={() => setRolesOpen(false)}
        />
      )}
      {archivedOpen && (
        <BotDialog
          title={<T>Archived Bots</T>}
          description={
            <T>Restore a Bot to bring it back to the sidebar. Missed schedules are not replayed.</T>
          }
          onClose={() => setArchivedOpen(false)}
        >
          {visibleHosts.map((id) => (
            <div key={id} className="grid gap-2">
              <ArchivedHost environmentId={id} onOpen={() => setArchivedOpen(false)} />
              <BotDeletionReportsButton environmentId={id} onOpen={() => setArchivedOpen(false)} />
            </div>
          ))}
        </BotDialog>
      )}
    </>
  );
}

function BotIndexError({ environmentId }: { environmentId: EnvironmentId }) {
  const m = useMessages();
  const result = useAtomValue(y3Bots.index(environmentId));
  const label =
    useEnvironmentIdentities().find((host) => host.environmentId === environmentId)?.label ??
    environmentId;
  if (!AsyncResult.isFailure(result) || result.waiting) return null;
  return (
    <li
      role="alert"
      className="flex items-center justify-between gap-1 px-2 text-xs text-sidebar-muted-foreground"
    >
      <span className="min-w-0 break-words">
        <T>
          Could not load Bots on <Var>{label}</Var>.
        </T>
        <span className="block">{formatEnvironmentQueryError(result.cause, m)}</span>
      </span>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => y3Bots.retryIndex(environmentId, appAtomRegistry)}
      >
        <T>Retry</T>
      </Button>
    </li>
  );
}

function BotRow({
  bot,
  environmentId,
  offline,
}: {
  bot: BotSummary;
  environmentId: EnvironmentId;
  offline: boolean;
}) {
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const selected = useRouterState({
    select: (state) =>
      state.matches.some(
        (match) =>
          match.routeId === "/_chat/bots/$environmentId/$botId" &&
          match.params.environmentId === environmentId &&
          "botId" in match.params &&
          match.params.botId === bot.id,
      ),
  });
  const [deleteOpen, setDeleteOpen] = useState(false);
  const params = { botId: bot.id, environmentId };
  const status = botDisplayStatus(offline ? "offline" : bot.runState, bot.capabilityReason);
  const { items, run } = useBotActions({
    environmentId,
    bot,
    capabilityReason: bot.capabilityReason,
    onSettings: () => {
      if (isMobile) setOpenMobile(false);
      void navigate({ to: "/bots/$environmentId/$botId", params, search: { tab: "settings" } });
    },
    onDelete: () => setDeleteOpen(true),
  });
  return (
    <li
      className={cn(
        "relative min-w-0 rounded-lg border border-transparent",
        selected
          ? "border-sidebar-border bg-sidebar-row-selected before:absolute before:inset-y-2 before:start-0 before:w-0.5 before:rounded-full before:bg-primary"
          : "hover:bg-sidebar-row-hover",
      )}
    >
      <Link
        to="/bots/$environmentId/$botId"
        params={params}
        search={{}}
        aria-current={selected ? "page" : undefined}
        data-sidebar-row={`bot:${environmentId}:${bot.id}`}
        onContextMenu={async (event) => {
          event.preventDefault();
          const api = readLocalApi();
          if (!api) return;
          const position = { x: event.clientX, y: event.clientY };
          const source = contextMenuSourceOf(event);
          const clicked = await settlePromise(() => api.contextMenu.show(items, position, source));
          if (clicked._tag === "Success" && clicked.value) run(clicked.value);
        }}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
        }}
        className="flex min-h-14 min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <BotAvatar
          avatar={bot.avatar}
          environmentId={environmentId}
          botId={bot.id}
          unread={bot.unreadCount > 0}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="truncate text-sm font-semibold">{bot.name}</span>
            <div className="shrink-0">
              {status === "idle" ? (
                <span className="text-3xs text-sidebar-muted-foreground">
                  <BotTime value={bot.latestActivityAt} relative />
                </span>
              ) : (
                <BotStatusBadge status={status} />
              )}
            </div>
          </div>
          <p className="truncate text-xs text-sidebar-muted-foreground">
            {bot.latestMessagePreview ?? bot.role}
          </p>
        </div>
      </Link>
      {deleteOpen && (
        <DeleteBotDialog
          environmentId={environmentId}
          bot={bot}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => {
            if (selected) void navigate({ to: "/" });
          }}
        />
      )}
    </li>
  );
}

function ArchivedHost({
  environmentId,
  onOpen,
}: {
  environmentId: EnvironmentId;
  onOpen: () => void;
}) {
  const hosts = useEnvironmentIdentities();
  const resolve = useMessages();
  const providers = useBotProviders(environmentId);
  const gatewayAvailable = useBotGatewayAvailable(environmentId);
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const list = useEnvironmentQuery(y3Bots.list({ environmentId, input: {} }));
  const canRead = useAtomValue(y3Bots.canReadAtom(environmentId));
  const restore = useAtomCommand(y3Bots.restore);
  const permitted = useAtomValue(y3Bots.restore.permissionAtom(environmentId));
  const bots = list.data?.bots.filter((bot) => bot.status === "archived") ?? [];
  return (
    <section className="grid gap-2">
      <h3 className="text-xs font-medium text-muted-foreground">
        {hosts.find((host) => host.environmentId === environmentId)?.label ?? environmentId}
      </h3>
      {!canRead ? (
        <p className="text-sm text-muted-foreground">
          <T>This connection needs permission to read Bot sessions.</T>
        </p>
      ) : list.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {list.error}
        </p>
      ) : list.data === null ? (
        <p className="text-sm text-muted-foreground">
          <T>Loading Bots…</T>
        </p>
      ) : bots.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>No archived Bots</T>
        </p>
      ) : (
        bots.map((bot) => {
          const activation = botActivationCapability(
            providers,
            bot,
            gatewayAvailable,
            bot.capabilityReason,
          );
          const blocked =
            activation === "supported"
              ? undefined
              : botCapabilityMessage(
                  resolve,
                  activation,
                  providers.find(
                    ({ instanceId }) => instanceId === bot.defaultModelSelection.providerInstanceId,
                  )?.driver,
                );
          return (
            <div key={bot.id} className="grid gap-2 rounded-lg border p-2">
              <div className="flex flex-wrap items-center gap-2">
                <BotAvatar avatar={bot.avatar} environmentId={environmentId} botId={bot.id} />
                <div className="min-w-0 flex-1 truncate font-medium">{bot.name}</div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onOpen();
                    if (isMobile) setOpenMobile(false);
                    void navigate({
                      to: "/bots/$environmentId/$botId",
                      params: { environmentId, botId: bot.id },
                      search: { tab: "settings" },
                    });
                  }}
                >
                  <T>Open Bot</T>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!permitted || blocked !== undefined}
                  title={blocked}
                  onClick={() => void restore({ environmentId, input: { botId: bot.id } })}
                >
                  <RotateCcwIcon />
                  <T>Restore</T>
                </Button>
              </div>
              {blocked && <p className="text-xs text-muted-foreground">{blocked}</p>}
            </div>
          );
        })
      )}
    </section>
  );
}
