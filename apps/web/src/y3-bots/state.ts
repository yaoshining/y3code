import { useAtomValue } from "@effect/atom-react";
import {
  type BotSummary,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  botBackingProjectIds,
  createBotBackingProjectCache,
  isOrdinaryProject,
} from "@t3tools/client-runtime/state/y3Bots";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { AsyncResult, Atom } from "effect/reactivity";

import { readProjects, useProjects } from "../state/entities";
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
export function readBotControlledThread(ref: ScopedThreadRef): boolean {
  return hasBotExecutionAuthority(ref.threadId, readBotThreadAuthority(ref)?.assignment != null);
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
