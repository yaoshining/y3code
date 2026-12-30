import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  isBotBackingProjectId,
  type BotChat,
  type BotDetail,
  type BotId,
  type BotSummary,
  type ContextMenuItem,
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
import { awaitAtomResult } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg, type M } from "gt-react";
import { environmentThreadShells } from "../state/threads";
import { environmentSession, sessionHasScope } from "../state/session";
import { unassignFirstLabel } from "../lib/chatThreadActions";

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
const directJobCandidates = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((projectId: ProjectId) =>
    Atom.make((get) => {
      const index = AsyncResult.getOrElse(get(y3Bots.index(environmentId)), () => null);
      if (!index) return null;
      const ids = index.bots
        .filter(
          (bot) =>
            bot.hostEnvironmentId === environmentId &&
            (isBotBackingProjectId(projectId)
              ? bot.backingProjectId === projectId
              : (bot.authorizedProjectIds?.includes(projectId) ??
                bot.projectAuthorizations?.some(
                  (grant) => grant.projectId === projectId && grant.revokedAt === undefined,
                ) ??
                bot.projectId === projectId)),
        )
        .map(({ id }) => id)
        .sort();
      const previous = Option.getOrUndefined(get.self<readonly BotId[] | null>());
      return previous?.length === ids.length && ids.every((id, i) => id === previous[i])
        ? previous
        : ids;
    }),
  ),
);

const directJobSession = Atom.family((environmentId: EnvironmentId) =>
  Atom.family((projectId: ProjectId) =>
    Atom.family((threadId: ThreadId) => {
      const detail = (botId: BotId) => y3Bots.get({ environmentId, input: { botId } });
      const ownsJob = (bot: BotDetail) =>
        bot.chats.some((chat) => chat.kind === "job" && chat.threadId === threadId);
      // A project can be shared by several Bots. Probe its candidates once, then watch only the owner.
      const owner = Atom.make((get) => {
        const candidates = get(directJobCandidates(environmentId)(projectId));
        const registry = get.registry;
        return Effect.gen(function* () {
          for (const botId of candidates ?? []) {
            const result = yield* Effect.option(awaitAtomResult(registry, detail(botId)));
            if (Option.isSome(result) && ownsJob(result.value)) return botId;
          }
          return null;
        });
      });
      return Atom.make((get) => {
        const botId = AsyncResult.getOrElse(get(owner), () => null);
        if (!botId) return null;
        const result = get(detail(botId));
        if (!AsyncResult.isSuccess(result) || !ownsJob(result.value)) return null;
        const job = result.value.jobSessions?.find((job) => job.threadId === threadId);
        return job && { job, detail: result.value };
      });
    }),
  ),
);

export function useDirectBotJob(ref: ScopedThreadRef | null, projectId: ProjectId | undefined) {
  const isJobCandidate =
    ref !== null &&
    isBotOriginatedThread(ref.threadId) &&
    !ref.threadId.startsWith("y3-bot-worker-");
  const result = useAtomValue(
    isJobCandidate && projectId !== undefined
      ? directJobSession(ref.environmentId)(projectId)(ref.threadId)
      : emptyAuthority,
  );
  return isJobCandidate && projectId === undefined ? null : result;
}

export function useBotHomeForThread(ref: ScopedThreadRef | null) {
  return useAtomValue(ref ? y3Bots.homeForThread(ref.environmentId)(ref.threadId) : emptyAuthority);
}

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

type GenericThreadDeleteBlock = "bot-chat" | "assigned" | "syncing" | "error";
const emptyDeleteBlock = Atom.make(null);
const deleteBlockByHost = Atom.family((environmentId: EnvironmentId) => {
  const readiness = Atom.make((get): "syncing" | "error" | null => {
    const config = get(environmentServerConfigsAtom).get(environmentId);
    if (config != null && config.botsEnabled !== true) return null;
    if (get(environmentPresentations.connectionPhaseAtom(environmentId)) !== "connected")
      return "syncing";
    if (config == null) return "syncing";
    return get(y3Bots.deleteIndexReadiness(environmentId));
  });
  return Atom.family((threadId: ThreadId) =>
    Atom.make((get): GenericThreadDeleteBlock | null => {
      if (isBotOriginatedThread(threadId)) return "bot-chat";
      const ref = { environmentId, threadId };
      if (
        get(environmentThreadShells.threadShellAtom(ref))?.source?.botAssigned === true ||
        get(y3Bots.threadAuthority(environmentId)(threadId))?.assignment != null
      )
        return "assigned";
      return get(readiness);
    }),
  );
});

function genericThreadDeleteBlockAtom(ref: ScopedThreadRef) {
  return deleteBlockByHost(ref.environmentId)(ref.threadId);
}

function withShellDeleteEvidence(
  block: GenericThreadDeleteBlock | null,
  thread?: ThreadAuthorityMetadata | null,
): GenericThreadDeleteBlock | null {
  return block !== "bot-chat" && thread?.source?.botAssigned === true ? "assigned" : block;
}

export function useGenericThreadDeleteBlock(
  ref: ScopedThreadRef | null,
  thread?: ThreadAuthorityMetadata | null,
) {
  const block = useAtomValue(ref ? genericThreadDeleteBlockAtom(ref) : emptyDeleteBlock);
  return withShellDeleteEvidence(block, thread);
}

export function readGenericThreadDeleteBlock(
  ref: ScopedThreadRef,
  thread?: ThreadAuthorityMetadata,
) {
  const current = readThreadShell(ref);
  return withShellDeleteEvidence(
    withShellDeleteEvidence(appAtomRegistry.get(genericThreadDeleteBlockAtom(ref)), current),
    thread ?? (current === null ? readArchivedThreadShell(ref) : null),
  );
}

const operatePermissionAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.map(environmentSession.sessionStateAtom(environmentId), (result) =>
    sessionHasScope(result, AuthOrchestrationOperateScope),
  ),
);

export function subscribeGenericThreadDeleteBlock(
  refs: readonly ScopedThreadRef[],
  refresh: () => void,
) {
  const unsubscribes = refs.map((ref) =>
    appAtomRegistry.subscribe(genericThreadDeleteBlockAtom(ref), refresh),
  );
  for (const environmentId of new Set(refs.map((ref) => ref.environmentId))) {
    unsubscribes.push(appAtomRegistry.subscribe(operatePermissionAtom(environmentId), refresh));
  }
  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}

export const retryBotDeleteCheckLabel = msg("Retry Bot assignment check");

export function retryBotDeleteCheck(environmentId: EnvironmentId) {
  y3Bots.retryIndex(environmentId, appAtomRegistry);
}

export function genericThreadDeleteBlockLabel(block: GenericThreadDeleteBlock, m: M) {
  switch (block) {
    case "assigned":
      return m(unassignFirstLabel);
    case "bot-chat":
      return m(msg("Manage Bot Chats from the Bot workspace."));
    case "syncing":
      return m(msg("Checking Bot assignment…"));
    case "error":
      return m(msg("Could not check Bot assignment. Retry the check."));
  }
}

export function applyGenericThreadDeletePolicy<T extends string>(
  items: readonly ContextMenuItem<T>[],
  block: GenericThreadDeleteBlock | null,
  m: M,
  hideAssigned = true,
): ContextMenuItem<T | "retry-bot-delete-check">[] {
  return items.flatMap((item): ContextMenuItem<T | "retry-bot-delete-check">[] => {
    if (item.id !== "delete" || block === null) return [item];
    if (hideAssigned && (block === "bot-chat" || block === "assigned")) return [];
    return [
      { ...item, disabled: true, detail: genericThreadDeleteBlockLabel(block, m) },
      ...(block === "error"
        ? [{ id: "retry-bot-delete-check" as const, label: m(retryBotDeleteCheckLabel) }]
        : []),
    ];
  });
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
