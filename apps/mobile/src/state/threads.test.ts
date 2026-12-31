import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { appAtomRegistry } from "./atom-registry";
import { pendingThreadCreationOutcomesAtom } from "./pending-thread-creation";
import { threadOutboxManager } from "./thread-outbox";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import {
  startOpeningEnvironmentThread,
  composerThreadSourceAtom,
  isBotComposerThread,
} from "./threads";
import * as Atom from "effect/reactivity/Atom";

const loads = vi.hoisted(() => [] as string[]);
const shellAtom = Atom.make<unknown | null>(null);
const detailAtom = Atom.make<unknown | null>(null);

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("./shell", () => ({ environmentShell: {} }));
vi.mock("@t3tools/client-runtime/state/threads", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const stateAtom = Atom.family((key: string) =>
    Atom.make(() => {
      loads.push(key);
      return null;
    }),
  );
  return {
    ...(await importOriginal<object>()),
    createThreadFamilyAtoms: () => ({}),
    createOlderSettledThreadAtoms: () => ({}),
    createThreadEnvironmentAtoms: () => ({}),
    createEnvironmentThreadDetailAtoms: () => ({ quietThreadAtom: () => detailAtom }),
    createEnvironmentThreadShellAtoms: () => ({ threadShellAtom: () => shellAtom }),
    createEnvironmentThreadStateAtoms: () => ({
      stateAtom: (environmentId: string, threadId: string) =>
        stateAtom(`${environmentId}:${threadId}`),
    }),
  };
});

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const threadKey = `${environmentId}:${threadId}`;
const creation: QueuedThreadMessage = {
  environmentId,
  threadId,
  messageId: MessageId.make("message-1"),
  commandId: CommandId.make("command-1"),
  text: "Fix the flaky login test",
  attachments: [],
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
  creation: {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "local",
    branch: "main",
    worktreePath: null,
  },
  createdAt: "2026-08-24T12:00:00.000Z",
};

it("reads Bot model authority from detail when an assigned ordinary thread has no shell row", () => {
  const ref = { environmentId, threadId };
  const assigned = {
    modelSelection: creation.modelSelection,
    botAssigned: true,
    authorityEpoch: 2,
  };
  appAtomRegistry.set(detailAtom, { projection: { thread: assigned } });
  expect(appAtomRegistry.get(composerThreadSourceAtom(ref))).toBe(assigned);
  expect(isBotComposerThread(ref)).toBe(true);
  appAtomRegistry.set(shellAtom, { ...assigned, botAssigned: false, authorityEpoch: 3 });
  expect(isBotComposerThread(ref)).toBe(false);
  appAtomRegistry.set(shellAtom, null);
  appAtomRegistry.set(detailAtom, null);
});

describe("startOpeningEnvironmentThread", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
    loads.length = 0;
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
  });

  it("waits for a queued thread creation to be delivered before loading the thread", () => {
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {
      [threadKey]: [creation],
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([]);

    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {
      [threadKey]: { kind: "delivered", message: creation },
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([threadKey]);
  });

  it("loads threads without a pending creation", () => {
    const { creation: _creation, ...followUp } = creation;
    const withFollowUpId = ThreadId.make("thread-with-follow-up");
    const withFollowUpKey = `${environmentId}:${withFollowUpId}`;
    const otherThreadId = ThreadId.make("thread-without-follow-up");
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {
      [withFollowUpKey]: [{ ...followUp, threadId: withFollowUpId }],
    });
    startOpeningEnvironmentThread(environmentId, withFollowUpId);
    startOpeningEnvironmentThread(environmentId, otherThreadId);
    expect(loads).toEqual([withFollowUpKey, `${environmentId}:${otherThreadId}`]);
  });
});
