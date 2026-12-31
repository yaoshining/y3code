import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  BOT_BACKING_PROJECT_PREFIX,
  BotChatId,
  BotWorkerId,
  Y3_BOTS_WS_METHODS as methods,
  type BotChat,
  type BotDetail,
  type BotIndexEvent,
  type BotSummary,
  type BotThreadAssignment,
  type BotWorker,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { VcsStatusStreamEvent } from "@t3tools/contracts/git";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { editorLabelForPlatform } from "~/editorLabels";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { useRightPanelStore } from "~/rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "~/terminalUiStateStore";
import {
  answerRpc,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Only the transport is substituted; exercise real workspace sewing through ChatView and the router.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const trigger = page.getByRole("button", { name: "Toggle thread details panel", exact: true });
const menu = page.getByRole("dialog");
const at = "2026-03-05T00:00:00.000Z";
const botId = BotId.make("workspace-menu");
const backingProjectId = ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}workspace-menu`);
const a = ProjectId.make("workspace-a");
const b = ProjectId.make("workspace-b");
const unknown = ProjectId.make("missing-project");
const ungranted = ProjectId.make("ungranted-project");
const privatePath = "/bots/workspace-menu/home";
const worktreePath = "/checkouts/project-b/task";
const withShellCode = (name: string, projectId: ProjectId): FakeThread => {
  const thread = threadWithHistory(name, 1);
  return {
    ...thread,
    projectId,
    items: thread.items.map((item) =>
      item.type === "assistant_message"
        ? { ...item, text: "```sh\nprintf 'workspace test'\n```" }
        : item,
    ),
  };
};
const home = withShellCode("y3-bot-menu-home", backingProjectId);
const job = withShellCode("y3-bot-menu-job", backingProjectId);
const projectJob = withShellCode("y3-bot-menu-project-job", a);
const workerPath = "/checkouts/project-a/worker";
const workerThread = { ...withShellCode("y3-bot-menu-worker", a), worktreePath: workerPath };
const stale = { ...threadWithHistory("y3-bot-menu-stale", 1), projectId: b };
const unavailable = { ...threadWithHistory("y3-bot-menu-missing", 1), projectId: unknown };
const assigned = (name: string, projectId: ProjectId, checkout?: string) => ({
  ...threadWithHistory(name, 1),
  projectId,
  authorityEpoch: 1,
  botAssigned: true,
  ...(checkout ? { worktreePath: checkout } : {}),
});
const threadA = assigned("menu-assigned-a", a);
const threadB = assigned("menu-assigned-b", b, worktreePath);
const unauthorized = assigned("menu-unauthorized", ungranted);
const ordinary = { ...threadWithHistory("menu-ordinary", 1), projectId: b };
const botRoute = `/bots/${ENVIRONMENT_ID}/${botId}`;
const threadRoute = (thread: FakeThread) => `/${ENVIRONMENT_ID}/${thread.id}`;
const script = (name: string) => ({
  id: name,
  name,
  icon: "test" as const,
  command: "true",
  runOnWorktreeCreate: false,
});
const model = {
  providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
  model: CODEX_PROVIDER.models[0]!.slug,
};
const chatId = (thread: FakeThread) => BotChatId.make(`${thread.id}-chat`);
const worker: BotWorker = {
  id: BotWorkerId.make("workspace-worker"),
  botId,
  chatId: chatId(projectJob),
  originThreadId: projectJob.id,
  workerThreadId: workerThread.id,
  title: "Workspace Worker",
  ...model,
  worktreePath: workerPath,
  taskId: null,
  branch: "worker/test",
  prUrl: null,
  permissionCeiling: "read-only",
  status: "completed",
  waitingReason: null,
  summary: null,
  reportedBackAt: null,
  createdAt: at,
  updatedAt: at,
};

async function mount(stack: AsyncDisposableStack, initialEntry: string) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(1250, 900);
  stack.use(
    installFakeEnvironment(
      [
        home,
        job,
        projectJob,
        workerThread,
        stale,
        unavailable,
        threadA,
        threadB,
        unauthorized,
        ordinary,
      ],
      {
        botsEnabled: true,
        availableEditors: ["vscode", "file-manager"],
        extraProjects: [
          {
            id: backingProjectId,
            title: "Private Home",
            workspaceRoot: privatePath,
            scripts: [script("Never exposed")],
          },
          {
            id: a,
            title: "Project A",
            workspaceRoot: "/workspace/project-a",
            scripts: [script("Run A checks")],
          },
          {
            id: b,
            title: "Project B",
            workspaceRoot: "/workspace/project-b",
            scripts: [script("Run B checks")],
          },
          { id: ungranted, title: "Ungranted Project" },
        ],
      },
    ),
  );
  const chat = (
    thread: FakeThread,
    kind: BotChat["kind"],
    projectId = thread.projectId,
  ): BotChat => ({
    id: chatId(thread),
    botId,
    kind,
    threadId: thread.id,
    title: thread.title,
    ...(projectId ? { projectId } : {}),
    workspaceLabel: "fixture",
    frozenModelSelection: model,
    permissionCeiling: "read-only",
    status: "active",
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  });
  const assignments: BotThreadAssignment[] = [threadA, threadB, unauthorized].map((thread) => ({
    environmentId: ENVIRONMENT_ID,
    botId,
    botName: "Workspace Bot",
    chatId: chatId(thread),
    threadId: thread.id,
    authorityEpoch: 1,
  }));
  let grants = [a, b].map((projectId) => ({ botId, projectId, authorizedAt: at, updatedAt: at }));
  let revision = 0;
  const summary = (): BotSummary => ({
    id: botId,
    name: "Workspace Bot",
    role: "",
    avatar: DEFAULT_BOT_AVATAR,
    status: "active",
    hostEnvironmentId: ENVIRONMENT_ID,
    workspaceMode: "isolated",
    backingProjectId,
    homeChatId: chatId(home),
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
    authorizedProjectIds: grants.map(({ projectId }) => projectId),
    projectAuthorizations: grants,
    authVersion: revision,
    defaultModelSelection: model,
    permissionCeiling: "read-only",
    enabledSkills: [],
    enabledMcpServers: [],
    createdAt: at,
    updatedAt: at,
    latestActivityAt: null,
    latestMessagePreview: null,
    unreadCount: 0,
    needsYouCount: 0,
    activeRunCount: 0,
    runState: "idle",
  });
  const detail = (): BotDetail => ({
    bot: summary(),
    authorizedProjectIds: grants.map(({ projectId }) => projectId),
    projectAuthorizations: grants,
    chats: [
      chat(home, "home"),
      chat(job, "job"),
      chat(projectJob, "job"),
      chat(stale, "job", a),
      chat(unavailable, "job"),
      chat(threadA, "assigned"),
      chat(threadB, "assigned"),
    ],
    items: [],
    workers: [worker],
    automations: [],
    memoryFiles: [],
  });
  let publish: ((event: BotIndexEvent) => void) | undefined;
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent>((queue) =>
        Effect.sync(() => {
          publish = (event) => {
            Queue.offerUnsafe(queue, event);
          };
          publish({ type: "snapshot", revision, bots: [summary()], assignments });
        }),
      ),
    ),
  );
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision, bots: [summary()] })));
  stack.use(answerRpc(methods.get, () => Effect.succeed(detail())));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  const openTerminal = vi.fn(() => Effect.die("Unexpected terminal launch"));
  const writeTerminal = vi.fn(() => Effect.die("Unexpected terminal write"));
  stack.use(answerRpc(WS_METHODS.terminalOpen, openTerminal));
  stack.use(answerRpc(WS_METHODS.terminalWrite, writeTerminal));
  const gitCwds = new Set<string>();
  stack.use(
    answerRpc(WS_METHODS.subscribeVcsStatus, ({ cwd }: { cwd: string }) => {
      gitCwds.add(cwd);
      return Stream.make({
        _tag: "snapshot",
        local: {
          isRepo: true,
          hasPrimaryRemote: true,
          isDefaultRef: true,
          refName: "main",
          hasWorkingTreeChanges: true,
          workingTree: {
            files: [{ path: "review.txt", insertions: 1, deletions: 0 }],
            insertions: 1,
            deletions: 0,
          },
        },
        remote: { hasUpstream: true, aheadCount: 0, behindCount: 0, pr: null },
      } satisfies VcsStatusStreamEvent).pipe(Stream.concat(Stream.never));
    }),
  );
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(createMemoryHistory({ initialEntries: [initialEntry] }));
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false, locale: false }));
  async function navigate(thread: FakeThread | null) {
    await act(() =>
      thread
        ? router.navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
          })
        : router.navigate({
            to: "/bots/$environmentId/$botId",
            params: { environmentId: ENVIRONMENT_ID, botId },
          }),
    );
  }
  async function jobChat(thread: FakeThread) {
    await act(() =>
      router.navigate({
        to: "/bots/$environmentId/$botId",
        params: { environmentId: ENVIRONMENT_ID, botId },
        search: { chat: chatId(thread) },
      }),
    );
  }
  async function revoke() {
    await act(() => {
      grants = grants.filter(({ projectId }) => projectId !== a);
      const update = {
        ...summary(),
        projectAuthorizations: [
          ...grants,
          { botId, projectId: a, authorizedAt: at, updatedAt: at, revokedAt: at },
        ],
      };
      publish?.({
        type: "delta",
        fromRevision: revision++,
        revision,
        upserted: [update],
        removed: [],
      });
    });
  }
  return { navigate, jobChat, revoke, gitCwds, openTerminal, writeTerminal };
}

async function expectNoProjectActions() {
  await expect
    .element(menu.getByRole("button", { name: "Initialize Git" }))
    .not.toBeInTheDocument();
  await expect
    .element(menu.getByRole("group", { name: "Project scripts" }))
    .not.toBeInTheDocument();
  await expect.element(menu.getByLabelText(/^Branch:/)).not.toBeInTheDocument();
  await expect.element(menu.getByRole("button", { name: /^Run context:/ })).not.toBeInTheDocument();
}

async function expectTerminalBlocked(thread: FakeThread) {
  await expect.element(page.getByText("printf 'workspace test'", { exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Run in terminal" }))
    .not.toBeInTheDocument();
  const ref = scopeThreadRef(ENVIRONMENT_ID, thread.id);
  const modifier = /Mac/.test(navigator.platform) ? "Meta" : "Control";
  await userEvent.keyboard(`{${modifier}>}j{/${modifier}}`);
  expect(
    selectThreadTerminalUiState(useTerminalUiStateStore.getState().terminalUiStateByThreadKey, ref)
      .terminalOpen,
  ).toBe(false);
}

it("offers only private directory actions in Home and non-project Job Chats", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await mount(stack, botRoute);
  for (const thread of [home, job]) {
    if (thread === job) await app.jobChat(job);
    await expectTerminalBlocked(thread);
    await trigger.click();
    await expect
      .element(menu.getByRole("heading", { name: "Bot Private Directory" }))
      .toBeVisible();
    await expect.element(menu.getByText(privatePath, { exact: true })).toBeVisible();
    await expect.element(menu.getByRole("heading", { name: "Host Resources" })).toBeVisible();
    await expect.element(menu.getByRole("button", { name: /^Open in / })).toBeVisible();
    await menu.getByRole("button", { name: "Choose editor" }).click();
    await expect
      .element(
        page.getByRole("menuitem", {
          name: editorLabelForPlatform("file-manager", navigator.platform),
          exact: true,
        }),
      )
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expectNoProjectActions();
  }
  expect(app.openTerminal).not.toHaveBeenCalled();
  expect(app.writeTerminal).not.toHaveBeenCalled();
});

it("switches project actions between the real assigned checkouts, Home, and ordinary threads", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await mount(stack, threadRoute(threadA));
  await trigger.click();
  await expect.element(menu.getByText("/workspace/project-a", { exact: true })).toBeVisible();
  await expect.element(menu.getByRole("heading", { name: "Project Workspace" })).toBeVisible();
  await expect
    .element(menu.getByRole("button", { name: "Run Run A checks", exact: true }))
    .toBeVisible();
  await app.navigate(threadB);
  await trigger.click();
  await expect.element(menu.getByText(worktreePath, { exact: true })).toBeVisible();
  await expect
    .element(menu.getByRole("button", { name: "Run Run B checks", exact: true }))
    .toBeVisible();
  await expect.element(menu.getByLabelText(/^Branch:/)).toBeVisible();
  await expect.element(menu.getByLabelText("Run context: task")).toBeVisible();
  await expect.element(menu.getByRole("group", { name: /^Git actions/ })).toBeVisible();
  expect(app.gitCwds.has(worktreePath)).toBe(true);
  await expect.element(menu.getByRole("heading", { name: "Host Resources" })).toBeVisible();
  await app.navigate(null);
  await trigger.click();
  await expect.element(menu.getByText(privatePath, { exact: true })).toBeVisible();
  await app.navigate(ordinary);
  await trigger.click();
  await expect
    .element(menu.getByRole("button", { name: "Run Run B checks", exact: true }))
    .toBeVisible();
  await expect
    .element(menu.getByRole("heading", { name: "Project Workspace" }))
    .not.toBeInTheDocument();
});

it("fails closed on revoked, stale or missing project scope", async () => {
  await using stack = new AsyncDisposableStack();
  const app = await mount(stack, `${botRoute}?chat=${chatId(projectJob)}`);
  await trigger.click();
  await expect.element(menu.getByText("/workspace/project-a", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("button", { name: "Run in terminal" })).toBeVisible();
  const viewWorktree = page.getByRole("button", { name: "View worktree" });
  await viewWorktree.click();
  const diffScope = page.getByRole("button", { name: /^Diff scope:/ });
  await expect.element(diffScope).toBeVisible();
  await diffScope.click();
  const branchChanges = page.getByRole("menuitemradio", { name: "Changes", exact: true });
  await expect.element(branchChanges).toBeVisible();
  expect(app.gitCwds.has(workerPath)).toBe(true);
  await app.revoke();
  await expect
    .element(
      page.getByRole("status").filter({ hasText: "Authorization for this project was revoked." }),
    )
    .toBeVisible();
  await expect.element(branchChanges).not.toBeInTheDocument();
  await expect.element(diffScope).not.toBeInTheDocument();
  await expect.element(viewWorktree).not.toBeInTheDocument();
  await expect.element(page.getByText(workerPath, { exact: true })).not.toBeInTheDocument();
  await expectTerminalBlocked(workerThread);
  await app.jobChat(projectJob);
  await expectTerminalBlocked(projectJob);
  const projectRef = scopeThreadRef(ENVIRONMENT_ID, projectJob.id);
  await act(() => useRightPanelStore.getState().open(projectRef, "files"));
  await expect
    .element(
      page.getByRole("status").filter({ hasText: "Authorization for this project was revoked." }),
    )
    .toBeVisible();
  expect(app.openTerminal).not.toHaveBeenCalled();
  expect(app.writeTerminal).not.toHaveBeenCalled();
  await trigger.click();
  await expect.element(menu.getByText("Authorization for this project was revoked.")).toBeVisible();
  await expect.element(menu.getByRole("button", { name: /^Open in / })).not.toBeInTheDocument();
  await expectNoProjectActions();
  await app.jobChat(stale);
  await trigger.click();
  await expect
    .element(menu.getByText("The Bot workspace is unknown or no longer matches this thread."))
    .toBeVisible();
  await app.jobChat(unavailable);
  await trigger.click();
  await expect.element(menu.getByText("This project workspace is unavailable.")).toBeVisible();
  await app.navigate(unauthorized);
  await trigger.click();
  await expect.element(menu.getByText("This Bot is not authorized for the project.")).toBeVisible();
  await expectNoProjectActions();
});
