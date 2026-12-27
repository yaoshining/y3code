import { createMemoryHistory } from "@tanstack/react-router";
import {
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  BotAutomationId,
  BotChatId,
  BotId,
  BotOccurrenceId,
  BotRunId,
  DEFAULT_CLIENT_SETTINGS,
  Y3BotsError,
  Y3_BOTS_WS_METHODS as methods,
  type BotAutomation,
  type BotChat,
  type BotChatDeletePreview,
  type BotChatDeletionReport,
  type BotDeleteChatInput,
  type BotDetail,
  type BotGetChatDeletionReportInput,
  type BotIndexEvent,
  type BotRenameChatInput,
  type BotRunSummary,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { toastManager } from "~/components/ui/toast";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import { useComposerDraftStore } from "~/composerDraftStore";
import { readThreadShell } from "~/state/entities";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  deleteFakeThread,
  dispatchedCommands,
  installFakeEnvironment,
  publishFakeThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Render the real app above an in-process environment.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-01-01T00:00:00.000Z";
const botId = BotId.make("lifecycle-bot");
const homeId = BotChatId.make("lifecycle-home");
const jobId = BotChatId.make("lifecycle-job");
const assignedId = BotChatId.make("lifecycle-assigned");
const automationId = BotAutomationId.make("lifecycle-automation");
const runId = BotRunId.make("lifecycle-run");
const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
const worktreePath = "/workspace/render/.worktrees/job";
const homeThread = { ...threadWithHistory(`y3-bot-${homeId}`, 0), title: "Home Chat" };
const jobThread = {
  ...threadWithHistory(`y3-bot-${jobId}`, 0),
  title: "Inbox triage",
  worktreePath,
};
const assignedThread = {
  ...threadWithHistory("lifecycle-ordinary", 0),
  title: "Ordinary project thread",
  authorityEpoch: 1,
  botAssigned: true,
};
const jobRef = { environmentId: ENVIRONMENT_ID, threadId: jobThread.id };
const assignedRef = { environmentId: ENVIRONMENT_ID, threadId: assignedThread.id };
const button = (name: string) => page.getByRole("button", { name, exact: true });
const heading = (name: string) => page.getByRole("heading", { name, exact: true, level: 1 });
const history = page.getByRole("dialog", { name: "Chat history" });
const includes = (pattern: string) => page.getByText(pattern, { exact: true });

async function setup(
  stack: AsyncDisposableStack,
  start: "home" | "job" | "cold-assigned",
  withReports = false,
) {
  const coldStart = start === "cold-assigned";
  let settingsWrite = true;
  const { innerWidth, innerHeight } = window;
  stack.defer(() => page.viewport(innerWidth, innerHeight));
  await page.viewport(1250, 960);
  const toasts = vi.spyOn(toastManager, "add");
  stack.defer(() => {
    for (const result of toasts.mock.results)
      if (result.type === "return") toastManager.close(result.value);
    toasts.mockRestore();
  });
  stack.use(
    installFakeEnvironment(
      [
        homeThread,
        jobThread,
        coldStart ? { ...assignedThread, botAssigned: false } : assignedThread,
      ],
      {
        botsEnabled: true,
        acceptCommands: true,
        sessionScopes: () =>
          AuthStandardClientScopes.filter(
            (scope) => settingsWrite || scope !== AuthSettingsWriteScope,
          ),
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
    workspaceLabel: "Bot Home",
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
    title: jobThread.title,
    threadId: jobThread.id,
    projectId: PROJECT_ID,
    workspaceLabel: "render",
  };
  const assigned: BotChat = {
    ...job,
    kind: "assigned",
    id: assignedId,
    title: assignedThread.title,
    threadId: assignedThread.id,
  };
  const schedule: BotAutomation = {
    id: automationId,
    botId,
    name: "Daily triage",
    prompt: "Triage",
    scheduleKind: "recurring",
    schedule: { type: "interval", everyMs: 3_600_000 },
    timezone: "UTC",
    enabled: true,
    destination: { type: "job_chat", jobChatId: jobId },
    offlinePolicy: "skip",
    bounds: { maxTurns: 5, maxElapsedMs: 60_000, maxConcurrentWorkers: 1, maxQueueDepth: 2 },
    createdAt: at,
    updatedAt: at,
    nextRunAt: at,
    lastRunAt: null,
    lastRunStatus: null,
  };
  const coordinated: BotRunSummary = {
    id: runId,
    botId,
    chatId: jobId,
    targetThreadId: jobThread.id,
    triggerKind: "manual",
    source: "coordinator",
    occurrenceId: BotOccurrenceId.make("triage"),
    title: job.title,
    status: "completed",
    waitingReason: null,
    resultSummary: "Coordinator task result",
    errorMessage: null,
    startedAt: at,
    finishedAt: at,
    createdAt: at,
    updatedAt: at,
  };
  let detail: BotDetail = {
    bot: {
      id: botId,
      homeChatId: homeId,
      hostEnvironmentId: ENVIRONMENT_ID,
      name: "Lifecycle Bot",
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
    chats: [home, job, assigned],
    authorizedProjectIds: [PROJECT_ID],
    workers: [],
    items: [],
    memoryFiles: [],
    automations: [schedule],
    ...(withReports
      ? {
          homeJobReports: (
            [
              ["completed", "Job digest done", "03"],
              ["needs_you", "Job needs your approval", "02"],
              ["failed", "Job digest failed", "01"],
            ] as const
          ).map(([eventKind, summary, seconds]) => ({
            reportId: seconds,
            botId,
            jobChatId: jobId,
            jobTitle: job.title,
            projectId: PROJECT_ID,
            runId,
            eventKind,
            summary,
            createdAt: `2026-01-01T00:00:${seconds}.000Z`,
          })),
        }
      : {}),
  };
  const summary = {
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
  let emit: ((event: BotIndexEvent) => void) | undefined;
  const sendIndex = () =>
    emit?.({
      type: "snapshot",
      revision,
      bots: [summary],
      assignments: [
        { ...assignedRef, authorityEpoch: 1, botId, botName: summary.name, chatId: assignedId },
      ],
    });
  const publish = () =>
    emit?.({ type: "delta", fromRevision: revision++, revision, upserted: [summary], removed: [] });
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent>((queue) =>
        Effect.sync(() => {
          emit = (event) => {
            Queue.offerUnsafe(queue, event);
          };
          if (!coldStart) sendIndex();
        }),
      ),
    ),
  );
  const rename = vi.fn((input: BotRenameChatInput): Effect.Effect<BotChat, Y3BotsError> =>
    Effect.sync(() => {
      const renamed = updateJob({ title: input.title });
      publishFakeThread({ ...jobThread, title: input.title });
      return renamed;
    }),
  );
  function updateJob(patch: Partial<BotChat>) {
    const next = { ...detail.chats.find(({ id }) => id === jobId)!, ...patch };
    detail = {
      ...detail,
      chats: detail.chats.map((chat) => (chat.id === jobId ? next : chat)),
      ...(patch.status === "archived" ? { automations: [{ ...schedule, enabled: false }] } : {}),
    };
    publish();
    return next;
  }
  function deleteJob() {
    detail = {
      ...detail,
      chats: detail.chats.filter(({ id }) => id !== jobId),
      automations: [
        { ...schedule, enabled: false, needsRetarget: true, destination: { type: "job_chat" } },
      ],
    };
    publish();
  }
  const preserve = {
    path: worktreePath,
    reasons: ["dirty", "unpushed_commits", "unmerged_or_unverified", "shared_reference"],
  };
  let version = 1;
  const preview = vi.fn((): Effect.Effect<BotChatDeletePreview> =>
    Effect.sync(() => ({
      botId,
      chatId: jobId,
      disposition: "deletable",
      impactVersion: `impact-${version}`,
      activeRuns: version,
      queuedMessages: 3,
      workers: 2,
      automations: 1,
      worktrees: [
        { ...preserve, disposition: "preserve" },
        { path: "/workspace/render/.worktrees/clean", reasons: [], disposition: "reclaimable" },
      ],
    })),
  );
  const report: BotChatDeletionReport = {
    botId,
    chatId: jobId,
    deletionId: "report-1",
    status: "completed",
    preservedWorktrees: [preserve],
    completedSteps: [],
    updatedAt: at,
  };
  const remove = vi.fn((input: BotDeleteChatInput) =>
    Effect.gen(function* () {
      expect(input.impactVersion).toBe(`impact-${version}`);
      if (version++ === 1) return yield* new Y3BotsError({ code: "impact_changed", botId });
      deleteJob();
      return report;
    }),
  );
  const readReport = vi.fn((input: BotGetChatDeletionReportInput) =>
    Effect.succeed(
      input.deletionId === report.deletionId
        ? {
            ...report,
            preservedWorktrees: [
              ...report.preservedWorktrees,
              { path: "/workspace/render/.worktrees/rechecked", reasons: ["shared_reference"] },
            ],
          }
        : null,
    ),
  );
  const send = vi.fn(() => Effect.die("A passive report must not send a prompt"));
  stack.use(answerRpc(methods.get, () => Effect.sync(() => detail)));
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision, bots: [summary] })));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  stack.use(
    answerRpc(methods.listTasks, () =>
      Effect.succeed({ items: [{ kind: "run", run: coordinated }], nextCursor: null }),
    ),
  );
  stack.use(answerRpc(methods.markChatRead, () => Effect.undefined));
  stack.use(answerRpc(methods.sendChatMessage, send));
  stack.use(answerRpc(methods.renameChat, rename));
  stack.use(
    answerRpc(methods.archiveChat, () =>
      Effect.sync(() => {
        return updateJob({ status: "archived", archivedAt: at });
      }),
    ),
  );
  stack.use(
    answerRpc(methods.restoreChat, () =>
      Effect.sync(() => updateJob({ status: "active", archivedAt: null })),
    ),
  );
  stack.use(answerRpc(methods.previewDeleteChat, preview));
  stack.use(answerRpc(methods.deleteChat, remove));
  stack.use(answerRpc(methods.getChatDeletionReport, readReport));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [
        coldStart
          ? `/${ENVIRONMENT_ID}/${assignedThread.id}`
          : start === "job"
            ? `${route}?chat=${jobId}`
            : route,
      ],
    }),
  );
  await router.load();
  return {
    router,
    rename,
    remove,
    preview,
    readReport,
    send,
    report,
    deleteJob,
    updateJob,
    sendIndex,
    updateSettingsWrite(allowed: boolean) {
      settingsWrite = allowed;
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
    },
  };
}

async function jobAction(name: string, fromHistory = false) {
  await (fromHistory ? history : page).getByRole("button", { name: "Job Chat actions" }).click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

it("renders passive Home reports in timeline order and opens their Job Chat without sending a prompt", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, send, updateJob, deleteJob } = await setup(stack, "home", true);
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const articles = screen
    .getByRole("article")
    .filter({ has: page.getByRole("heading", { name: jobThread.title }) });
  await expect.element(articles.nth(2)).toBeVisible();
  expect(articles.all().map((card) => card.element().textContent)).toEqual([
    expect.stringMatching(/Failed.*render.*Job digest failed.*Open Job Chat/s),
    expect.stringMatching(/Needs you.*render.*Job needs your approval.*Open Job Chat/s),
    expect.stringMatching(/Completed.*render.*Job digest done.*Open Job Chat/s),
  ]);
  await articles.nth(1).getByRole("button", { name: "Open Job Chat" }).click();
  await expect.element(heading(jobThread.title)).toBeVisible();
  expect(router.state.location.search).toEqual({ chat: jobId });
  expect(includes("Job needs your approval").query()).toBeNull();
  await page.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Inbox triage Coordinator/ }))
    .toBeVisible();
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: {},
  });
  updateJob({ status: "archived", archivedAt: at });
  await expect.element(articles.nth(1).getByText("Archived", { exact: true })).toBeVisible();
  await expect
    .element(articles.nth(1).getByRole("button", { name: "Open Job Chat" }))
    .toBeVisible();
  deleteJob();
  await expect.element(articles.nth(1).getByText("Job Chat deleted")).toBeVisible();
  expect(articles.nth(1).getByRole("button", { name: "Open Job Chat" }).query()).toBeNull();
  expect(send).not.toHaveBeenCalled();
  expect(dispatchedCommands()).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ type: "message.dispatch" })]),
  );
});

it("renames across header, history and Tasks and archives/restores without discarding the worktree", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, rename, remove, updateJob } = await setup(stack, "job");
  const renameFailure = new Y3BotsError({ code: "internal", detail: "/private/rename" });
  rename.mockImplementationOnce(() => Effect.fail(renameFailure));
  let archiveAttempts = 0;
  let restoreAttempts = 0;
  stack.use(
    answerRpc(methods.archiveChat, () =>
      ++archiveAttempts === 1
        ? Effect.fail(new Y3BotsError({ code: "internal", detail: "/private/archive" }))
        : Effect.sync(() => updateJob({ status: "archived", archivedAt: at })),
    ),
  );
  stack.use(
    answerRpc(methods.restoreChat, () =>
      ++restoreAttempts === 1
        ? Effect.fail(new Y3BotsError({ code: "internal", detail: "/private/restore" }))
        : Effect.sync(() => updateJob({ status: "active", archivedAt: null })),
    ),
  );
  useComposerDraftStore.getState().setPrompt(jobRef, "Keep this draft when archived");
  stack.defer(() => useComposerDraftStore.getState().clearDraftThread(jobRef));
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Rename Job Chat");
  const dialog = page.getByRole("dialog", { name: "Rename Job Chat" });
  const title = dialog.getByRole("textbox", { name: "Chat title", exact: true });
  await title.fill("   ");
  await expect.element(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await title.fill("  Triage revised  ");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.element(dialog.getByText("Could not rename Job Chat. Try again.")).toBeVisible();
  await expect.element(title).toHaveValue("  Triage revised  ");
  expect(includes("/private/rename").query()).toBeNull();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.element(heading("Triage revised")).toBeVisible();
  expect(rename).toHaveBeenCalledTimes(2);
  expect(rename).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: "Triage revised",
      botId,
      chatId: jobId,
      clientRequestId: expect.any(String),
    }),
  );
  await screen.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Triage revised Coordinator/ }))
    .toBeVisible();
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await button("Chat history").first().click();
  await expect.element(history.getByText("Triage revised")).toBeVisible();
  await jobAction("Archive Job Chat", true);
  await expect.element(history.getByText("Could not archive Job Chat. Try again.")).toBeVisible();
  await jobAction("Archive Job Chat", true);
  await expect.element(history.getByRole("heading", { name: "Archived chats" })).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(jobRef)?.prompt).toBe(
    "Keep this draft when archived",
  );
  await history.getByRole("button", { name: "Close" }).click();
  await expect.element(heading("Home Chat")).toBeVisible();
  await page.getByRole("link", { name: "Automations", exact: true }).click();
  await expect.element(page.getByText(/The destination Job Chat is archived/)).toBeVisible();
  await expect.element(page.getByRole("switch", { name: "Enable Daily triage" })).toBeDisabled();
  await page.getByRole("link", { name: "Chat", exact: true }).click();
  await button("Chat history").first().click();
  await jobAction("Restore", true);
  await expect.element(history.getByText("Could not restore Job Chat. Try again.")).toBeVisible();
  await jobAction("Restore", true);
  await expect
    .element(history.getByRole("heading", { name: "Archived chats" }))
    .not.toBeInTheDocument();
  expect(
    readThreadShell({ environmentId: ENVIRONMENT_ID, threadId: jobThread.id })?.worktreePath,
  ).toBe(worktreePath);
  expect(remove).not.toHaveBeenCalled();
});

it("requires fresh confirmation after changed impact and keeps the report open on returning Home", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, remove, preview, readReport } = await setup(stack, "job");
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Permanently delete Job Chat");
  const dialog = page.getByRole("dialog", { name: "Permanently delete Job Chat" });
  const confirm = dialog.getByRole("button", { name: "Permanently delete", exact: true });
  const consent = dialog.getByRole("checkbox", { name: /I reviewed the impact/ });
  await expect.element(confirm).toBeDisabled();
  expect(
    dialog
      .getByRole("definition")
      .all()
      .map((entry) => entry.element().textContent),
  ).toEqual(["1", "3", "2", "1", "2"]);
  await expect.element(dialog.getByText("Clean worktree · eligible for cleanup")).toBeVisible();
  await expect.element(dialog.getByText("This worktree has uncommitted changes.")).toBeVisible();
  expect(remove).not.toHaveBeenCalled();
  await consent.click();
  await confirm.click();
  await expect
    .element(
      dialog.getByText("The impact changed. Review the updated preview and confirm again.", {
        exact: true,
      }),
    )
    .toBeVisible();
  await expect.element(dialog.getByRole("definition").first()).toBeVisible();
  expect(dialog.getByRole("definition").first().element().textContent).toBe("2");
  await expect.element(confirm).toBeDisabled();
  await expect.element(consent).not.toBeChecked();
  expect(preview).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledTimes(1);
  await consent.click();
  await confirm.click();
  const report = page.getByRole("dialog", { name: "Job Chat deletion report" });
  await expect.element(report.getByText(worktreePath, { exact: true })).toBeVisible();
  await expect.element(report.getByText("This worktree is shared.")).toBeVisible();
  expect(remove.mock.calls[0]![0].clientRequestId).not.toBe(
    remove.mock.calls[1]![0].clientRequestId,
  );
  await report.getByRole("button", { name: "Re-check report" }).click();
  await expect
    .element(report.getByText("/workspace/render/.worktrees/rechecked", { exact: true }))
    .toBeVisible();
  expect(readReport).toHaveBeenCalledExactlyOnceWith({
    botId,
    chatId: jobId,
    deletionId: "report-1",
  });
  await report.getByRole("button", { name: "Close", exact: true }).last().click();
  expect(router.state.location.search).toEqual({});
  await expect
    .element(screen.getByRole("heading", { name: "Home Chat", exact: true, level: 1 }))
    .toBeVisible();
  await screen.getByRole("link", { name: "Automations", exact: true }).click();
  await expect.element(screen.getByText(/The destination Job Chat was deleted/)).toBeVisible();
  await expect.element(page.getByRole("switch", { name: "Enable Daily triage" })).toBeDisabled();
});

it("protects Home Chat and keeps ordinary assigned threads on the Unassign path", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, preview, remove } = await setup(stack, "home");
  // AppRoot owns the router and locale.
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(heading("Home Chat")).toBeVisible();
  expect(button("Job Chat actions").query()).toBeNull();
  await button("Chat history").first().click();
  await expect.element(history.getByText("Home Chat", { exact: true })).toBeVisible();
  expect(history.getByRole("button", { name: "Job Chat actions" }).all()).toHaveLength(1);
  expect(history.getByText(assignedThread.title).query()).toBeNull();
  await history.getByRole("button", { name: "Close" }).click();
  await expect
    .element(screen.getByRole("link", { name: assignedThread.title, exact: true }).last())
    .toBeVisible();
  await expect.element(button("Unassign (take over myself)").last()).toBeVisible();
  expect(button("Job Chat actions").query()).toBeNull();
  expect(preview).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  await router.navigate({
    to: "/$environmentId/$threadId",
    params: { environmentId: ENVIRONMENT_ID, threadId: assignedThread.id },
  });
  const unassign = page.getByRole("menuitem", { name: "Unassign (take over myself)" });
  const deleteItem = page.getByRole("menuitem", { name: /^Delete(?:…)?$/ });
  await button(`Thread actions for ${assignedThread.title}`).click();
  await expect.element(unassign).toBeVisible();
  expect(deleteItem.query()).toBeNull();
  await page
    .getByRole("menu")
    .first()
    .element()
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  const row = page
    .getByTestId("sidebar-row-card")
    .filter({ hasText: assignedThread.title })
    .first();
  await row.click({ button: "right" });
  await expect.element(unassign).toBeVisible();
  expect(deleteItem.query()).toBeNull();
});

it("hides generic Delete before the Bot index arrives, then exposes Unassign from the index", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, sendIndex } = await setup(stack, "cold-assigned");
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  const actions = button(`Thread actions for ${assignedThread.title}`);
  const menu = page.getByRole("menu");
  const genericDelete = page.getByRole("menuitem", { name: "Delete", exact: true });
  const unassign = page.getByRole("menuitem", { name: "Unassign (take over myself)" });
  await actions.click();
  await expect.element(menu).toBeVisible();
  expect(genericDelete.query()).toBeNull();
  expect(unassign.query()).toBeNull();
  menu.element().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  sendIndex();
  await expect
    .element(page.getByText("Assigned to Lifecycle Bot", { exact: true }).first())
    .toBeVisible();
  await actions.click();
  await expect.element(unassign).toBeVisible();
  expect(genericDelete.query()).toBeNull();
});

const deletionDialog = page.getByRole("dialog", { name: "Permanently delete Job Chat" });
const deletionConsent = deletionDialog.getByRole("checkbox", { name: /I reviewed the impact/ });
const deletionReport = page.getByRole("dialog", { name: "Job Chat deletion report" });
const retargetGuidance =
  "Choose Home Chat or an active Job Chat. To use a new Job Chat, create it from the Chat tab, then return to select it.";

async function confirmJobDeletion() {
  await jobAction("Permanently delete Job Chat");
  await deletionConsent.click();
  await deletionDialog.getByRole("button", { name: "Permanently delete", exact: true }).click();
}

it("keeps the Bot mounted across thread removal before the delete response, then clears the draft and preview", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, report, deleteJob } = await setup(stack, "job");
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<BotChatDeletionReport>();
  stack.use(
    answerRpc(methods.deleteChat, () =>
      Effect.promise(() => {
        started.resolve();
        return reply.promise;
      }),
    ),
  );
  const pixel = Uint8Array.from(
    atob(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1sAAAAASUVORK5CYII=",
    ),
    (char) => char.charCodeAt(0),
  );
  const file = new File([pixel], "draft.png", { type: "image/png" });
  const previewUrl = URL.createObjectURL(file);
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  stack.defer(() => {
    revoke.mockRestore();
    URL.revokeObjectURL(previewUrl);
    useComposerDraftStore.getState().clearDraftThread(jobRef);
  });
  useComposerDraftStore.getState().setPrompt(jobRef, "Delete this draft");
  useComposerDraftStore.getState().addImages(jobRef, [
    {
      type: "image",
      id: "job-draft-file",
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      file,
      previewUrl,
    },
  ]);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(heading(jobThread.title)).toBeVisible();
  const composer = page.getByTestId("composer-editor");
  await expect.element(composer).toBeInTheDocument();
  await confirmJobDeletion();
  await started.promise;
  deleteFakeThread(jobThread);
  await expect.element(composer).not.toBeInTheDocument();
  expect(readThreadShell(jobRef)).toBeNull();
  expect(router.state.location.pathname).toBe(route);
  expect(router.state.location.search).toEqual({ chat: jobId });
  await expect.element(deletionDialog).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(jobRef)?.images).toHaveLength(1);
  deleteJob();
  reply.resolve(report);
  await expect.element(deletionReport.getByText(worktreePath, { exact: true })).toBeVisible();
  expect(useComposerDraftStore.getState().getComposerDraft(jobRef)).toBeNull();
  expect(revoke).toHaveBeenCalledWith(previewUrl);
  await deletionReport.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect.element(heading("Home Chat")).toBeVisible();
});

it.each(["delete", "archive"] as const)(
  "a pending %s cannot hijack navigation to Automations",
  async (kind) => {
    await using stack = new AsyncDisposableStack();
    const { router, report, deleteJob, updateJob } = await setup(stack, "job");
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    stack.use(
      answerRpc(kind === "delete" ? methods.deleteChat : methods.archiveChat, () =>
        Effect.promise(async () => {
          started.resolve();
          await finish.promise;
          if (kind === "archive") return updateJob({ status: "archived", archivedAt: at });
          deleteJob();
          return report;
        }),
      ),
    );
    await using screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    if (kind === "delete") await confirmJobDeletion();
    else await jobAction("Archive Job Chat");
    await started.promise;
    await router.navigate({
      to: "/bots/$environmentId/$botId",
      params: { environmentId: ENVIRONMENT_ID, botId },
      search: { tab: "automations", chat: jobId },
    });
    await expect.element(heading("Automations")).toBeVisible();
    finish.resolve();
    await expect
      .element(
        screen.getByText(
          `The destination Job Chat ${kind === "archive" ? "is archived" : "was deleted"}`,
          { exact: false },
        ),
      )
      .toBeVisible();
    expect(router.state.location.search).toEqual({ tab: "automations", chat: jobId });
    expect(deletionReport.query()).toBeNull();
  },
);

it("forgets a delete confirmation when navigating between chats", async () => {
  await using stack = new AsyncDisposableStack();
  const { router } = await setup(stack, "job");
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Permanently delete Job Chat");
  await deletionConsent.click();
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: {},
  });
  await expect.element(deletionDialog).not.toBeInTheDocument();
  await router.history.back();
  await expect.element(heading(jobThread.title)).toBeVisible();
  await jobAction("Permanently delete Job Chat");
  await expect.element(deletionConsent).not.toBeChecked();
});

it("sanitizes unknown report details and discards a cached receipt on permission downgrade", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, report, updateSettingsWrite, preview } = await setup(stack, "job");
  const secret = "/private/job-deletion-diagnostics";
  let failPreview = true;
  stack.use(
    answerRpc(methods.previewDeleteChat, () =>
      failPreview ? Effect.fail(new Y3BotsError({ code: "internal", detail: secret })) : preview(),
    ),
  );
  stack.use(
    answerRpc(methods.deleteChat, () =>
      Effect.succeed({
        ...report,
        status: "failed",
        lastError: secret,
        preservedWorktrees: [
          {
            path: worktreePath,
            branch: "private-branch",
            prUrl: "https://example.test/private-pr",
            reasons: [secret],
          },
        ],
      }),
    ),
  );
  stack.use(
    answerRpc(methods.getChatDeletionReport, () =>
      Effect.fail(new Y3BotsError({ code: "internal", detail: secret })),
    ),
  );
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await jobAction("Permanently delete Job Chat");
  await expect
    .element(deletionDialog.getByText("Could not check the deletion impact."))
    .toBeVisible();
  expect(includes(secret).query()).toBeNull();
  failPreview = false;
  await deletionDialog.getByRole("button", { name: "Retry" }).click();
  await deletionConsent.click();
  await deletionDialog.getByRole("button", { name: "Permanently delete", exact: true }).click();
  await expect.element(deletionReport.getByText("Cleanup could not be confirmed.")).toBeVisible();
  await deletionReport.getByRole("button", { name: "Re-check report" }).click();
  await expect
    .element(deletionReport.getByText("Could not load the deletion report."))
    .toBeVisible();
  expect(includes(secret).query()).toBeNull();
  await expect.element(deletionReport.getByText("private-branch")).toBeVisible();
  updateSettingsWrite(false);
  await expect
    .element(deletionDialog.getByText("This connection cannot delete Job Chats."))
    .toBeVisible();
  for (const value of [worktreePath, "private-branch", "https://example.test/private-pr"])
    expect(includes(value).query()).toBeNull();
  updateSettingsWrite(true);
  await expect.element(deletionConsent).toBeVisible();
  expect(deletionReport.query()).toBeNull();
});

it("keeps an open Automation editor and its unsaved input after the selected Job Chat is removed", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, deleteJob } = await setup(stack, "job");
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await screen.getByRole("link", { name: "Automations", exact: true }).click();
  await button("Schedule actions").click();
  await page.getByRole("menuitem", { name: "Edit schedule" }).click();
  const editor = page.getByRole("dialog", { name: "Edit schedule" });
  const name = editor.getByRole("textbox", { name: "Schedule name" });
  await name.fill("Unsaved changes");
  deleteFakeThread(jobThread);
  deleteJob();
  await expect.element(editor.getByText(retargetGuidance)).toBeVisible();
  await expect.element(name).toHaveValue("Unsaved changes");
  await expect.element(editor.getByRole("button", { name: "Save schedule" })).toBeDisabled();
  await editor.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect.element(heading("Automations")).toBeVisible();
  await screen.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect.element(heading("Tasks")).toBeVisible();
  expect(router.state.location.search).toEqual({ tab: "tasks" });
});

it("keeps Tasks usable when a remote deletion removes its selected chat", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, deleteJob } = await setup(stack, "job");
  await using screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await screen.getByRole("link", { name: "Tasks", exact: true }).click();
  await expect
    .element(page.getByRole("button", { name: /Inbox triage Coordinator/ }))
    .toBeVisible();
  deleteFakeThread(jobThread);
  deleteJob();
  const chatTab = screen.getByRole("link", { name: "Chat", exact: true });
  await expect.element(chatTab).toHaveAttribute("href", route);
  await expect.element(heading("Tasks")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: /Inbox triage Coordinator/ }))
    .toBeVisible();
  expect(router.state.location.search).toEqual({ tab: "tasks", chat: jobId });
});
