import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotAutomationId,
  BotChatId,
  BotId,
  BotOccurrenceId,
  BotRolePresetId,
  BotRunId,
  BotWorkerId,
  DEFAULT_CLIENT_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  RuntimeRequestId,
  ThreadId,
  Y3_BOTS_WS_METHODS as methods,
  type BotAutomation,
  type BotCreateChatInput,
  type BotCreateInput,
  type BotDetail,
  type BotIndexEvent,
  type BotMigrateChatRuntimeInput,
  type BotRolePreset,
  type BotRun,
  type BotTaskItem,
  type BotUpdateInput,
  type BotWorker,
  type BotUpsertRolePresetInput,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent, type Locator } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The real app runs against a deterministic socket driver.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("preserves the exact Codey route through creation, presets, job chats, migration and settings", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1250, 900);
  const at = "2026-01-01T00:00:00.000Z";
  const providerId = ProviderInstanceId.make("codey");
  const subscription = "openai-codex/gpt-6.3-astra";
  const api = "openai/gpt-6.3-astra";
  const thread = threadWithHistory("bot-runtime-flows", 0);
  const codey = {
    ...CODEX_PROVIDER,
    instanceId: providerId,
    displayName: "Codey",
    driver: "codey",
    botCapabilities: {
      readOnlySandbox: "supported",
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
    },
    models: [subscription, api].map((slug) => ({
      slug,
      name: "GPT-6.3 Astra",
      isCustom: false,
      capabilities: null,
    })),
  };
  using _environment = installFakeEnvironment([thread], {
    botsEnabled: true,
    providers: [CODEX_PROVIDER, codey],
  });
  let detail: BotDetail | undefined;
  const jobCreated = Promise.withResolvers<void>();
  const botId = BotId.make("routed-bot");
  const chatId = BotChatId.make("routed-home");
  const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
  const create = vi.fn((input: BotCreateInput) => {
    detail = {
      bot: {
        ...input,
        id: botId,
        status: "active",
        role: input.role ?? "",
        enabledSkills: input.enabledSkills ?? [],
        enabledMcpServers: input.enabledMcpServers ?? [],
        permissionCeiling: "read-only",
        homeChatId: chatId,
        authVersion: 0,
        createdAt: at,
        updatedAt: at,
      },
      chats: [
        {
          id: chatId,
          botId,
          kind: "home",
          title: "Home Chat",
          threadId: thread.id,
          projectId: PROJECT_ID,
          workspaceLabel: "render",
          frozenModelSelection: input.defaultModelSelection,
          permissionCeiling: "read-only",
          status: "active",
          createdAt: at,
          updatedAt: at,
          archivedAt: null,
        },
      ],
      workers: [],
      items: [],
      memoryFiles: [],
      automations: [],
    };
    return Effect.succeed(detail);
  });
  const presets = new Map<BotRolePresetId, BotRolePreset>();
  const savePreset = vi.fn((input: BotUpsertRolePresetInput) => {
    const preset: BotRolePreset = {
      soul: "",
      permissionCeiling: "read-only",
      enabledSkills: [],
      enabledMcpServers: [],
      ...input,
      id: input.id ?? BotRolePresetId.make("routed-preset"),
      createdAt: at,
      updatedAt: at,
    };
    presets.set(preset.id, preset);
    return Effect.succeed(preset);
  });
  const createJob = vi.fn((input: BotCreateChatInput) => {
    if (!detail) throw new Error("Bot has not been created");
    const job = {
      ...detail.chats[0]!,
      kind: "job" as const,
      title: input.title,
      id: BotChatId.make("routed-job"),
      threadId: ThreadId.make("routed-job-thread"),
      frozenModelSelection: input.modelSelection ?? detail.bot.defaultModelSelection,
    };
    detail = { ...detail, chats: [...detail.chats, job] };
    jobCreated.resolve();
    return Effect.succeed(job);
  });
  const update = vi.fn((input: BotUpdateInput) => {
    if (!detail || !input.defaultModelSelection) throw new Error("Missing updated model");
    detail = {
      ...detail,
      bot: { ...detail.bot, defaultModelSelection: input.defaultModelSelection },
    };
    return Effect.succeed(detail.bot);
  });
  const migrateRuntime = vi.fn((input: BotMigrateChatRuntimeInput) => {
    const target = detail?.chats.find((chat) => chat.id === input.chatId);
    if (!target) throw new Error("Missing chat to migrate");
    return Effect.succeed({
      ...target,
      frozenModelSelection: input.modelSelection ?? target.frozenModelSelection,
    });
  });
  using _migrate = answerRpc(methods.migrateChatRuntime, migrateRuntime);
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.make({ type: "snapshot" as const, revision: 0, bots: [] }).pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.promise(() => jobCreated.promise).pipe(
            Effect.map(() => ({
              type: "delta" as const,
              fromRevision: 0,
              revision: 1,
              removed: [],
              upserted: [
                {
                  ...detail!.bot,
                  latestMessagePreview: null,
                  latestActivityAt: null,
                  needsYouCount: 0,
                  unreadCount: 0,
                  activeRunCount: 0,
                  runState: "idle" as const,
                },
              ],
            })),
          ),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  using _list = answerRpc(methods.list, () => Effect.succeed({ revision: 0, bots: [] }));
  using _setPreset = answerRpc(methods.upsertRolePreset, savePreset);
  using _getPresets = answerRpc(methods.listRolePresets, () =>
    Effect.succeed([...presets.values()]),
  );
  using _create = answerRpc(methods.create, create);
  using _createJob = answerRpc(methods.createChat, createJob);
  using _update = answerRpc(methods.update, update);
  using _get = answerRpc(methods.get, () => Effect.succeed(detail));
  using _runs = answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null }));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _screen = await render(<AppRoot router={router} />, { router: false });
  const modelPicker = (scope: Pick<Locator, "getByRole">) =>
    scope.getByRole("combobox", { name: "Model", exact: true });
  const subLabel = `GPT-6.3 Astra · ${subscription}`;
  const apiLabel = `GPT-6.3 Astra · ${api}`;
  const subOption = page.getByRole("option", {
    name: subLabel,
    exact: true,
  });
  const apiOption = page.getByRole("option", {
    name: apiLabel,
    exact: true,
  });
  async function pickModel(scope: Pick<Locator, "getByRole">, option: Locator) {
    const picker = modelPicker(scope);
    await userEvent.click(picker);
    await expect.element(subOption).toBeVisible();
    await expect.element(apiOption).toBeVisible();
    await userEvent.click(option);
  }

  await userEvent.click(page.getByRole("button", { name: "New Bot", exact: true }));
  const createBot = page.getByRole("dialog", { name: "New Bot" });
  await userEvent.fill(
    createBot.getByRole("textbox", { name: "Name", exact: true }),
    "Route test Bot",
  );
  await userEvent.click(createBot.getByRole("combobox", { name: "Provider", exact: true }));
  await userEvent.click(page.getByRole("option", { name: "Codey", exact: true }));
  await pickModel(createBot, subOption);
  await userEvent.click(createBot.getByRole("button", { name: "Save as role preset" }));
  const roles = page.getByRole("dialog", { name: "Manage role presets" });
  await expect.element(modelPicker(roles)).toHaveTextContent(subLabel);
  await pickModel(roles, apiOption);
  const saveRole = roles.getByRole("button", { name: "Save preset", exact: true });
  await userEvent.click(saveRole);
  await expect.element(roles.getByText("Role preset saved.")).toBeVisible();
  expect(savePreset.mock.lastCall?.[0].preferredModelSelection).toEqual({
    providerInstanceId: providerId,
    model: api,
  });
  await pickModel(roles, subOption);
  await userEvent.click(saveRole);
  await expect.element(roles.getByText("Role preset saved.")).toBeVisible();
  expect(savePreset.mock.lastCall?.[0].preferredModelSelection).toEqual({
    providerInstanceId: providerId,
    model: subscription,
  });
  await userEvent.click(roles.getByRole("button", { name: "Cancel", exact: true }));
  await expect.element(modelPicker(createBot)).toHaveTextContent(subLabel);
  await userEvent.click(createBot.getByRole("button", { name: "Create & Enable" }));
  await expect.element(page.getByRole("button", { name: "New Job Chat" })).toBeVisible();
  expect(create.mock.lastCall?.[0].defaultModelSelection).toEqual({
    providerInstanceId: providerId,
    model: subscription,
  });

  await userEvent.click(page.getByRole("button", { name: "New Job Chat" }));
  const job = page.getByRole("dialog", { name: "New Job Chat" });
  await expect.element(modelPicker(job)).toHaveTextContent(subLabel);
  await userEvent.fill(job.getByRole("textbox", { name: "Chat title", exact: true }), "API job");
  await pickModel(job, apiOption);
  await userEvent.click(job.getByRole("button", { name: "Create job chat" }));
  await expect.element(job).not.toBeInTheDocument();
  expect(createJob.mock.lastCall?.[0].modelSelection).toEqual({
    providerInstanceId: providerId,
    model: api,
  });

  await router.navigate({ to: `${route}?tab=settings` });
  const settings = page.getByRole("heading", { name: "Bot settings", exact: true });
  await expect.element(settings).toBeVisible();
  await expect.element(modelPicker(page)).toHaveTextContent(subLabel);
  await pickModel(page, apiOption);
  const saveSettings = page.getByRole("button", { name: "Save settings" });
  await userEvent.click(saveSettings);
  await expect.element(saveSettings).toBeDisabled();
  expect(update.mock.lastCall?.[0].defaultModelSelection).toEqual({
    providerInstanceId: providerId,
    model: api,
  });

  const runtimesHeading = page.getByRole("heading", { name: "Saved chat runtimes" });
  await expect.element(runtimesHeading).toBeVisible();
  const runtimes = page.elementLocator(runtimesHeading.element().closest("section")!);
  const savedJobTitle = runtimes.getByText("API job", { exact: true });
  await expect.element(savedJobTitle).toBeVisible();
  const savedJob = page.elementLocator(savedJobTitle.element().parentElement!);
  await expect.element(savedJob.getByText(`Codey · ${apiLabel}`, { exact: true })).toBeVisible();
  await userEvent.click(
    savedJob.getByRole("button", { name: "Migrate chat runtime", exact: true }),
  );
  const migrate = page.getByRole("dialog", { name: "Migrate chat runtime" });
  await expect.element(modelPicker(migrate)).toHaveTextContent(apiLabel);
  await pickModel(migrate, subOption);
  await expect.element(modelPicker(migrate)).toHaveTextContent(subLabel);
  await userEvent.click(migrate.getByRole("button", { name: "Migrate runtime", exact: true }));
  await expect.element(migrate).not.toBeInTheDocument();
  expect(migrateRuntime.mock.lastCall?.[0].modelSelection).toEqual({
    providerInstanceId: providerId,
    model: subscription,
  });
});

it("gates schedules and Worker sending by their saved targets, and re-authorizes unchanged skills", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1400, 1000);
  const at = "2026-01-01T00:00:00.000Z";
  const selection = { providerInstanceId: ProviderInstanceId.make("codey"), model: "fixture" };
  const workerSelection = {
    ...selection,
    providerInstanceId: ProviderInstanceId.make("old-codey"),
  };
  const defaultSelection = {
    ...selection,
    providerInstanceId: ProviderInstanceId.make("codey-v2"),
  };
  const codey = {
    ...CODEX_PROVIDER,
    instanceId: selection.providerInstanceId,
    driver: ProviderDriverKind.make("codey"),
    displayName: "Codey",
    auth: { status: "authenticated" },
    models: [{ slug: selection.model, name: "Fixture", isCustom: false, capabilities: null }],
    botCapabilities: {
      readOnlySandbox: "supported",
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
    },
  } as const;
  const homeThread = threadWithHistory("y3-bot-fixture-home", 1, {
    instanceId: selection.providerInstanceId,
    model: selection.model,
  });
  const workerThread = threadWithHistory("y3-bot-worker-fixture", 1, {
    instanceId: workerSelection.providerInstanceId,
    model: workerSelection.model,
  });
  using _environment = installFakeEnvironment([homeThread, workerThread], {
    botsEnabled: true,
    providers: [
      codey,
      {
        ...codey,
        instanceId: defaultSelection.providerInstanceId,
        displayName: "Codey v2",
        botCapabilities: {
          ...codey.botCapabilities,
          strictWritable: {
            protocolVersion: 2,
            sandbox: "workspace-write",
            backend: "darwin-seatbelt",
            approval: "acp_request_permission_once",
            approvalTools: ["edit", "write", "bash", "mcp"],
            mcpIsolation: "gateway_only",
            skillsIsolation: "allowlist_only",
            workerNetwork: "deny",
            runtimeModes: ["approval-required"],
            status: "supported",
            reasons: [],
          },
        },
      },
      {
        ...codey,
        instanceId: workerSelection.providerInstanceId,
        displayName: "Old Codey",
        botCapabilities: { ...codey.botCapabilities, readOnlySandbox: "unavailable" },
      },
    ],
    settings: { mcpGatewayEnabled: true },
    providerInstances: {
      [selection.providerInstanceId]: { driver: codey.driver, enabled: true, config: {} },
      [workerSelection.providerInstanceId]: { driver: codey.driver, enabled: true, config: {} },
      [defaultSelection.providerInstanceId]: { driver: codey.driver, enabled: true, config: {} },
    },
  });
  const botId = BotId.make("capability-targets");
  const homeId = BotChatId.make("fixture-home");
  const jobId = BotChatId.make("fixture-job");
  const home: BotDetail["chats"][number] = {
    id: homeId,
    botId,
    kind: "home",
    title: "Home Chat",
    threadId: homeThread.id,
    projectId: PROJECT_ID,
    workspaceLabel: "fixture",
    status: "active",
    frozenModelSelection: selection,
    permissionCeiling: "read-only",
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  };
  const job = {
    ...home,
    id: jobId,
    kind: "job",
    title: "Writable job",
    threadId: ThreadId.make("y3-bot-fixture-job"),
    permissionCeiling: "approval-required",
  } as const;
  const worker: BotWorker = {
    ...workerSelection,
    id: BotWorkerId.make("fixture-worker"),
    botId,
    chatId: homeId,
    originThreadId: homeThread.id,
    workerThreadId: workerThread.id,
    taskId: null,
    title: "Fixture Worker",
    worktreePath: null,
    branch: null,
    prUrl: null,
    permissionCeiling: "approval-required",
    status: "completed",
    waitingReason: null,
    summary: null,
    reportedBackAt: null,
    createdAt: at,
    updatedAt: at,
  };
  const enabledJob: BotAutomation = {
    id: BotAutomationId.make("job-live"),
    botId,
    name: "Job schedule",
    prompt: "Review",
    timezone: "UTC",
    destination: { type: "job_chat", jobChatId: jobId },
    enabled: true,
    scheduleKind: "recurring",
    schedule: { type: "fixed_time", timeOfDay: "09:00" },
    bounds: { maxTurns: 4, maxElapsedMs: 600_000, maxConcurrentWorkers: 0, maxQueueDepth: 1 },
    offlinePolicy: "skip",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: null,
    createdAt: at,
    updatedAt: at,
  };
  const failed: BotRun = {
    id: BotRunId.make("failed-job-run"),
    botId,
    automationId: enabledJob.id,
    chatId: jobId,
    targetThreadId: job.threadId,
    occurrenceId: BotOccurrenceId.make("failed-job-occurrence"),
    triggerKind: "manual",
    status: "failed",
    waitingReason: null,
    resultSummary: null,
    errorMessage: "Failed to start",
    startedAt: null,
    finishedAt: at,
    createdAt: at,
    updatedAt: at,
    configSnapshot: {
      modelSelection: selection,
      permissionCeiling: job.permissionCeiling,
      toolAllowlist: { skills: [], mcpServers: [] },
      bounds: enabledJob.bounds,
      timezone: "UTC",
      scheduledFor: null,
      prompt: enabledJob.prompt,
      authVersion: 0,
    },
  };
  const request: BotTaskItem = {
    kind: "runtime_request",
    request: {
      id: RuntimeRequestId.make("worker-request"),
      chatId: homeId,
      threadId: workerThread.id,
      status: "needs_you",
      waitingReason: "approval",
      createdAt: at,
    },
  };
  const detail: BotDetail = {
    bot: {
      id: botId,
      name: "Target fixture",
      role: "",
      avatar: { kind: "emoji", emoji: "🤖" },
      status: "active",
      hostEnvironmentId: ENVIRONMENT_ID,
      workspaceMode: "project",
      projectId: PROJECT_ID,
      homeChatId: homeId,
      authVersion: 0,
      defaultModelSelection: defaultSelection,
      permissionCeiling: "approval-required",
      enabledSkills: ["review"],
      enabledMcpServers: [],
      createdAt: at,
      updatedAt: at,
    },
    chats: [home, job],
    workers: [worker],
    items: [request],
    memoryFiles: [],
    automations: [
      {
        ...enabledJob,
        id: BotAutomationId.make("home-live"),
        name: "Home schedule",
        destination: { type: "home" },
      },
      enabledJob,
      {
        ...enabledJob,
        id: BotAutomationId.make("job-paused"),
        name: "Paused job schedule",
        enabled: false,
      },
    ],
  };
  const update = vi.fn((_input: BotUpdateInput) => Effect.succeed(detail.bot));
  const indexUpdate = Promise.withResolvers<BotIndexEvent>();
  const summary = {
    ...detail.bot,
    latestMessagePreview: null,
    latestActivityAt: null,
    unreadCount: 0,
    needsYouCount: 0,
    activeRunCount: 0,
    runState: "idle",
  } as const;
  let current = detail;
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.concat(
      Stream.succeed({ type: "snapshot", revision: 0, bots: [summary] } satisfies BotIndexEvent),
      Stream.concat(Stream.fromEffect(Effect.promise(() => indexUpdate.promise)), Stream.never),
    ),
  );
  using _list = answerRpc(methods.list, () => Effect.succeed({ revision: 0, bots: [summary] }));
  using _get = answerRpc(methods.get, () => Effect.succeed(current));
  using _runs = answerRpc(methods.listRuns, () =>
    Effect.succeed({ items: [failed], nextCursor: null }),
  );
  using _tasks = answerRpc(methods.listTasks, () =>
    Effect.succeed({ items: [request], nextCursor: null }),
  );
  using _update = answerRpc(methods.update, update);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [`${route}?tab=automations`] }));
  await router.load();
  await using _screen = await render(<AppRoot router={router} />, { router: false });

  const homeScheduleName = page.getByText("Home schedule", { exact: true });
  const jobScheduleName = page.getByText("Job schedule", { exact: true });
  await expect.element(homeScheduleName).toBeVisible();
  await expect.element(jobScheduleName).toBeVisible();
  const homeSchedule = page.elementLocator(homeScheduleName.element().closest("[id]")!);
  const jobSchedule = page.elementLocator(jobScheduleName.element().closest("[id]")!);
  await expect.element(homeSchedule.getByRole("button", { name: "Run now" })).toBeEnabled();
  await expect.element(jobSchedule.getByRole("button", { name: "Run now" })).toBeDisabled();
  await expect.element(page.getByRole("button", { name: "Run once", exact: true })).toBeDisabled();
  await expect
    .element(page.getByRole("switch", { name: "Enable Job schedule", exact: true }))
    .toBeEnabled();
  await expect
    .element(page.getByRole("switch", { name: "Enable Paused job schedule", exact: true }))
    .toBeDisabled();
  await expect
    .element(jobSchedule.getByText("Upgrade Codey for strict Bot v2", { exact: false }))
    .toBeVisible();
  await userEvent.click(jobSchedule.getByRole("button", { name: "Schedule actions" }));
  await expect.element(page.getByRole("menuitem", { name: "Delete schedule" })).toBeEnabled();
  await userEvent.click(page.getByRole("menuitem", { name: "Edit schedule" }));
  const editor = page.getByRole("dialog", { name: "Edit schedule" });
  await expect.element(editor.getByRole("button", { name: "Save schedule" })).toBeEnabled();
  await userEvent.click(editor.getByRole("button", { name: "Cancel", exact: true }));
  await userEvent.click(page.getByRole("button", { name: "New schedule", exact: true }));
  const newSchedule = page.getByRole("dialog", { name: "New schedule" });
  await userEvent.fill(newSchedule.getByRole("textbox", { name: "Schedule name" }), "New fixture");
  await userEvent.fill(
    newSchedule.getByRole("textbox", { name: "Scheduled prompt", exact: true }),
    "Review",
  );
  await expect.element(newSchedule.getByRole("button", { name: "Save schedule" })).toBeEnabled();
  await userEvent.click(newSchedule.getByRole("combobox", { name: "Destination" }));
  await userEvent.click(page.getByRole("option", { name: job.title, exact: true }));
  await expect.element(newSchedule.getByRole("button", { name: "Save schedule" })).toBeDisabled();
  await userEvent.click(newSchedule.getByRole("button", { name: "Cancel", exact: true }));

  await userEvent.click(page.getByRole("link", { name: "Tasks", exact: true }));
  await userEvent.click(page.getByRole("link", { name: "Inspect approval" }));
  expect(router.state.location.search).toMatchObject({ chat: homeId, worker: worker.id });
  await expect.element(page.getByRole("heading", { name: "Worker details" })).toBeVisible();
  await expect
    .element(page.getByText("The strict read-only sandbox is unavailable.", { exact: false }))
    .toBeVisible();
  const workerEditor = page.getByRole("textbox", { name: `Message ${workerThread.title}` });
  await userEvent.fill(workerEditor, "Try to follow up");
  const blockedSend = page.getByRole("button", {
    name: /^The strict read-only sandbox is unavailable/,
  });
  await expect.element(blockedSend).toBeDisabled();
  await userEvent.click(page.getByRole("button", { name: /Back to Target fixture/ }));
  await expect.element(page.getByText("Fixture Worker", { exact: true }).last()).toBeVisible();
  current = {
    ...detail,
    workers: [
      {
        ...worker,
        latestFollowupRunId: BotRunId.make("last-owner-followup"),
        summary: "Follow-up changed the checkout",
        reportedBackAt: at,
      },
    ],
  };
  indexUpdate.resolve({
    type: "delta",
    fromRevision: 0,
    revision: 1,
    upserted: [summary],
    removed: [],
  });
  await expect.element(page.getByText("Latest follow-up", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Follow-up changed the checkout", { exact: true }))
    .toBeVisible();
  const homeEditor = page.getByRole("textbox", { name: `Message ${homeThread.title}` });
  await userEvent.fill(homeEditor, "A supported follow-up");
  await expect
    .element(page.getByRole("button", { name: "Submit message", exact: true }))
    .toBeEnabled();
  await userEvent.click(page.getByRole("button", { name: "Take over", exact: true }));
  await expect.element(blockedSend).toBeDisabled();

  await userEvent.click(page.getByRole("link", { name: "Settings", exact: true }));
  const authorize = page.getByRole("button", { name: "Re-authorize skills" });
  await userEvent.click(authorize);
  const confirm = page.getByRole("alertdialog", { name: "Re-authorize the current skill files?" });
  await userEvent.click(confirm.getByRole("button", { name: "Cancel", exact: true }));
  expect(update).not.toHaveBeenCalled();
  await userEvent.click(authorize);
  await userEvent.click(confirm.getByRole("button", { name: "Confirm", exact: true }));
  await expect.element(page.getByText("Skills re-authorized.", { exact: true })).toBeVisible();
  expect(update).toHaveBeenCalledExactlyOnceWith({
    botId,
    enabledSkills: ["review"],
    reauthorizeSkills: true,
    expectedUpdatedAt: at,
  });
});
