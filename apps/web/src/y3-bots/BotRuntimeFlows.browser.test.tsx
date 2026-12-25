import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotChatId,
  BotId,
  BotRolePresetId,
  DEFAULT_CLIENT_SETTINGS,
  ProviderInstanceId,
  ThreadId,
  Y3_BOTS_WS_METHODS as methods,
  type BotCreateChatInput,
  type BotCreateInput,
  type BotDetail,
  type BotMigrateChatRuntimeInput,
  type BotRolePreset,
  type BotUpdateInput,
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
