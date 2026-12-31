import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotChatId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotDetail,
  type BotIndexEvent,
  type BotIndexSnapshot,
  type BotSummary,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { BotProviderCapabilityReason } from "@t3tools/contracts/botProviderCapabilities";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { providerManualRefreshStampAtom } from "~/state/server";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { closeCreateBot } from "./CreateBotDialog";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Use the production dialogs, views and atoms with a deterministic socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-01-01T00:00:00.000Z";
const signedOutId = ProviderInstanceId.make("signed-out");

async function renderBotAuthStates(
  stack: AsyncDisposableStack,
  rejection: BotProviderCapabilityReason = "provider_unauthenticated",
) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(1250, 900);
  const models = [{ slug: "fixture", name: "Fixture", isCustom: false, capabilities: null }];
  const verified = {
    readOnlySandbox: "supported",
    mcpIsolation: "gateway_only",
    skillsIsolation: "allowlist_only",
  };
  const providers = [
    CODEX_PROVIDER,
    {
      ...CLAUDE_PROVIDER,
      instanceId: signedOutId,
      displayName: "Signed-out Claude",
      auth: { status: "unauthenticated" },
      status: "error",
      models,
      botCapabilities: { ...verified, authState: "unauthenticated" },
    },
    {
      ...CLAUDE_PROVIDER,
      instanceId: "unreachable",
      displayName: "Unreachable Claude",
      status: "error",
      models,
      botCapabilities: { ...verified, authState: "network_error" },
    },
    {
      ...CLAUDE_PROVIDER,
      instanceId: "older-claude",
      displayName: "Older Claude",
      models,
      botCapabilities: { ...verified, mcpIsolation: "unsupported" },
    },
    {
      ...CODEX_PROVIDER,
      driver: "codey",
      instanceId: "codey",
      displayName: "Verified Codey",
      models,
      botCapabilities: {
        ...verified,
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
  ];
  const thread = threadWithHistory("bot-auth-states", 0);
  stack.use(
    installFakeEnvironment([thread], {
      botsEnabled: true,
      providers,
      settings: { mcpGatewayEnabled: true },
    }),
  );
  const botId = BotId.make("signed-out-bot");
  const chatId = BotChatId.make("signed-out-home");
  const selection = { providerInstanceId: signedOutId, model: "fixture" };
  const detail: BotDetail = {
    capabilityReason: "provider_unauthenticated",
    bot: {
      id: botId,
      name: "Signed-out Bot",
      avatar: { kind: "emoji", emoji: "🤖" },
      role: "",
      status: "paused",
      hostEnvironmentId: ENVIRONMENT_ID,
      workspaceMode: "project",
      projectId: PROJECT_ID,
      homeChatId: chatId,
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      authVersion: 0,
      defaultModelSelection: selection,
      permissionCeiling: "read-only",
      enabledSkills: [],
      enabledMcpServers: [],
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
        frozenModelSelection: selection,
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
  const index: BotIndexSnapshot = {
    type: "snapshot",
    revision: 1,
    bots: [
      {
        ...detail.bot,
        capabilityReason: "provider_unauthenticated",
        runState: "paused",
        latestMessagePreview: null,
        latestActivityAt: null,
        needsYouCount: 0,
        unreadCount: 0,
        activeRunCount: 0,
      },
    ],
  };
  stack.use(
    answerRpc(methods.subscribeIndex, () => Stream.make(index).pipe(Stream.concat(Stream.never))),
  );
  const archived = {
    ...index.bots[0]!,
    name: "Older Claude Bot",
    id: BotId.make("archived-older-bot"),
    status: "archived" as const,
    capabilityReason: "bot_mcp_isolation_unsupported" as const,
    defaultModelSelection: {
      providerInstanceId: ProviderInstanceId.make("older-claude"),
      model: "fixture",
    },
  };
  stack.use(
    answerRpc(methods.list, () =>
      Effect.succeed({ revision: index.revision, bots: [...index.bots, archived] }),
    ),
  );
  const createRejected = vi.fn(() =>
    Effect.fail(new Y3BotsError({ code: "unavailable", reason: rejection })),
  );
  stack.use(answerRpc(methods.create, createRejected));
  stack.use(answerRpc(methods.get, () => Effect.succeed(detail)));
  stack.use(answerRpc(methods.listRolePresets, () => Effect.succeed([])));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  stack.use(
    await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    }),
  );
  stack.defer(closeCreateBot);
  return { router, createRejected };
}

async function openNewBot(provider: string) {
  await userEvent.click(page.getByRole("button", { name: "New Bot", exact: true }));
  const dialog = page.getByRole("dialog", { name: "New Bot" });
  await userEvent.fill(dialog.getByRole("textbox", { name: "Name", exact: true }), "Auth test");
  const create = dialog.getByRole("button", { name: "Create & Enable" });
  const login = dialog.getByRole("button", { name: "Open provider sign-in settings" });
  const connection = dialog.getByRole("button", { name: "Check connection" });
  const alert = dialog.getByRole("alert");
  await userEvent.click(dialog.getByRole("combobox", { name: "Provider", exact: true }));
  await userEvent.click(page.getByRole("option", { name: provider, exact: true }));
  async function pickModel() {
    await userEvent.click(dialog.getByRole("combobox", { name: "Model", exact: true }));
    await userEvent.click(page.getByRole("option", { name: "Fixture · fixture", exact: true }));
  }
  return { dialog, create, login, connection, alert, pickModel };
}

it("blocks creation and offers sign-in for a signed-out provider", async () => {
  await using stack = new AsyncDisposableStack();
  await renderBotAuthStates(stack);
  const { dialog, create, login, connection, alert, pickModel } =
    await openNewBot("Signed-out Claude");
  await expect.element(alert.getByText("Sign-in required", { exact: false })).toBeVisible();
  await expect.element(alert.getByText("claude auth login", { exact: false })).toBeVisible();
  await expect.element(login).toBeVisible();
  await expect.element(connection).not.toBeInTheDocument();
  await pickModel();
  await expect.element(create).toBeDisabled();
  await expect.element(dialog.getByText("Ready", { exact: true })).not.toBeInTheDocument();
});

it("blocks creation and offers a connection check for an unreachable provider", async () => {
  await using stack = new AsyncDisposableStack();
  await renderBotAuthStates(stack);
  const { create, login, connection, alert, pickModel } = await openNewBot("Unreachable Claude");
  await pickModel();
  await expect.element(alert.getByText("Provider network error", { exact: false })).toBeVisible();
  await expect.element(alert.getByText("isolation", { exact: false })).not.toBeInTheDocument();
  await expect.element(connection).toBeVisible();
  await expect.element(login).not.toBeInTheDocument();
  await expect.element(create).toBeDisabled();
});

it("blocks creation without sign-in or network recovery when MCP isolation is unsupported", async () => {
  await using stack = new AsyncDisposableStack();
  await renderBotAuthStates(stack);
  const { create, login, connection, alert, pickModel } = await openNewBot("Older Claude");
  await pickModel();
  await expect
    .element(alert.getByText("Bot MCP isolation is not supported", { exact: false }))
    .toBeVisible();
  await expect.element(login).not.toBeInTheDocument();
  await expect.element(connection).not.toBeInTheDocument();
  await expect.element(create).toBeDisabled();
});

it("re-enables creation after refreshing a provider that rejected creation for sign-in", async () => {
  await using stack = new AsyncDisposableStack();
  const { createRejected } = await renderBotAuthStates(stack);
  const { create, login, alert, pickModel } = await openNewBot("Verified Codey");
  await pickModel();
  await expect.element(login).not.toBeInTheDocument();
  await expect.element(alert).not.toBeInTheDocument();
  await expect.element(create).toBeEnabled();
  await userEvent.click(create);
  await expect.element(login).toBeVisible();
  await expect.element(create).toBeDisabled();
  expect(createRejected).toHaveBeenCalledTimes(1);
  const refreshStamp = providerManualRefreshStampAtom(ENVIRONMENT_ID);
  const previousStamp = appAtomRegistry.get(refreshStamp);
  stack.defer(() => appAtomRegistry.set(refreshStamp, previousStamp));
  await act(() => appAtomRegistry.set(refreshStamp, { refreshedAt: at, serverCheckedAt: null }));
  await expect.element(create).toBeEnabled();
});

it("blocks creation after writable sandbox verification fails until read-only is selected", async () => {
  await using stack = new AsyncDisposableStack();
  const { createRejected } = await renderBotAuthStates(stack, "writable_sandbox_unavailable");
  const { dialog, create, alert, pickModel } = await openNewBot("Verified Codey");
  await pickModel();
  const ceiling = dialog.getByRole("combobox", { name: "Permission ceiling", exact: true });
  await userEvent.click(ceiling);
  await userEvent.click(page.getByRole("option", { name: "Approval required", exact: true }));
  await userEvent.click(
    dialog.getByRole("checkbox", { name: "I approve the elevated permission ceiling." }),
  );
  await expect.element(create).toBeEnabled();
  await userEvent.click(create);
  await expect
    .element(alert.getByText("Codey failed to verify the writable sandbox", { exact: false }))
    .toBeVisible();
  await expect.element(create).toBeDisabled();
  await userEvent.click(ceiling);
  await userEvent.click(page.getByRole("option", { name: "Read-only", exact: true }));
  await expect.element(alert).not.toBeInTheDocument();
  await expect.element(create).toBeEnabled();
  expect(createRejected).toHaveBeenCalledTimes(1);
});

it("blocks restoring an archived Bot when its provider lacks MCP isolation", async () => {
  await using stack = new AsyncDisposableStack();
  await renderBotAuthStates(stack);
  await userEvent.click(page.getByRole("button", { name: "Bots menu", exact: true }));
  await userEvent.click(page.getByRole("menuitem", { name: "Archived Bots", exact: true }));
  const archive = page.getByRole("dialog", { name: "Archived Bots" });
  await expect
    .element(archive.getByRole("button", { name: "Restore", exact: true }))
    .toBeDisabled();
  await expect
    .element(archive.getByText("Bot MCP isolation is not supported", { exact: false }))
    .toBeVisible();
});

it("blocks resuming a signed-out Bot and opens sign-in settings for its provider", async () => {
  await using stack = new AsyncDisposableStack();
  const { router } = await renderBotAuthStates(stack);
  const botRow = page.getByRole("link", { name: /Signed-out Bot/ });
  await expect.element(botRow.getByText("Sign-in required", { exact: true })).toBeVisible();
  await userEvent.click(botRow);
  const nameInHeader = page.getByRole("link", { name: "Signed-out Bot", exact: true });
  await expect.element(nameInHeader).toBeVisible();
  const heading = page.elementLocator(nameInHeader.element().closest("header")!);
  await expect.element(heading.getByText("Sign-in required", { exact: true })).toBeVisible();
  await expect.element(heading.getByText("Ready", { exact: true })).not.toBeInTheDocument();
  await userEvent.click(page.getByRole("link", { name: "Settings", exact: true }));
  await expect
    .element(page.getByRole("heading", { name: "Bot settings", exact: true }))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Resume Bot", exact: true }).last())
    .toBeDisabled();
  const signIn = page.getByRole("button", { name: "Open provider sign-in settings", exact: true });
  await userEvent.click(signIn);
  expect(router.state.location.pathname).toBe("/settings/providers");
  expect(router.state.location.search).toMatchObject({
    environmentId: ENVIRONMENT_ID,
    instanceId: signedOutId,
  });
});

it("enables both Restore buttons after the only Bot's provider signs in", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1250, 900);
  const providerId = ProviderInstanceId.make(CLAUDE_PROVIDER.instanceId);
  const thread = threadWithHistory("archived-bot-auth-recovery", 0);
  using _environment = installFakeEnvironment([thread], {
    botsEnabled: true,
    providers: [
      {
        ...CLAUDE_PROVIDER,
        botCapabilities: {
          readOnlySandbox: "supported",
          mcpIsolation: "gateway_only",
          skillsIsolation: "allowlist_only",
        },
      },
    ],
  });
  const at = "2026-01-01T00:00:00.000Z";
  const botId = BotId.make("archived-sign-in");
  const chatId = BotChatId.make("archived-home");
  const selection = { providerInstanceId: providerId, model: "claude-opus-4-6" };
  const bot: BotDetail["bot"] = {
    id: botId,
    name: "Archived sign-in Bot",
    avatar: { kind: "emoji", emoji: "🤖" },
    role: "",
    status: "archived",
    hostEnvironmentId: ENVIRONMENT_ID,
    workspaceMode: "project",
    projectId: PROJECT_ID,
    homeChatId: chatId,
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
    authVersion: 0,
    defaultModelSelection: selection,
    permissionCeiling: "read-only",
    enabledSkills: [],
    enabledMcpServers: [],
    createdAt: at,
    updatedAt: at,
  };
  const summary: BotSummary = {
    ...bot,
    runState: "paused",
    latestMessagePreview: null,
    latestActivityAt: null,
    needsYouCount: 0,
    unreadCount: 0,
    activeRunCount: 0,
  };
  const detail: BotDetail = {
    bot,
    chats: [
      {
        id: chatId,
        botId,
        kind: "home",
        title: "Home Chat",
        threadId: thread.id,
        projectId: PROJECT_ID,
        workspaceLabel: "render",
        frozenModelSelection: selection,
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
  // The execution probe can recover without the provider catalog changing.
  let auth: "unauthenticated" | "authenticated" = "unauthenticated";
  const capability = () =>
    auth === "unauthenticated" ? { capabilityReason: "provider_unauthenticated" as const } : {};
  const recovery = Promise.withResolvers<BotIndexEvent>();
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.concat(
      Stream.succeed({ type: "snapshot", revision: 1, bots: [] } satisfies BotIndexSnapshot),
      Stream.fromEffect(Effect.promise(() => recovery.promise)).pipe(Stream.concat(Stream.never)),
    ),
  );
  using _list = answerRpc(methods.list, () =>
    Effect.sync(() => ({
      revision: auth === "unauthenticated" ? 1 : 2,
      bots: [{ ...summary, ...capability() }],
    })),
  );
  using _get = answerRpc(methods.get, () => Effect.sync(() => ({ ...detail, ...capability() })));
  using _presets = answerRpc(methods.listRolePresets, () => Effect.succeed([]));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/bots/${ENVIRONMENT_ID}/${botId}?tab=settings`] }),
  );
  await router.load();
  // AppRoot owns the router so the details and archive dialog share one real app registry.
  await using _screen = await render(<AppRoot router={router} />, { router: false });
  const detailRestore = page.getByRole("button", { name: "Restore Bot", exact: true }).last();
  await expect.element(detailRestore).toBeDisabled();
  await userEvent.click(page.getByRole("button", { name: "Bots menu", exact: true }));
  await userEvent.click(page.getByRole("menuitem", { name: "Archived Bots", exact: true }));
  const archive = page.getByRole("dialog", { name: "Archived Bots" });
  const listRestore = archive.getByRole("button", { name: "Restore", exact: true });
  await expect.element(listRestore).toBeDisabled();
  await expect
    .element(archive.getByText("Sign in to the provider", { exact: false }))
    .toBeVisible();
  auth = "authenticated";
  await act(() =>
    recovery.resolve({
      type: "delta",
      fromRevision: 1,
      revision: 2,
      upserted: [],
      removed: [],
      availabilityChanged: true,
    }),
  );
  await expect.element(listRestore).toBeEnabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(detailRestore).toBeEnabled();
});
