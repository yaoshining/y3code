import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  BotChatId,
  Y3_BOTS_WS_METHODS as methods,
  type BotChat,
  type BotCreateChatInput,
  type BotDetail,
  type BotIndexEvent,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import type { ThreadTitleRegenerationOutcome } from "@t3tools/contracts/threadTitle";
import { compileResolvedKeybindingsConfig } from "@t3tools/shared/keybindings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, onTestFinished, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { toastManager } from "~/components/ui/toast";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { readThreadShell } from "~/state/entities";
import { openThreadPopout, threadPopoutWindow } from "~/threadPopoutStore";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  publishFakeProject,
  publishFakeThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Exercise the real app with deterministic RPC and shell frames.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-01-01T00:00:00.000Z";
const timestamp = DateTime.makeUnsafe(at);
const botId = BotId.make("title-bot");
const homeId = BotChatId.make("title-home");
const jobId = BotChatId.make("title-job");
const homeThread = { ...threadWithHistory(`y3-bot-${homeId}`, 0), title: "Home Chat" };
const jobThread = { ...threadWithHistory("y3-bot-title-job", 0), title: "New thread" };
const editor = page.getByTestId("composer-editor");
const history = page.getByRole("dialog", { name: "Chat history" });
type MetadataUpdate = Extract<OrchestrationV2Command, { type: "thread.metadata.update" }>;

async function renderBot(
  stack: AsyncDisposableStack,
  start: "home" | "job" | "direct-home",
  { olderJob = false }: { olderJob?: boolean } = {},
) {
  onTestFinished(() => stack.disposeAsync());
  const { innerWidth, innerHeight } = window;
  stack.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1250, 900);
  const addedToast = vi.spyOn(toastManager, "add");
  stack.defer(() => {
    for (const result of addedToast.mock.results) {
      if (result.type === "return") toastManager.close(result.value);
    }
    addedToast.mockRestore();
  });
  let request = Promise.withResolvers<MetadataUpdate>();
  const firstMessage =
    Promise.withResolvers<Extract<OrchestrationV2Command, { type: "message.dispatch" }>>();
  stack.use(
    installFakeEnvironment(
      [
        homeThread,
        ...(olderJob
          ? [{ ...jobThread, olderSettled: true as const }]
          : start === "job"
            ? [jobThread]
            : []),
      ],
      {
        botsEnabled: true,
        acceptCommands: true,
        keybindings: compileResolvedKeybindingsConfig([
          { key: "ctrl+shift+y", command: "thread.regenerateTitle" },
        ]),
        providers: [
          {
            ...CODEX_PROVIDER,
            botCapabilities: {
              readOnlySandbox: "supported",
              mcpIsolation: "gateway_only",
              skillsIsolation: "allowlist_only",
            },
          },
        ],
        rejectCommand: (command) => {
          if (command.type === "thread.metadata.update" && command.regenerateTitle) {
            request.resolve(command);
          }
          if (command.type === "message.dispatch") firstMessage.resolve(command);
          return undefined;
        },
      },
    ),
  );
  const model = {
    providerInstanceId: homeThread.modelSelection!.instanceId,
    model: homeThread.modelSelection!.model,
  };
  const home: BotChat = {
    id: homeId,
    botId,
    kind: "home",
    title: homeThread.title,
    threadId: homeThread.id,
    projectId: PROJECT_ID,
    workspaceLabel: "render",
    frozenModelSelection: model,
    permissionCeiling: "read-only",
    status: "active",
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  };
  const job: BotChat = {
    ...home,
    id: jobId,
    kind: "job",
    threadId: jobThread.id,
    title: jobThread.title,
  };
  let detail: BotDetail = {
    bot: {
      id: botId,
      homeChatId: homeId,
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      hostEnvironmentId: ENVIRONMENT_ID,
      name: "Title test Bot",
      avatar: { kind: "emoji", emoji: "🤖" },
      defaultModelSelection: model,
      workspaceMode: "isolated",
      status: "active",
      role: "",
      enabledSkills: [],
      enabledMcpServers: [],
      permissionCeiling: "read-only",
      authVersion: 0,
      createdAt: at,
      updatedAt: at,
    },
    chats: start === "job" || olderJob ? [home, job] : [home],
    authorizedProjectIds: [PROJECT_ID],
    workers: [],
    items: [],
    memoryFiles: [],
    automations: [],
  };
  let summary = {
    ...detail.bot,
    authorizedProjectIds: [PROJECT_ID],
    latestMessagePreview: null,
    latestActivityAt: null,
    needsYouCount: 0,
    unreadCount: 0,
    activeRunCount: 0,
    runState: "idle" as const,
  };
  let revision = 0;
  let publishIndex: ((event: BotIndexEvent) => void) | undefined;
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent>((queue) =>
        Effect.sync(() => {
          publishIndex = (event) => {
            Queue.offerUnsafe(queue, event);
          };
          publishIndex({ type: "snapshot", revision, bots: [summary] });
        }),
      ),
    ),
  );
  const createChat = vi.fn((input: BotCreateChatInput) =>
    Effect.sync(() => {
      const created = { ...job, title: input.title ?? job.title };
      detail = { ...detail, chats: [...detail.chats, created] };
      publishFakeThread({ ...jobThread, title: created.title });
      updateIndex();
      return created;
    }),
  );
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision, bots: [summary] })));
  stack.use(answerRpc(methods.get, () => Effect.sync(() => detail)));
  stack.use(answerRpc(methods.createChat, createChat));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  stack.use(
    answerRpc(methods.listTasks, () =>
      Effect.succeed({
        items: [
          {
            kind: "runtime_request",
            request: {
              id: RuntimeRequestId.make("job-title-task"),
              chatId: jobId,
              threadId: jobThread.id,
              status: "needs_you",
              waitingReason: "approval",
              createdAt: at,
            },
          },
        ],
        nextCursor: null,
      }),
    ),
  );
  stack.use(answerRpc(methods.markChatRead, () => Effect.undefined));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
  const entry =
    start === "direct-home"
      ? `/${ENVIRONMENT_ID}/${homeThread.id}`
      : start === "job"
        ? `${route}?chat=${jobId}`
        : route;
  const router = getRouter(createMemoryHistory({ initialEntries: [entry] }));
  await router.load();
  // AppRoot provides the router and locale.
  stack.use(await render(<AppRoot router={router} />, { router: false, locale: false }));

  function updateIndex() {
    const fromRevision = revision++;
    publishIndex?.({ type: "delta", fromRevision, revision, upserted: [summary], removed: [] });
  }
  function updateJobTitle(title: string) {
    detail = {
      ...detail,
      chats: detail.chats.map((chat) => (chat.id === jobId ? { ...chat, title } : chat)),
    };
    updateIndex();
  }
  return {
    createChat,
    firstMessage: firstMessage.promise,
    revokeProject() {
      const authorization = { authorizedProjectIds: [] };
      detail = { ...detail, ...authorization };
      summary = { ...summary, ...authorization };
      updateIndex();
    },
    autoTitle(title: string) {
      publishFakeThread({ ...jobThread, title });
      updateJobTitle(title);
    },
    async nextRequest() {
      const command = await request.promise;
      request = Promise.withResolvers<MetadataUpdate>();
      return command;
    },
    publishPending(command: MetadataUpdate, title: string) {
      publishFakeThread({
        ...jobThread,
        title,
        titleRegeneration: { requestId: command.commandId, startedAt: timestamp },
      });
    },
    completeRequest(
      command: MetadataUpdate,
      title: string,
      outcome: ThreadTitleRegenerationOutcome,
    ) {
      publishFakeThread({
        ...jobThread,
        title,
        titleRegeneration: null,
        lastTitleRegeneration: { ...outcome, requestId: command.commandId, completedAt: timestamp },
      });
      if (outcome.status === "renamed") updateJobTitle(title);
    },
  };
}

async function openNewJob() {
  await page.getByRole("button", { name: "New Job Chat" }).click();
  const dialog = page.getByRole("dialog", { name: "New Job Chat" });
  return {
    title: dialog.getByRole("textbox", { name: "Chat title (optional)" }),
    create: dialog.getByRole("button", { name: "Create job chat" }),
    dialog,
  };
}

async function expectJobTitle(title: string) {
  await expect
    .element(page.getByRole("heading", { name: title, exact: true, level: 1 }))
    .toBeVisible();
  await expect
    .element(page.getByRole("main").getByRole("button", { name: title, exact: true }))
    .toBeVisible();
}

it("omits a blank job title and shows the live automatic title in the header and job list", async () => {
  await using stack = new AsyncDisposableStack();
  const { createChat, firstMessage, autoTitle } = await renderBot(stack, "home");
  const { title, create } = await openNewJob();
  await expect.element(title).toHaveAttribute("placeholder", "Generated from the first message");
  await expect.element(create).toBeEnabled();
  await userEvent.fill(title, "   ");
  await create.click();
  await expectJobTitle("New thread");
  expect(createChat).toHaveBeenCalledExactlyOnceWith({ botId });
  await userEvent.fill(editor, "Review the build failures in CI");
  await page.getByRole("button", { name: /^(Submit|Queue) message$/ }).click();
  expect(await firstMessage).toMatchObject({
    threadId: jobThread.id,
    text: "Review the build failures in CI",
  });
  autoTitle("Review build failures");
  await expectJobTitle("Review build failures");
});

it("rejects overlong job titles and sends a trimmed custom title", async () => {
  await using stack = new AsyncDisposableStack();
  const { createChat } = await renderBot(stack, "home");
  const { title, create } = await openNewJob();
  await expect.element(title).toHaveAttribute("maxlength", "200");
  const input = title.element();
  const setValue = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )!.set!;
  setValue.call(input, "a".repeat(201));
  input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  await expect.element(create).toBeDisabled();
  expect(createChat).not.toHaveBeenCalled();
  await userEvent.fill(title, "  Audit the build  ");
  await create.click();
  await expectJobTitle("Audit the build");
  expect(createChat).toHaveBeenCalledExactlyOnceWith({ botId, title: "Audit the build" });
});

it("regenerates a Job Chat title from its header and reflects the update in chat history", async () => {
  await using stack = new AsyncDisposableStack();
  const { nextRequest, publishPending, completeRequest } = await renderBot(stack, "job");
  await page.getByRole("button", { name: "Regenerate title" }).click();
  const request = await nextRequest();
  expect(request).toMatchObject({ threadId: jobThread.id, regenerateTitle: true });
  await expect.element(page.getByRole("button", { name: "Regenerating…" })).toBeDisabled();
  publishPending(request, "New thread");
  completeRequest(request, "Build log audit", { status: "renamed" });
  await expectJobTitle("Build log audit");
  await expect.element(page.getByRole("button", { name: "Regenerate title" })).toBeEnabled();
  await page.getByRole("button", { name: "Chat history" }).first().click();
  await expect.element(history.getByText("Build log audit", { exact: true })).toBeVisible();
  await expect.element(history.getByRole("button", { name: "Regenerate title" })).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect.element(page.getByRole("button", { name: /Build log audit/ })).toBeVisible();
});

it("reports kept and failed titles from the Job Chat shortcut and history action", async () => {
  await using stack = new AsyncDisposableStack();
  const { nextRequest, completeRequest } = await renderBot(stack, "job");
  await expect.element(page.getByRole("button", { name: "Regenerate title" })).toBeEnabled();
  await editor.click();
  await userEvent.keyboard("{Control>}{Shift>}y{/Shift}{/Control}");
  completeRequest(await nextRequest(), "New thread", { status: "unchanged" });
  await expect.element(page.getByText("Title kept", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Chat history" }).first().click();
  await history.getByRole("button", { name: "Regenerate title" }).click();
  completeRequest(await nextRequest(), "New thread", {
    status: "failed",
    message: "Model unavailable",
  });
  await expect
    .element(page.getByText("Failed to regenerate thread title", { exact: true }))
    .toBeVisible();
  await expect.element(page.getByText("Model unavailable", { exact: true })).toBeVisible();
});

it("does not offer or dispatch title regeneration for Home Chat", async () => {
  await using stack = new AsyncDisposableStack();
  await renderBot(stack, "home");
  await expect.element(editor).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Regenerate title" }))
    .not.toBeInTheDocument();
  await editor.click();
  expect(dispatchRegenerateShortcut(editor.element())).toBe(true);
  expectNoTitleRequest();
});

function dispatchRegenerateShortcut(target: Element) {
  const view = target.ownerDocument.defaultView as typeof window;
  return target.dispatchEvent(
    new view.KeyboardEvent("keydown", {
      key: "y",
      code: "KeyY",
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      shiftKey: true,
    }),
  );
}

function expectNoTitleRequest() {
  expect(
    dispatchedCommands().filter(
      (command) => command.type === "thread.metadata.update" && command.regenerateTitle,
    ),
  ).toEqual([]);
}

it("does not regenerate Home Chat on a direct thread URL or in its pop-out", async () => {
  await using stack = new AsyncDisposableStack();
  await renderBot(stack, "direct-home");
  const label = `Thread actions for ${homeThread.title}`;
  const title = page.getByRole("button", { name: label });
  await expect.element(editor).toBeVisible();
  await title.click();
  const menu = page.getByRole("menu");
  await expect.element(menu).toBeVisible();
  expect(menu.getByRole("menuitem", { name: "Regenerate title" }).query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(menu).not.toBeInTheDocument();
  await editor.click();
  expect(dispatchRegenerateShortcut(editor.element())).toBe(true);

  const ref = scopeThreadRef(ENVIRONMENT_ID, homeThread.id);
  expect(await openThreadPopout(ref, () => import("../components/threadPopoutChat"))).toBe(true);
  const popout = threadPopoutWindow(ref)!.document;
  const trigger = await vi.waitFor(() => {
    const button = popout.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button).not.toBeNull();
    return button!;
  });
  await act(async () => trigger.click());
  await vi.waitFor(() => {
    const menu = popout.querySelector('[role="menu"]');
    expect(menu).not.toBeNull();
    expect(menu!.textContent).not.toContain("Regenerate title");
  });
  const popoutEditor = popout.querySelector('[data-testid="composer-editor"]')!;
  popoutEditor.dispatchEvent(
    new (popout.defaultView as typeof window).KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  await vi.waitFor(() => expect(popout.querySelector('[role="menu"]')).toBeNull());
  expect(dispatchRegenerateShortcut(popoutEditor)).toBe(true);
  expectNoTitleRequest();
});

it.each([
  { state: "revoked", sendBlock: "Authorization for this project was revoked." },
  { state: "archived", sendBlock: "This project workspace is unavailable." },
])(
  "disables Job Chat regeneration in the header, shortcut and history for a $state project",
  async ({ state, sendBlock }) => {
    await using stack = new AsyncDisposableStack();
    const { revokeProject } = await renderBot(stack, "job");
    const regenerate = page.getByRole("button", { name: "Regenerate title" });
    await expect.element(regenerate).toBeEnabled();
    if (state === "revoked") revokeProject();
    else publishFakeProject({ id: PROJECT_ID, title: "Project", archivedAt: at });
    await expect.element(regenerate).toBeDisabled();
    await expect.element(page.getByRole("button", { name: sendBlock })).toBeDisabled();
    expect(dispatchRegenerateShortcut(editor.element())).toBe(true);
    await page.getByRole("button", { name: "Chat history" }).first().click();
    await expect.element(history.getByRole("button", { name: "Regenerate title" })).toBeDisabled();
    expectNoTitleRequest();
  },
);

it("regenerates an older Job Chat from history before its thread is in the shell", async () => {
  await using stack = new AsyncDisposableStack();
  const { nextRequest, publishPending, completeRequest } = await renderBot(stack, "home", {
    olderJob: true,
  });
  await page.getByRole("button", { name: "Chat history" }).first().click();
  const regenerate = history.getByRole("button", { name: "Regenerate title" });
  await expect.element(regenerate).toBeEnabled();
  expect(readThreadShell(scopeThreadRef(ENVIRONMENT_ID, jobThread.id))).toBeNull();
  await regenerate.click();
  const request = await nextRequest();
  expect(request).toMatchObject({ threadId: jobThread.id, regenerateTitle: true });
  await expect.element(history.getByRole("button", { name: "Regenerating…" })).toBeDisabled();
  publishPending(request, jobThread.title);
  completeRequest(request, jobThread.title, { status: "unchanged" });
  await expect.element(page.getByText("Title kept", { exact: true })).toBeVisible();
  await expect.element(regenerate).toBeEnabled();
});
