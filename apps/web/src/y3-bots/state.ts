import { useAtomValue } from "@effect/atom-react";
import {
  type BotSummary,
  type EnvironmentId,
  type ProjectId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { createY3BotsEnvironmentAtoms } from "@t3tools/client-runtime/state/y3Bots";
import { AsyncResult, Atom } from "effect/reactivity";

import { readProjects, useProjects } from "../state/entities";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { isBotOwnedThread } from "@t3tools/client-runtime/state/composer-dispatch";
import { connectionAtomRuntime } from "../connection/runtime";
import { environmentServerConfigsAtom, serverEnvironment } from "../state/server";

export const y3Bots = createY3BotsEnvironmentAtoms(
  connectionAtomRuntime,
  serverEnvironment.configValueAtom,
);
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

const backingProjectKeysAtom = Atom.make((get) => {
  const keys = new Set<string>();
  for (const environmentId of get(enabledHostsAtom)) {
    // Archived Bots have left the live index, but still own their backing projects.
    const records = AsyncResult.getOrElse(
      get(y3Bots.list({ environmentId, input: {} })),
      () => null,
    );
    const live = AsyncResult.getOrElse(get(y3Bots.index(environmentId)), () => null);
    for (const bot of [...(records?.bots ?? []), ...(live?.bots ?? [])]) {
      if (bot.backingProjectId !== undefined) keys.add(`${environmentId}:${bot.backingProjectId}`);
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

const pendingBotProjectHostsAtom = Atom.make(
  (get) =>
    new Set(
      get(enabledHostsAtom).filter(
        (environmentId) =>
          get(y3Bots.canReadAtom(environmentId)) &&
          AsyncResult.isInitial(get(y3Bots.list({ environmentId, input: {} }))),
      ),
    ),
);

function visibleProjects(
  projects: ReturnType<typeof readProjects>,
  keys: ReadonlySet<string>,
  pendingHosts: ReadonlySet<EnvironmentId>,
) {
  return keys.size === 0 && pendingHosts.size === 0
    ? projects
    : projects.filter(
        (project) =>
          !pendingHosts.has(project.environmentId) &&
          !keys.has(`${project.environmentId}:${project.id}`),
      );
}

export function isBotBackingProject({ environmentId, projectId }: ScopedProjectRef) {
  return appAtomRegistry.get(backingProjectKeysAtom).has(`${environmentId}:${projectId}`);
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
  return !isBotOwnedThread(thread.id) && !keys.has(`${thread.environmentId}:${thread.projectId}`);
}

export function useNonBotThreads<T extends Parameters<typeof isNonBotThread>[0]>(
  threads: ReadonlyArray<T>,
) {
  const keys = useBotBackingProjectKeys();
  return threads.filter((thread) => isNonBotThread(thread, keys));
}
