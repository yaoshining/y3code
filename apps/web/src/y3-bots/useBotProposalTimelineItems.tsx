import type { BotCreateProposal, BotThreadAssignment } from "@t3tools/contracts/y3Bots";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { ExtraTimelineItem } from "../components/chat/MessagesTimeline.logic";
import { useEnvironmentQueryData, useEnvironmentQueryRefresh } from "../state/query";
import { BotCreateProposalCard } from "./BotCreateProposalCard";
import { y3Bots } from "./rpc";
import {
  useAssignedBotAvatarTimelineItems,
  type BotAvatarTimelineItem,
} from "./useBotAvatarTimelineItems";
import { useRefreshBotProposals } from "./useRefreshBotProposals";

type ProposalMount = { root: HTMLElement; visible: boolean };

function createProposalMountStore() {
  let roots = new Map<string, ProposalMount>();
  const listeners = new Set<() => void>();
  function update(id: string, root: HTMLElement, visible: boolean) {
    if (roots.get(id)?.visible === visible) return;
    roots = new Map(roots).set(id, { root, visible });
    for (const listener of listeners) listener();
  }
  return {
    attach(id: string, host: HTMLElement) {
      const root = roots.get(id)?.root ?? host.ownerDocument.createElement("div");
      host.append(root);
      update(id, root, true);
      return () => {
        if (root.parentNode !== host) return;
        root.remove();
        update(id, root, false);
      };
    },
    getSnapshot: () => roots,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

type ProposalMountStore = ReturnType<typeof createProposalMountStore>;

function ProposalRow({
  id,
  name,
  store,
}: {
  id: string;
  name?: string;
  store: ProposalMountStore;
}) {
  const host = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Move the existing portal root, not its React state, into the virtual row.
  useLayoutEffect(() => {
    if (host.current) return store.attach(id, host.current);
  }, [id, store]);
  return <div ref={host} role={name === undefined ? undefined : "group"} aria-label={name} />;
}

function ProposalControllers({
  store,
  thread,
  proposals,
  avatars,
  refresh,
}: {
  store: ProposalMountStore;
  thread: ScopedThreadRef;
  proposals: ReadonlyMap<string, BotCreateProposal>;
  avatars: ReadonlyMap<string, BotAvatarTimelineItem>;
  refresh: () => void;
}) {
  const roots = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  // A visited proposal keeps its controller while its row is offscreen so neither
  // confirming a Bot nor regenerating an avatar depends on the virtual row's lifetime.
  return [...roots].map(([id, { root, visible }]) => {
    const proposal = proposals.get(id);
    if (proposal)
      return createPortal(
        <BotCreateProposalCard
          environmentId={thread.environmentId}
          visible={visible}
          proposal={proposal}
          onConflict={refresh}
        />,
        root,
        id,
      );
    const avatar = avatars.get(id);
    return avatar && createPortal(avatar.content, root, id);
  });
}

function hasAvatarMount(item: ExtraTimelineItem): item is BotAvatarTimelineItem {
  return "mountId" in item && typeof item.mountId === "string";
}

export function useBotProposalTimelineItems({
  thread,
  assignment,
  avatarItems,
  runRevision,
}: {
  thread: ScopedThreadRef | null;
  assignment: BotThreadAssignment | null;
  avatarItems?: readonly ExtraTimelineItem[] | undefined;
  runRevision: string | null;
}) {
  const assigned = useAssignedBotAvatarTimelineItems(
    avatarItems === undefined ? thread : null,
    assignment,
    runRevision,
  );
  const atom = y3Bots.listCreateProposals(
    thread
      ? {
          environmentId: thread.environmentId,
          input: { sourceThreadId: thread.threadId },
        }
      : null,
  );
  const records = useEnvironmentQueryData(atom);
  const { refresh } = useEnvironmentQueryRefresh(atom);
  const scope = thread ? JSON.stringify([thread.environmentId, thread.threadId]) : null;
  useRefreshBotProposals(scope && JSON.stringify([scope, runRevision]), refresh);
  const [store, setStore] = useState(() => ({ scope, mounts: createProposalMountStore() }));
  if (store.scope !== scope) setStore({ scope, mounts: createProposalMountStore() });
  const proposals = new Map<string, BotCreateProposal>();
  const avatars = new Map<string, BotAvatarTimelineItem>();
  const byId = new Map<string, ExtraTimelineItem>();
  if (thread) {
    for (const item of avatarItems ?? assigned) {
      if (byId.has(item.id)) continue;
      if (!hasAvatarMount(item)) {
        byId.set(item.id, item);
        continue;
      }
      avatars.set(item.mountId, item);
      byId.set(item.id, {
        id: item.id,
        createdAt: item.createdAt,
        content: <ProposalRow id={item.mountId} store={store.mounts} />,
      });
    }
    for (const proposal of records ?? []) {
      const id = `bot-create:${proposal.proposalId}`;
      if (proposal.sourceThreadId !== thread.threadId || byId.has(id)) continue;
      proposals.set(id, proposal);
      byId.set(id, {
        id,
        createdAt: proposal.createdAt,
        content: <ProposalRow id={id} name={proposal.name} store={store.mounts} />,
      });
    }
  } else {
    for (const item of avatarItems ?? []) if (!byId.has(item.id)) byId.set(item.id, item);
  }
  return {
    items: [...byId.values()],
    controllers: thread && (
      <ProposalControllers
        key={store.scope}
        store={store.mounts}
        thread={thread}
        proposals={proposals}
        avatars={avatars}
        refresh={refresh}
      />
    ),
  };
}
