import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import {
  BotChatId,
  BotWorkerId,
  Y3BotsError,
  Y3_BOTS_WS_METHODS as methods,
  type BotAssignThreadInput,
  type BotDetail,
  type BotEligiblePreview,
  type BotIndexEvent,
  type BotSummary,
  type BotThreadAuthority,
  type BotListEligibleBotsResult,
  type BotMarkChatReadInput,
  type BotWorker,
  type BotTransferThreadInput,
  type BotUnassignThreadInput,
} from "@t3tools/contracts/y3Bots";
import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  MessageId,
  NodeId,
  ProviderSessionId,
  ProviderThreadId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts/orchestrationV2";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent, type Locator } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { useComposerDraftStore } from "~/composerDraftStore";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  publishFakeThread,
  setFakeBotsEnabled,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Replace only the transport; the router, sidebar, composer, and Bot index are real.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-03-05T00:00:00.000Z";
const baseThread = threadWithHistory("project-assignment", 1);
const thread: ReturnType<typeof threadWithHistory> = {
  ...baseThread,
  providerThreads: [
    {
      id: ProviderThreadId.make("conversation"),
      driver: ProviderDriverKind.make("codex"),
      providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
      providerSessionId: ProviderSessionId.make("session"),
      appThreadId: baseThread.id,
      ownerNodeId: null,
      nativeThreadRef: null,
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: 1,
      lastRunOrdinal: 1,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: [],
      contextUsage: null,
      nativeMetadata: null,
      goal: null,
      createdAt: DateTime.makeUnsafe(at),
      updatedAt: DateTime.makeUnsafe(at),
    },
  ],
  checkpoints: [
    {
      id: CheckpointId.make("base"),
      threadId: baseThread.id,
      scopeId: CheckpointScopeId.make("base"),
      runId: null,
      nodeId: NodeId.make("base"),
      parentCheckpointId: null,
      ordinalWithinScope: 0,
      appRunOrdinal: null,
      ref: CheckpointRef.make("base"),
      status: "ready",
      files: [],
      capturedAt: DateTime.makeUnsafe(at),
    },
  ],
};
const workerThread = threadWithHistory("y3-bot-assignment-worker", 0);
const requestId = RuntimeRequestId.make("fixture-approval");
const approval = {
  id: requestId,
  nodeId: NodeId.make("node"),
  providerTurnId: null,
  nativeRequestRef: null,
  kind: "file-change",
  status: "pending",
  responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
  createdAt: DateTime.makeUnsafe(at),
  resolvedAt: null,
} as const;
const modelVisible = () =>
  document.querySelector('[data-chat-provider-model-picker="true"]') !== null;
const editor = page.getByTestId("composer-editor");
const threadRef = scopeThreadRef(ENVIRONMENT_ID, thread.id);
const path = `/${ENVIRONMENT_ID}/${thread.id}`;
const row = page.getByRole("button", { name: /^Thread project-assignment/ }).first();
const header = page.getByRole("button", { name: `Thread actions for ${thread.title}` });
const frozenModelSelection = {
  providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
  model: CODEX_PROVIDER.models[0]!.slug,
};

function makeBot(name: string): BotSummary {
  return {
    id: BotId.make(name),
    name,
    avatar: DEFAULT_BOT_AVATAR,
    role: "Reviewer",
    status: "active",
    hostEnvironmentId: ENVIRONMENT_ID,
    workspaceMode: "isolated",
    homeChatId: BotChatId.make(`${name}-home`),
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
    defaultModelSelection: frozenModelSelection,
    permissionCeiling: "read-only",
    enabledSkills: [],
    enabledMcpServers: [],
    authVersion: 0,
    createdAt: at,
    updatedAt: at,
    latestMessagePreview: null,
    latestActivityAt: null,
    unreadCount: 0,
    needsYouCount: 0,
    activeRunCount: 0,
    runState: "idle",
  };
}
const atlas = makeBot("Atlas");
const echo = makeBot("Echo");

async function openApp(
  stack: AsyncDisposableStack,
  options: {
    enabled?: boolean | "legacy";
    home?: boolean;
    worker?: boolean;
    avatarHistory?: boolean;
  } = {},
) {
  const viewport = [window.innerWidth, window.innerHeight] as const;
  stack.defer(() => page.viewport(...viewport));
  await page.viewport(1250, 860);
  const home = threadWithHistory("y3-bot-atlas-home", 0);
  stack.use(
    installFakeEnvironment(
      [thread, home, ...(options.worker ? [{ ...workerThread, runtimeRequests: [approval] }] : [])],
      {
        ...(options.enabled === "legacy" ? {} : { botsEnabled: options.enabled ?? true }),
        acceptCommands: true,
        providers: [
          {
            ...CODEX_PROVIDER,
            models: CODEX_PROVIDER.models.map((model) => ({
              ...model,
              capabilities: {
                optionDescriptors: [
                  {
                    id: "reasoningEffort",
                    type: "select",
                    label: "Reasoning effort",
                    currentValue: "medium",
                    options: ["low", "medium", "high"].map((id) => ({ id, label: id })),
                  },
                ],
              },
            })),
          },
        ],
      },
    ),
  );
  let bots = [atlas, echo];
  let revision = 0;
  let authority: BotThreadAuthority = { ...threadRef, authorityEpoch: 0, assignment: null };
  let busyReasonCode: (typeof BotListEligibleBotsResult.Type)["busyReasonCode"] = null;
  let eligibilityReasonCode: (typeof BotListEligibleBotsResult.Type)["eligibilityReasonCode"] =
    null;
  let confirmationVersion = "policy-1";
  let publish: ((event: BotIndexEvent) => void) | undefined;
  const indexReady = Promise.withResolvers<void>();
  const index = vi.fn(() =>
    Stream.callback<BotIndexEvent>((events) =>
      Effect.sync(() => {
        publish = (value) => {
          Queue.offerUnsafe(events, value);
        };
        publish({
          type: "snapshot",
          revision,
          bots,
          assignments: authority.assignment ? [authority.assignment] : [],
        });
        indexReady.resolve();
      }),
    ),
  );
  const list = vi.fn(() => Effect.succeed({ revision, bots }));
  const eligible = vi.fn(() => {
    const eligibleBots = bots
      .filter((bot) => bot.id !== authority.assignment?.botId)
      .map((bot): BotEligiblePreview => ({
        botId: bot.id,
        botName: bot.name,
        role: bot.role,
        providerDriver: ProviderDriverKind.make("codex"),
        frozenModelSelection,
        effectiveCeiling: "read-only",
        confirmationVersion,
      }));
    return Effect.succeed({
      ...authority,
      projectId: PROJECT_ID,
      busyReasonCode,
      eligibilityReasonCode,
      eligibleBots,
      candidates: eligibleBots.map((preview) => ({
        ...preview,
        preview,
        ineligibleReason: null,
        canAuthorizeProject: false,
      })),
    });
  });
  function remote(owner: BotSummary | null, removed: BotSummary[] = [], first?: "shell" | "index") {
    const authorityEpoch = authority.authorityEpoch + 1;
    authority = {
      ...threadRef,
      authorityEpoch,
      assignment: owner
        ? {
            ...threadRef,
            authorityEpoch,
            botId: owner.id,
            botName: owner.name,
            chatId: BotChatId.make(`assignment-${authorityEpoch}`),
          }
        : null,
    };
    const current = authority;
    const emitIndex = () => {
      const fromRevision = revision++;
      bots = bots.filter((bot) => !removed.includes(bot));
      publish?.({
        type: "delta",
        fromRevision,
        revision,
        upserted: [],
        removed: removed.map(({ id }) => id),
        authorityChanges: [current],
      });
    };
    const emitShell = () =>
      publishFakeThread({ ...thread, authorityEpoch, botAssigned: owner !== null });
    if (first !== "shell") emitIndex();
    if (first !== "index") emitShell();
    return current;
  }
  function complete(first: "shell" | "index") {
    if (first === "index")
      publishFakeThread({
        ...thread,
        authorityEpoch: authority.authorityEpoch,
        botAssigned: authority.assignment !== null,
      });
    else {
      const fromRevision = revision++;
      publish?.({
        type: "delta",
        fromRevision,
        revision,
        upserted: [],
        removed: [],
        authorityChanges: [authority],
      });
    }
  }
  function rename(owner: BotSummary, name: string) {
    const summary = { ...owner, name };
    bots = bots.map((bot) => (bot.id === owner.id ? summary : bot));
    const fromRevision = revision++;
    publish?.({ type: "delta", fromRevision, revision, upserted: [summary], removed: [] });
  }
  const assign = vi.fn((input: BotAssignThreadInput) =>
    Effect.suspend(() =>
      input.expectedConfirmationVersion === confirmationVersion
        ? Effect.succeed(remote(atlas))
        : Effect.fail(new Y3BotsError({ code: "confirmation_mismatch" })),
    ),
  );
  const transfer = vi.fn((_input: BotTransferThreadInput) => Effect.sync(() => remote(echo)));
  const unassign = vi.fn((_input: BotUnassignThreadInput) => Effect.sync(() => remote(null)));
  function detail(): BotDetail {
    const worker: BotWorker | null =
      options.worker && authority.assignment
        ? {
            ...frozenModelSelection,
            id: BotWorkerId.make("worker"),
            botId: atlas.id,
            chatId: authority.assignment.chatId,
            originThreadId: thread.id,
            workerThreadId: workerThread.id,
            taskId: null,
            title: "Review Worker",
            worktreePath: null,
            branch: null,
            prUrl: null,
            permissionCeiling: "approval-required",
            status: "needs_you",
            waitingReason: "approval",
            summary: null,
            reportedBackAt: null,
            createdAt: at,
            updatedAt: at,
          }
        : null;
    const common = {
      botId: atlas.id,
      projectId: PROJECT_ID,
      workspaceLabel: "render",
      frozenModelSelection,
      permissionCeiling: "read-only",
      status: "active",
      createdAt: at,
      updatedAt: at,
      archivedAt: null,
    } as const;
    return {
      bot: atlas,
      chats: [
        { ...common, kind: "home", id: atlas.homeChatId, title: "Atlas Home", threadId: home.id },
        {
          ...common,
          kind: "job",
          id: BotChatId.make("atlas-job"),
          title: "Atlas Job",
          threadId: threadWithHistory("y3-bot-atlas-job", 0).id,
        },
        ...(options.home
          ? [
              {
                ...common,
                kind: "assigned" as const,
                id: BotChatId.make("past-assignment"),
                threadId: threadWithHistory("past-project-thread", 0).id,
                title: "Past project thread",
                authorityEpoch: 1,
                detachedAt: at,
                latestMessagePreview: "Previous result from Atlas",
              },
            ]
          : []),
        ...(authority.assignment
          ? [
              {
                ...common,
                kind: "assigned" as const,
                id: authority.assignment.chatId,
                title: thread.title,
                threadId: thread.id,
                authorityEpoch: authority.authorityEpoch,
              },
            ]
          : []),
      ],
      workers: worker ? [worker] : [],
      items: worker
        ? [
            {
              kind: "runtime_request",
              request: {
                id: requestId,
                chatId: worker.chatId,
                threadId: workerThread.id,
                status: "needs_you",
                waitingReason: "approval",
                createdAt: at,
              },
            },
          ]
        : [],
      memoryFiles: [],
      automations: [],
    };
  }
  const get = vi.fn(() => Effect.sync(detail));
  for (const [method, handler] of [
    [methods.subscribeIndex, index],
    [methods.list, list],
    [methods.previewThreadAssignment, eligible],
    [methods.assignThread, assign],
    [methods.transferThread, transfer],
    [methods.unassignThread, unassign],
    [methods.get, get],
  ] as const)
    stack.use(answerRpc(method, handler));
  stack.use(answerRpc(methods.listCreateProposals, () => Effect.succeed([])));
  stack.use(
    answerRpc(methods.listAvatarProposals, () =>
      Effect.sync(() => ({
        proposals:
          options.avatarHistory && authority.assignment
            ? [
                {
                  proposalId: BotAvatarProposalId.make("project-avatar"),
                  botId: authority.assignment.botId,
                  chatId: authority.assignment.chatId,
                  sourceKind: "builtin_local" as const,
                  sourceLabel: "Local",
                  prompt: "Project avatar",
                  candidates: [],
                  status: "expired" as const,
                  expiresAt: at,
                  createdAt: at,
                },
              ]
            : [],
        undoableProposalId: null,
      })),
    ),
  );
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  stack.use(
    answerRpc(methods.listTasks, () =>
      Effect.sync(() => ({ items: detail().items, nextCursor: null })),
    ),
  );
  const markRead = vi.fn((_input: BotMarkChatReadInput) => Effect.void);
  stack.use(answerRpc(methods.markChatRead, markRead));
  const disabledCalls: string[] = [];
  function prohibitBotRpcs() {
    for (const method of Object.values(methods)) {
      stack.use(
        answerRpc(method, () => {
          disabledCalls.push(method);
          return Effect.die(new Error(`Bot RPC while disabled: ${method}`));
        }),
      );
    }
  }
  if (options.enabled === false || options.enabled === "legacy") prohibitBotRpcs();
  if (options.home || options.worker) remote(atlas);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [
        options.home || options.worker
          ? `/bots/${ENVIRONMENT_ID}/${atlas.id}${options.worker ? "?tab=tasks" : ""}`
          : path,
      ],
    }),
  );
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false, locale: false }));
  if (options.enabled !== false && options.enabled !== "legacy") await indexReady.promise;
  return {
    router,
    disabledCalls,
    prohibitBotRpcs,
    complete,
    rename,
    markRead,
    remote,
    assign,
    eligible,
    transfer,
    unassign,
    get,
    index,
    list,
    block: (reason: typeof busyReasonCode) => {
      busyReasonCode = reason;
    },
    makeIneligible: () => {
      eligibilityReasonCode = "inactive_project";
    },
    changePolicy: () => {
      confirmationVersion = "policy-2";
    },
  };
}

function observe(stack: AsyncDisposableStack, condition: () => boolean) {
  if (condition()) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!condition()) return;
      observer.disconnect();
      resolve();
    });
    stack.defer(() => observer.disconnect());
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  });
}

async function click(stack: AsyncDisposableStack, target: Locator) {
  await observe(stack, () => target.query() !== null);
  await userEvent.click(target);
}

async function openAssignment(stack: AsyncDisposableStack, from: "sidebar" | "header") {
  if (from === "sidebar") {
    await observe(stack, () => row.query() !== null);
    row.element().dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 100,
        clientY: 130,
      }),
    );
  } else await click(stack, header);
  await click(stack, page.getByRole("menuitem", { name: "Assign to Bot" }));
  return page.getByRole("dialog", { name: "Assign to Bot" });
}

it.each(["sidebar", "header"] as const)(
  "assigns from the %s without moving the project thread",
  async (entry) => {
    await using stack = new AsyncDisposableStack();
    const app = await openApp(stack, { avatarHistory: entry === "header" });
    const dialog = await openAssignment(stack, entry);
    const candidate = dialog.getByRole("radio", { name: /Atlas/ });
    await click(stack, candidate);
    expect(dialog.getByText(/thread ID, message history, branch, worktree/).query()).not.toBeNull();
    await click(stack, dialog.getByRole("button", { name: "Confirm takeover" }));
    await observe(
      stack,
      () => row.getByText("Assigned to Atlas").query() !== null && dialog.query() === null,
    );
    expect(app.assign).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        threadId: thread.id,
        botId: atlas.id,
        expectedAuthorityEpoch: 0,
        expectedConfirmationVersion: "policy-1",
      }),
    );
    expect(app.router.state.location.pathname).toBe(path);
    if (entry === "header") {
      const proposal = page.getByText("Avatar suggestion expired");
      await expect.element(proposal).toBeVisible();
      expect(
        proposal
          .element()
          .closest("[data-timeline-row-kind]")
          ?.getAttribute("data-timeline-row-id"),
      ).toBe("bot-avatar:project-avatar");
    }
  },
);

it("explains busy and pending approval states, and requires confirmation again when policy changes", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack);
  app.block("turn_active");
  const dialog = await openAssignment(stack, "header");
  await observe(
    stack,
    () => dialog.getByText("A turn is still in progress or queued.").query() !== null,
  );
  const confirm = dialog.getByRole("button", { name: "Confirm takeover" });
  expect(confirm.element()).toHaveProperty("disabled", true);
  const refresh = dialog.getByRole("button", { name: "Refresh assignment options" });
  app.block("runtime_request_pending");
  await click(stack, refresh);
  await observe(
    stack,
    () => dialog.getByText("A runtime request is awaiting a response.").query() !== null,
  );
  expect(confirm.element()).toHaveProperty("disabled", true);
  expect(app.assign).not.toHaveBeenCalled();
  app.block(null);
  await click(stack, refresh);
  const candidate = dialog.getByRole("radio", { name: /Atlas/ });
  await click(stack, candidate);
  app.changePolicy();
  await click(stack, confirm);
  await observe(
    stack,
    () =>
      dialog.getByText(/Review the updated details and confirm again/).query() !== null &&
      candidate.query() !== null,
  );
  expect(confirm.element()).toHaveProperty("disabled", true);
  await click(stack, candidate);
  await click(stack, confirm);
  await observe(stack, () => dialog.query() === null);
  expect(app.assign.mock.calls.map(([input]) => input.expectedConfirmationVersion)).toEqual([
    "policy-1",
    "policy-2",
  ]);
});

it("applies another client's assignment, transfer, unassign and delete without losing the draft", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack);
  const composer = editor;
  await observe(stack, () => composer.query() !== null);
  await userEvent.fill(composer, "unsent review notes");
  await observe(stack, modelVisible);
  for (const [owner, removed] of [
    [atlas, []],
    [echo, []],
    [null, []],
    [atlas, []],
    [null, [atlas]],
  ] as const) {
    app.remote(owner, [...removed]);
    const badge = row.getByText(owner ? `Assigned to ${owner.name}` : /^Assigned to (Atlas|Echo)$/);
    await observe(stack, () =>
      owner ? badge.query() !== null && !modelVisible() : badge.query() === null && modelVisible(),
    );
    expect(composer.element().textContent).toContain("unsent review notes");
    expect(app.router.state.location.pathname).toBe(path);
  }
  expect(app.assign).not.toHaveBeenCalled();
  expect(app.transfer).not.toHaveBeenCalled();
  expect(app.unassign).not.toHaveBeenCalled();
});

it("confirms transfer and unassign against the current chat and epoch", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack);
  app.remote(atlas);
  await click(stack, page.getByRole("button", { name: "Transfer to another Bot" }));
  const transfer = page.getByRole("dialog", { name: "Transfer to another Bot" });
  await click(stack, transfer.getByRole("radio", { name: /Echo/ }));
  await click(stack, transfer.getByRole("button", { name: "Confirm takeover" }));
  await observe(
    stack,
    () => transfer.query() === null && row.getByText("Assigned to Echo").query() !== null,
  );
  expect(app.transfer).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      threadId: thread.id,
      targetBotId: echo.id,
      expectedChatId: "assignment-1",
      expectedAuthorityEpoch: 1,
    }),
  );
  app.makeIneligible();
  await click(stack, page.getByRole("button", { name: "Unassign (take over myself)" }));
  const unassign = page.getByRole("dialog", { name: "Unassign (take over myself)" });
  await observe(stack, () => unassign.getByText("Currently assigned to Echo.").query() !== null);
  await click(stack, unassign.getByRole("button", { name: "Confirm takeover" }));
  await observe(
    stack,
    () => unassign.query() === null && row.getByText("Assigned to Echo").query() === null,
  );
  expect(app.unassign).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      threadId: thread.id,
      expectedChatId: "assignment-2",
      expectedAuthorityEpoch: 2,
    }),
  );
  expect(app.router.state.location.pathname).toBe(path);
});

it("lists assigned project threads separately from Home and Job chats", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack, { home: true });
  const link = page.getByRole("link", { name: thread.title, exact: true });
  const transfer = page.getByRole("button", { name: "Transfer to another Bot" });
  await observe(stack, () => link.query() !== null && transfer.all().length > 0);
  expect(page.getByRole("heading", { name: "Assigned project threads" }).query()).not.toBeNull();
  expect(page.getByRole("button", { name: /Atlas Job/ }).query()).not.toBeNull();
  expect(link.element().getAttribute("href")).toBe(path);
  expect(page.getByText("Past assignment").query()).not.toBeNull();
  expect(page.getByText("Previous result from Atlas").query()).not.toBeNull();
  expect(transfer.all()).toHaveLength(1);
  await click(stack, page.getByRole("button", { name: "Chat history" }).first());
  const history = page.getByRole("dialog", { name: "Chat history" });
  await observe(stack, () => history.query() !== null);
  expect(history.getByText(thread.title).query()).toBeNull();
  expect(app.get).toHaveBeenCalled();
});

it.each([false, "legacy"] as const)(
  "allows ordinary deletion without Bot RPCs on a %s host",
  async (enabled) => {
    await using stack = new AsyncDisposableStack();
    const app = await openApp(stack, { enabled });
    await click(stack, header);
    await observe(
      stack,
      () => document.querySelector('[data-context-menu="true"][data-level="0"]') !== null,
    );
    expect(page.getByRole("menuitem", { name: "Assign to Bot" }).query()).toBeNull();
    expect(row.getByText(/^Assigned to /).query()).toBeNull();
    const remove = page.getByRole("menuitem", { name: /^Delete/ });
    await expect.element(remove).toBeEnabled();
    await remove.click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Confirm", exact: true })
      .click();
    await expect
      .poll(() => dispatchedCommands().filter(({ type }) => type === "thread.delete"))
      .toEqual([expect.objectContaining({ threadId: thread.id })]);
    expect(app.disabledCalls).toEqual([]);
  },
);

it.each(["shell", "index"] as const)(
  "preserves the draft and blocks send with %s first",
  async (first) => {
    await using stack = new AsyncDisposableStack();
    const app = await openApp(stack);
    await observe(stack, modelVisible);
    await userEvent.fill(editor, "draft across assignment");
    app.remote(atlas, [], first);
    const syncing = page.getByRole("button", { name: "Syncing Bot assignment…" });
    await observe(stack, () => syncing.query() !== null);
    expect(syncing.element()).toHaveProperty("disabled", true);
    await userEvent.keyboard("{Enter}");
    expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
    expect(editor.element().textContent).toBe("draft across assignment");
    app.complete(first);
    await observe(
      stack,
      () => syncing.query() === null && row.getByText("Assigned to Atlas").query() !== null,
    );
    expect(editor.element().textContent).toBe("draft across assignment");
    expect(modelVisible()).toBe(false);
  },
);

it("opens an assigned chat Worker from Tasks and returns to the original project thread", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack, { worker: true });
  await click(stack, page.getByRole("link", { name: "Inspect approval" }));
  await observe(
    stack,
    () => page.getByRole("heading", { name: "Worker details" }).query() !== null,
  );
  expect(app.router.state.location.search).toMatchObject({
    chat: "assignment-1",
    worker: "worker",
  });
  await click(stack, page.getByRole("button", { name: "Approve", exact: true }).first());
  expect(dispatchedCommands()).toContainEqual(
    expect.objectContaining({
      type: "runtime-request.respond",
      threadId: workerThread.id,
      requestId,
      decision: "accept",
    }),
  );
  await click(stack, page.getByRole("button", { name: /Back to Atlas/ }));
  expect(app.router.state.location.pathname).toBe(path);
});

it("freezes effort shortcuts, fork completion, side chat and timeline actions when assigned", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack);
  const fork = page.getByRole("button", { name: "Fork from this response", exact: true });
  const rewind = page.getByRole("button", { name: "Edit from here", exact: true });
  await observe(stack, () => fork.all().length > 0 && rewind.all().length > 0);
  const draft = () => useComposerDraftStore.getState().getComposerDraft(threadRef);
  const effort = () => draft()?.modelSelectionByProvider;
  const stepEffort = (direction: "increase" | "decrease") =>
    editor.element().dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: direction === "increase" ? ">" : "<",
        code: direction === "increase" ? "Period" : "Comma",
        ctrlKey: true,
        shiftKey: true,
      }),
    );
  await userEvent.click(editor);
  const original = effort();
  stepEffort("increase");
  expect(effort()).not.toEqual(original);
  const modelUpdates = () =>
    dispatchedCommands().filter(({ type }) => type === "thread.model-selection.set");
  await vi.waitFor(() => expect(modelUpdates()).toHaveLength(1));
  app.remote(atlas);
  await observe(
    stack,
    () => row.getByText("Assigned to Atlas").query() !== null && !modelVisible(),
  );
  expect(fork.query()).toBeNull();
  expect(rewind.query()).toBeNull();
  const frozen = draft();
  stepEffort("decrease");
  expect(draft()).toEqual(frozen);
  await userEvent.fill(editor, "/fork");
  expect(page.getByRole("option", { name: /Fork from the last response/ }).query()).toBeNull();
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Cannot fork from the last response.")).toBeVisible();
  expect(dispatchedCommands().filter(({ type }) => type === "message.dispatch")).toEqual([]);
  await userEvent.fill(editor, "/side Check this");
  await userEvent.keyboard("{Enter}");
  expect(editor.element().textContent).toBe("/side Check this");
  expect(modelUpdates()).toHaveLength(1);
  expect(
    dispatchedCommands().filter(
      ({ type }) =>
        type === "thread.fork" || type === "checkpoint.rollback" || type === "message.dispatch",
    ),
  ).toEqual([]);
});

it("marks the visible project chat read, uses the live Bot name, and stops reading on unassign", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack);
  await observe(stack, modelVisible);
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  stack.defer(() => {
    visibility.mockRestore();
  });
  const current = app.remote(atlas);
  const latestMessage: OrchestrationV2ConversationMessage = {
    id: MessageId.make("assigned-answer"),
    role: "assistant",
    createdBy: "agent",
    creationSource: "provider",
    text: "Worker report",
    threadId: thread.id,
    runId: thread.runs[0]!.id,
    nodeId: null,
    attachments: [],
    streaming: false,
    createdAt: DateTime.makeUnsafe(at),
    updatedAt: DateTime.makeUnsafe(at),
  };
  publishFakeThread(
    {
      ...thread,
      authorityEpoch: current.authorityEpoch,
      botAssigned: true,
      messages: [latestMessage],
    },
    true,
  );
  await vi.waitFor(() =>
    expect(app.markRead).toHaveBeenCalledWith({
      botId: atlas.id,
      chatId: current.assignment!.chatId,
      readThrough: DateTime.formatIso(latestMessage.updatedAt),
    }),
  );
  app.rename(atlas, "Atlas renamed");
  await observe(stack, () => row.getByText("Assigned to Atlas renamed").query() !== null);
  expect(page.getByText("Assigned to Atlas renamed", { exact: true }).all().length).toBeGreaterThan(
    1,
  );
  const detached = app.remote(null);
  await observe(stack, modelVisible);
  app.markRead.mockClear();
  publishFakeThread(
    {
      ...thread,
      authorityEpoch: detached.authorityEpoch,
      botAssigned: false,
      messages: [{ ...latestMessage, updatedAt: DateTime.makeUnsafe("2026-03-06T00:00:00.000Z") }],
    },
    true,
  );
  document.dispatchEvent(new Event("visibilitychange"));
  expect(app.markRead).not.toHaveBeenCalled();
});

it("sends and approves ordinary requests after unassignment and disabling Bots without Bot RPCs", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await openApp(stack);
  await observe(stack, modelVisible);
  app.remote(atlas);
  await observe(
    stack,
    () => row.getByText("Assigned to Atlas").query() !== null && !modelVisible(),
  );
  const detached = app.remote(null);
  await observe(stack, modelVisible);
  app.prohibitBotRpcs();
  setFakeBotsEnabled(false);
  await userEvent.fill(editor, "ordinary follow-up");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: "ordinary follow-up",
        expectedAuthorityEpoch: detached.authorityEpoch,
      }),
    ),
  );
  publishFakeThread(
    {
      ...thread,
      authorityEpoch: detached.authorityEpoch,
      botAssigned: false,
      runtimeRequests: [approval],
    },
    true,
  );
  await click(stack, page.getByRole("button", { name: "Approve", exact: true }).first());
  expect(dispatchedCommands()).toContainEqual(
    expect.objectContaining({
      type: "runtime-request.respond",
      requestId,
      expectedAuthorityEpoch: detached.authorityEpoch,
    }),
  );
  expect(app.disabledCalls).toEqual([]);
});
