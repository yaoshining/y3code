import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isBotBackingProjectId,
  type BotChat,
  type BotDetail,
  type BotSummary,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import {
  botBackingProjectIds,
  canRegenerateBotChatTitle,
  createBotBackingProjectCache,
  isOrdinaryProject,
} from "@t3tools/client-runtime/state/y3Bots";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { AsyncResult, Atom } from "effect/reactivity";

import {
  readProject,
  readProjects,
  readThreadShell,
  useProject,
  useProjects,
} from "../state/entities";
import { readArchivedThreadShell } from "../lib/archivedThreadsState";
import { useConnectedEnvironmentIds } from "../state/environments";
import { botWorkspaceGrant } from "./botWorkspaceContext";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  hasBotExecutionAuthority,
  isBotOriginatedThread,
} from "@t3tools/client-runtime/state/composer-dispatch";
import { y3Bots } from "./rpc";
import { environmentCatalog } from "../connection/catalog";
import { environmentPresentations } from "../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";

export { y3Bots };

const emptyAuthority = Atom.make(undefined);

export function useBotThreadAuthority(ref: ScopedThreadRef | null) {
  return useAtomValue(
    ref ? y3Bots.threadAuthority(ref.environmentId)(ref.threadId) : emptyAuthority,
  );
}

export function readBotThreadAuthority({ environmentId, threadId }: ScopedThreadRef) {
  return appAtomRegistry.get(y3Bots.threadAuthority(environmentId)(threadId));
}
type ThreadAuthorityMetadata = Pick<EnvironmentThreadShell, "source">;

function readThreadAuthorityMetadata(ref: ScopedThreadRef) {
  return readThreadShell(ref) ?? readArchivedThreadShell(ref);
}

export function readBotControlledThread(
  ref: ScopedThreadRef,
  thread?: ThreadAuthorityMetadata,
): boolean {
  return hasBotExecutionAuthority(
    ref.threadId,
    readBotThreadAuthority(ref)?.assignment != null ||
      thread?.source?.botAssigned === true ||
      readThreadAuthorityMetadata(ref)?.source?.botAssigned === true,
  );
}

export function readGenericThreadDeleteBlock(
  ref: ScopedThreadRef,
  thread?: ThreadAuthorityMetadata,
): "controlled" | "syncing" | null {
  if (readBotControlledThread(ref, thread)) return "controlled";
  const config = appAtomRegistry.get(environmentServerConfigsAtom).get(ref.environmentId);
  if (config == null) return "syncing";
  if (config.botsEnabled !== true) return null;
  const index = appAtomRegistry.get(y3Bots.index(ref.environmentId));
  return !AsyncResult.isSuccess(index) || index.waiting ? "syncing" : null;
}

const enabledHostsAtom = Atom.make((get) =>
  [...get(environmentServerConfigsAtom)].flatMap(([id, config]) =>
    config?.botsEnabled === true ? [id] : [],
  ),
);

const botsIndexAtom = Atom.make((get) => {
  const hosts = get(enabledHostsAtom);
  const bots: Array<{ environmentId: EnvironmentId; bot: BotSummary }> = [];
  const readyHosts = new Set<EnvironmentId>();
  for (const environmentId of hosts) {
    const result = get(y3Bots.index(environmentId));
    if (AsyncResult.isSuccess(result)) readyHosts.add(environmentId);
    const snapshot = AsyncResult.getOrElse(result, () => null);
    for (const bot of snapshot?.bots ?? []) bots.push({ environmentId, bot });
  }
  return { hosts, bots, readyHosts };
});

export function useBotsIndex() {
  return useAtomValue(botsIndexAtom);
}

const backingProjectCache = createBotBackingProjectCache(() => window.localStorage);
const backingProjectsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const previous = get.self<readonly ProjectId[]>();
    const cached =
      previous._tag === "Some" ? previous.value : backingProjectCache.read(environmentId);
    if (
      get(environmentPresentations.connectionPhaseAtom(environmentId)) !== "connected" ||
      get(serverEnvironment.configValueAtom(environmentId))?.botsEnabled !== true
    )
      return cached;
    // Archived Bots leave the live index but remain in the full list.
    const list = AsyncResult.getOrElse(get(y3Bots.list({ environmentId, input: {} })), () => null);
    const live = AsyncResult.getOrElse(get(y3Bots.index(environmentId)), () => null);
    const ids = botBackingProjectIds(cached, list, live);
    if (ids !== cached) backingProjectCache.write(environmentId, ids);
    return ids;
  }),
);

const backingProjectKeysAtom = Atom.make((get) => {
  const keys = new Set<string>();
  for (const environmentId of get(environmentCatalog.catalogValueAtom).entries.keys()) {
    for (const projectId of get(backingProjectsAtom(environmentId))) {
      keys.add(`${environmentId}:${projectId}`);
    }
  }
  const previous = get.self<ReadonlySet<string>>();
  return previous._tag === "Some" &&
    previous.value.size === keys.size &&
    [...keys].every((key) => previous.value.has(key))
    ? previous.value
    : keys;
});
export function useBotBackingProjectKeys() {
  return useAtomValue(backingProjectKeysAtom);
}

function botChatTitleProjectId(chat: BotChat, detail: BotDetail) {
  return chat.projectId ?? detail.bot.backingProjectId;
}

function botChatTitleWorkspaceAvailable(
  chat: BotChat,
  detail: BotDetail,
  summary: BotSummary | undefined,
  project: ReturnType<typeof readProject>,
) {
  if (!project || project.archivedAt != null) return false;
  if (project.id === (summary?.backingProjectId ?? detail.bot.backingProjectId)) return true;
  return (
    chat.projectId === project.id &&
    !project.isScratch &&
    !isBotBackingProjectId(project.id) &&
    botWorkspaceGrant(project.id, summary, detail) === "active"
  );
}

export function useCanRegenerateBotChatTitle(
  environmentId: EnvironmentId,
  chat: BotChat,
  detail: BotDetail,
  shellProjectId: ProjectId | undefined,
) {
  const connected = useConnectedEnvironmentIds().includes(environmentId);
  const summary = useAtomValue(y3Bots.index(environmentId), (result) =>
    AsyncResult.getOrElse(result, () => null)?.bots.find(({ id }) => id === detail.bot.id),
  );
  const projectId = botChatTitleProjectId(chat, detail);
  const project = useProject(projectId ? scopeProjectRef(environmentId, projectId) : null);
  return (
    canRegenerateBotChatTitle(chat, summary?.status ?? detail.bot.status, connected) &&
    (shellProjectId === undefined || shellProjectId === projectId) &&
    botChatTitleWorkspaceAvailable(chat, detail, summary, project)
  );
}

type TitleThread = Pick<
  EnvironmentThreadShell,
  "id" | "environmentId" | "projectId" | "deletedAt" | "archivedAt"
>;
const idleTitleAccess = Atom.make(true);
const threadTitleAccess = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((projectId: ProjectId) =>
    Atom.family((threadId: ThreadId) =>
      Atom.make((get) => {
        if (
          !isBotOriginatedThread(threadId) &&
          !isBotBackingProjectId(projectId) &&
          !get(backingProjectsAtom(environmentId)).includes(projectId)
        )
          return true;
        if (get(y3Bots.threadAuthority(environmentId)(threadId))?.assignment) return true;
        if (get(environmentPresentations.connectionPhaseAtom(environmentId)) !== "connected")
          return false;
        const index = get(y3Bots.index(environmentId));
        if (!AsyncResult.isSuccess(index)) return false;
        if (index.value.bots.some(({ homeChatId }) => `y3-bot-${homeChatId}` === threadId))
          return false;
        // Project Job Chats share ordinary projects. The live index narrows the candidates;
        // only a matching chat in Bot detail establishes ownership.
        for (const summary of index.value.bots) {
          if (summary.status !== "active") continue;
          if (isBotBackingProjectId(projectId) && summary.backingProjectId !== projectId) continue;
          if (
            summary.backingProjectId !== projectId &&
            (summary.authorizedProjectIds || summary.projectAuthorizations) &&
            botWorkspaceGrant(projectId, summary, undefined) !== "active"
          )
            continue;
          const result = get(y3Bots.get({ environmentId, input: { botId: summary.id } }));
          if (!AsyncResult.isSuccess(result)) continue;
          const detail = result.value;
          const chat = detail.chats.find((chat) => chat.threadId === threadId);
          if (!chat || botChatTitleProjectId(chat, detail) !== projectId) continue;
          if (!canRegenerateBotChatTitle(chat, summary.status, true)) return false;
          return { chat, detail, summary };
        }
        return false;
      }),
    ),
  ),
);

function titleAccessAtom(thread: TitleThread) {
  return threadTitleAccess(thread.environmentId)(thread.projectId)(thread.id);
}

export function useMountThreadTitleAccess(thread: TitleThread | null) {
  useAtomMount(thread ? titleAccessAtom(thread) : idleTitleAccess);
}

export function readCanRegenerateThreadTitle(thread: TitleThread) {
  const access = appAtomRegistry.get(titleAccessAtom(thread));
  if (typeof access === "boolean") return access;
  return (
    thread.deletedAt == null &&
    thread.archivedAt == null &&
    botChatTitleWorkspaceAvailable(
      access.chat,
      access.detail,
      access.summary,
      readProject(scopeProjectRef(thread.environmentId, thread.projectId)),
    )
  );
}

const writableHostsAtom = Atom.make(
  (get) => new Set(get(enabledHostsAtom).filter((id) => get(y3Bots.create.permissionAtom(id)))),
);
export function useBotWritableHosts() {
  return useAtomValue(writableHostsAtom);
}

export function useBotsEnabledHosts() {
  return useAtomValue(enabledHostsAtom);
}

// The index covers live grants and deletions; the full list also names archived backing projects.
const pendingBotProjectHostsAtom = Atom.make((get) => {
  const configs = get(environmentServerConfigsAtom);
  const { readyHosts } = get(botsIndexAtom);
  const pendingHosts = new Set<EnvironmentId>();
  for (const environmentId of enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))) {
    const config = configs.get(environmentId);
    if (
      config === undefined ||
      (config.botsEnabled === true &&
        (!readyHosts.has(environmentId) ||
          !AsyncResult.isSuccess(get(y3Bots.list({ environmentId, input: {} })))))
    ) {
      pendingHosts.add(environmentId);
    }
  }
  return pendingHosts;
});

function visibleProjects(
  projects: ReturnType<typeof readProjects>,
  keys: ReadonlySet<string>,
  pendingHosts: ReadonlySet<EnvironmentId>,
) {
  const visible = projects.filter((project) =>
    isOrdinaryProject(project.environmentId, project.id, keys, pendingHosts),
  );
  return visible.length === projects.length ? projects : visible;
}

export function canOpenNonBotProject({ environmentId, projectId }: ScopedProjectRef) {
  return isOrdinaryProject(
    environmentId,
    projectId,
    appAtomRegistry.get(backingProjectKeysAtom),
    appAtomRegistry.get(pendingBotProjectHostsAtom),
  );
}

export function readNonBotProjects() {
  return visibleProjects(
    readProjects(),
    appAtomRegistry.get(backingProjectKeysAtom),
    appAtomRegistry.get(pendingBotProjectHostsAtom),
  );
}

export function useNonBotProjects() {
  return visibleProjects(
    useProjects(),
    useBotBackingProjectKeys(),
    useAtomValue(pendingBotProjectHostsAtom),
  );
}

export function isNonBotThread(
  thread: { id: string; environmentId: EnvironmentId; projectId: ProjectId },
  keys: ReadonlySet<string>,
) {
  return (
    !isBotOriginatedThread(thread.id) && !keys.has(`${thread.environmentId}:${thread.projectId}`)
  );
}

export function useNonBotThreads<T extends Parameters<typeof isNonBotThread>[0]>(
  threads: ReadonlyArray<T>,
) {
  const keys = useBotBackingProjectKeys();
  return threads.filter((thread) => isNonBotThread(thread, keys));
}
