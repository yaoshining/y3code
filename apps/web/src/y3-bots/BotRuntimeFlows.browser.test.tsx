import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotAutomationId,
  BotChatId,
  BotOccurrenceId,
  BotRolePresetId,
  BotRunId,
  BotWorkerId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotGrantHostAccessInput,
  type BotRevokeHostAccessInput,
  type BotSetChatInteractionModeInput,
  type BotAutomation,
  type BotCreateChatInput,
  type BotCreateInput,
  type BotDetail,
  type BotIndexEvent,
  type BotMigrateChatRuntimeInput,
  type BotModelSelection,
  type BotPermissionCeiling,
  type BotRolePreset,
  type BotRun,
  type BotTaskItem,
  type BotUpdateInput,
  type BotWorker,
  type BotUpsertRolePresetInput,
} from "@t3tools/contracts/y3Bots";
import { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  ORCHESTRATION_V2_WS_METHODS,
  OrchestrationV2DispatchCommandError,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Queue from "effect/Queue";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent, type Locator } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { readComposerDraftPrompt, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  publishFakeThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { closeCreateBot } from "./CreateBotDialog";
import { BotAccessScopeBadge } from "./BotAccessScopeBadge";
import * as speechInput from "~/speech/useEnvironmentSpeechInput";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Freeze transcription completion without a real microphone.
vi.mock("~/speech/useEnvironmentSpeechInput", { spy: true });

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The real app runs against a deterministic socket driver.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const providerId = ProviderInstanceId.make("codey");
const subscription = "openai-codex/gpt-6.3-astra";
const api = "openai/gpt-6.3-astra";

async function renderCodeyRoute(
  stack: AsyncDisposableStack,
  start: "new" | "home" | "settings",
  permissionCeiling: BotPermissionCeiling = "read-only",
  homeBusy = false,
  homeHistoryCount = 0,
  homeSyncStatus: "applied" | "pending" | "failed" = "applied",
  hostAccess?: {
    probe: "v4" | "v3" | "failed" | "offline";
    configured?: boolean;
    teardownFails?: boolean;
    defaultProviderDiffers?: boolean;
  },
) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(1250, 900);
  const at = "2026-01-01T00:00:00.000Z";
  const thread =
    start === "new"
      ? threadWithHistory("bot-runtime-flows", 0)
      : threadWithHistory("y3-bot-home-thread:runtime-flows", homeHistoryCount, {
          instanceId: providerId,
          model: subscription,
        });
  const codey = {
    ...CODEX_PROVIDER,
    instanceId: providerId,
    displayName: "Codey",
    driver: "codey",
    ...(hostAccess?.probe === "offline" ? { status: "error", installed: false } : {}),
    botCapabilities: {
      readOnlySandbox: hostAccess?.probe === "failed" ? "unknown" : "supported",
      mcpIsolation: "gateway_only",
      skillsIsolation: "allowlist_only",
      ...(hostAccess?.probe === "v4" || hostAccess?.probe === "v3"
        ? {
            strictPermissions: {
              protocolVersion: 3,
              sandbox: "workspace-write",
              backend: "darwin-seatbelt",
              approval: "bounded_permission_modes",
              approvalTools: ["edit", "write", "bash", "mcp"],
              mcpIsolation: "gateway_only",
              skillsIsolation: "allowlist_only",
              workerNetwork: "deny",
              permissionSemantics: "workspace_bound",
              status: "supported",
              runtimeModes: ["approval-required", "auto-accept-edits", "auto", "full-access"],
              reasons: [],
            },
          }
        : {}),
      ...(hostAccess?.probe === "v4"
        ? {
            strictHostAccess: {
              protocolVersion: 4,
              accessScope: "host",
              permissionSemantics: "host_full_access",
              mcpIsolation: "gateway_only",
              skillsIsolation: "allowlist_only",
              status: "supported",
              platform: "darwin",
              backend: "darwin-host-managed",
              runtimeModes: ["full-access"],
              hostNetwork: "allow",
              localDevices: "allow",
              reasons: [],
            },
          }
        : {}),
    },
    models: [subscription, api].map((slug) => ({
      slug,
      name: "GPT-6.3 Astra",
      isCustom: false,
      capabilities: null,
    })),
  };
  stack.use(
    installFakeEnvironment([thread], {
      acceptCommands: true,
      botsEnabled: true,
      providers: [CODEX_PROVIDER, codey],
      ...(hostAccess ? { settings: { mcpGatewayEnabled: true } } : {}),
    }),
  );
  const botId = BotId.make("routed-bot");
  const chatId = BotChatId.make("routed-home");
  const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
  function makeDetail(input: BotCreateInput): BotDetail {
    return {
      bot: {
        ...input,
        workspaceMode: input.workspaceMode ?? "isolated",
        id: botId,
        status: "active",
        role: input.role ?? "",
        enabledSkills: input.enabledSkills ?? [],
        enabledMcpServers: input.enabledMcpServers ?? [],
        permissionCeiling,
        backingProjectId: PROJECT_ID,
        homeChatId: chatId,
        accessScope: hostAccess?.configured ? "host" : "workspace",
        accessScopeEpoch: hostAccess?.configured ? 1 : 0,
        effectiveAccessScope: hostAccess?.configured
          ? hostAccess.probe === "v4"
            ? "host"
            : "unsupported"
          : "workspace",
        ...(hostAccess?.defaultProviderDiffers && {
          defaultModelSelection: {
            providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
            model: "gpt-5.4",
          },
        }),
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
          permissionCeiling: hostAccess ? permissionCeiling : "read-only",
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
  }
  let detail =
    start === "new"
      ? undefined
      : makeDetail({
          name: "Route test Bot",
          avatar: { kind: "emoji", emoji: "🤖" },
          hostEnvironmentId: ENVIRONMENT_ID,
          defaultModelSelection: { providerInstanceId: providerId, model: subscription },
          workspaceMode: "isolated",
        });
  const create = vi.fn((input: BotCreateInput) =>
    Effect.sync(() => {
      detail = makeDetail(input);
      publishDetail();
      return detail;
    }),
  );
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
  function addJob(input: BotCreateChatInput) {
    if (!detail) throw new Error("Bot has not been created");
    const job = {
      ...detail.chats[0]!,
      kind: "job" as const,
      title: input.title ?? "New thread",
      id: BotChatId.make("routed-job"),
      threadId: ThreadId.make("routed-job-thread"),
      frozenModelSelection: input.modelSelection ?? detail.bot.defaultModelSelection,
    };
    detail = { ...detail, chats: [...detail.chats, job] };
    return job;
  }
  if (start === "settings") {
    addJob({
      botId,
      title: "Saved job",
      modelSelection: { providerInstanceId: providerId, model: subscription },
    });
  }
  const createJob = vi.fn((input: BotCreateChatInput) => Effect.succeed(addJob(input)));
  const publishHomeModel = (selection: BotModelSelection) =>
    publishFakeThread({
      ...thread,
      modelSelection: {
        instanceId: selection.providerInstanceId,
        model: selection.model,
        ...(selection.options === undefined ? {} : { options: selection.options }),
      },
    });
  const publishDetail = () =>
    emit?.({
      type: "delta",
      fromRevision: revision++,
      revision,
      upserted: botSummaries(),
      removed: [],
    });
  const applyDeferredHomeModel = () => {
    if (!detail) throw new Error("Missing Bot");
    const selection = detail.bot.defaultModelSelection;
    detail = {
      ...detail,
      chats: detail.chats.map((chat) => {
        if (chat.kind !== "home") return chat;
        const { homeModelSyncPending: _pending, ...applied } = chat;
        return { ...applied, frozenModelSelection: selection };
      }),
    };
    publishHomeModel(selection);
    publishDetail();
  };
  const update = vi.fn((input: BotUpdateInput) => {
    if (!detail || !input.defaultModelSelection) throw new Error("Missing updated model");
    const selection = input.defaultModelSelection;
    detail = {
      ...detail,
      bot: {
        ...detail.bot,
        updatedAt: "2026-01-01T00:00:01.000Z",
        defaultModelSelection: selection,
      },
      chats: detail.chats.map((chat) =>
        chat.kind !== "home"
          ? chat
          : homeBusy
            ? { ...chat, homeModelSyncPending: true }
            : { ...chat, frozenModelSelection: selection },
      ),
    };
    if (!homeBusy) publishHomeModel(selection);
    publishDetail();
    return Effect.succeed({
      ...detail.bot,
      ...(input.modelSyncScope === "home_and_idle_jobs"
        ? {
            modelSync: {
              home: homeSyncStatus,
              jobs: [
                {
                  chatId: BotChatId.make("routed-job"),
                  title: "Saved job",
                  status: "synced" as const,
                },
                { chatId: BotChatId.make("busy-job"), title: "Busy job", status: "busy" as const },
                {
                  chatId: BotChatId.make("awaiting-job"),
                  title: "Job awaiting approval",
                  status: "pending_approval" as const,
                },
                {
                  chatId: BotChatId.make("incompatible-job"),
                  title: "Incompatible job",
                  status: "incompatible" as const,
                },
                {
                  chatId: BotChatId.make("unavailable-job"),
                  title: "Unavailable job",
                  status: "unavailable" as const,
                  reason: "Private sync details",
                },
              ],
            },
          }
        : {}),
    });
  });
  const migrateRuntime = vi.fn((input: BotMigrateChatRuntimeInput) => {
    const target = detail?.chats.find((chat) => chat.id === input.chatId);
    if (!target) throw new Error("Missing chat to migrate");
    return Effect.succeed({
      ...target,
      frozenModelSelection: input.modelSelection ?? target.frozenModelSelection,
    });
  });
  const botSummaries = () =>
    detail
      ? [
          {
            ...detail.bot,
            latestMessagePreview: null,
            latestActivityAt: null,
            needsYouCount: 0,
            unreadCount: 0,
            activeRunCount: 0,
            runState: "idle" as const,
          },
        ]
      : [];
  let revision = 0;
  let emit: ((event: BotIndexEvent) => void) | undefined;
  const mutateScope = (patch: Partial<BotDetail["bot"]>) => {
    if (!detail) throw new Error("Bot is missing");
    const epoch = detail.bot.accessScopeEpoch + 1;
    const bot = {
      ...detail.bot,
      accessScopeEpoch: epoch,
      updatedAt: new Date(Date.parse(at) + epoch).toISOString(),
      ...patch,
    };
    detail = { ...detail, bot };
    publishDetail();
    return bot;
  };
  const grantHost = vi.fn((_input: BotGrantHostAccessInput) =>
    Effect.sync(() => mutateScope({ accessScope: "host", effectiveAccessScope: "host" })),
  );
  const revokeHost = vi.fn((_input: BotRevokeHostAccessInput) =>
    Effect.gen(function* () {
      if (hostAccess?.teardownFails) {
        mutateScope({
          accessScope: "workspace",
          effectiveAccessScope: "revoking",
          hostAccessRevoking: true,
          hostAccessError: "private path /Users/bot/token",
        });
        return yield* new Y3BotsError({
          code: "unavailable",
          reason: "host_access_teardown_unconfirmed",
          detail: "private path /Users/bot/token",
        });
      }
      return mutateScope({
        accessScope: "workspace",
        effectiveAccessScope: "workspace",
        accessScopeRevokedAt: at,
      });
    }),
  );
  function publishHomeMode(interactionMode: BotSetChatInteractionModeInput["interactionMode"]) {
    publishFakeThread({ ...thread, interactionMode });
    mutateScope({
      effectiveAccessScope: interactionMode === "plan" ? "plan_workspace_readonly" : "host",
    });
  }
  const setMode = vi.fn(({ interactionMode }: BotSetChatInteractionModeInput) =>
    Effect.sync(() => publishHomeMode(interactionMode)),
  );
  stack.use(answerRpc(methods.grantHostAccess, grantHost));
  stack.use(answerRpc(methods.revokeHostAccess, revokeHost));
  stack.use(answerRpc(methods.setChatInteractionMode, setMode));
  stack.use(answerRpc(methods.migrateChatRuntime, migrateRuntime));
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent>((queue) =>
        Effect.sync(() => {
          emit = (event) => {
            Queue.offerUnsafe(queue, event);
          };
          emit({ type: "snapshot", revision, bots: botSummaries() });
        }),
      ),
    ),
  );
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision, bots: botSummaries() })));
  stack.use(answerRpc(methods.upsertRolePreset, savePreset));
  stack.use(answerRpc(methods.listRolePresets, () => Effect.succeed([...presets.values()])));
  stack.use(answerRpc(methods.create, create));
  stack.use(answerRpc(methods.createChat, createJob));
  stack.use(answerRpc(methods.update, update));
  let detailGate: Promise<void> | undefined;
  const readDetail = vi.fn(() => {
    const gate = detailGate;
    return gate
      ? Effect.promise(() => gate).pipe(Effect.map(() => detail))
      : Effect.succeed(detail);
  });
  stack.use(answerRpc(methods.get, readDetail));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const entry =
    start === "new"
      ? `/${ENVIRONMENT_ID}/${thread.id}`
      : start === "home"
        ? route
        : `${route}?tab=settings`;
  const router = getRouter(createMemoryHistory({ initialEntries: [entry] }));
  await router.load();
  stack.use(
    await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    }),
  );
  stack.defer(closeCreateBot);
  return {
    create,
    savePreset,
    createJob,
    update,
    migrateRuntime,
    publishHomeModel,
    applyDeferredHomeModel,
    threadId: thread.id,
    router,
    botId,
    grantHost,
    revokeHost,
    setMode,
    publishHomeMode,
    mutateScope,
    readDetail,
    holdDetail: (gate: Promise<void>) => {
      detailGate = gate;
      return () => {
        detailGate = undefined;
      };
    },
  };
}

const scopeBadge = (label: string) =>
  page.getByTestId("bot-access-scope").and(page.getByText(label, { exact: true }));
const workspaceScope = () => scopeBadge("Workspace");
const hostScope = () => scopeBadge("Host Full Access");
const grantHostButton = () => page.getByRole("button", { name: "Grant Host Access", exact: true });
const revokeHostButton = () =>
  page.getByRole("button", { name: "Revoke Host Access", exact: true });

it("keeps Full access workspace-bound on Codey v3 and blocks the Host Access grant", async () => {
  await using stack = new AsyncDisposableStack();
  const { grantHost } = await renderCodeyRoute(
    stack,
    "settings",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v3" },
  );
  await expect.element(workspaceScope()).toBeVisible();
  await expect
    .element(
      page.getByText(
        "Host Full Access is not supported by this provider/version. It requires Codey strict ACP v4.",
      ),
    )
    .toBeVisible();
  await expect.element(grantHostButton()).toBeDisabled();
  expect(hostScope().query()).toBeNull();
  expect(grantHost).not.toHaveBeenCalled();
});

it("grants Host Access only after naming and confirming the host, follows Plan, and keeps Job Chats in Workspace", async () => {
  await using stack = new AsyncDisposableStack();
  const { grantHost, setMode, router, botId } = await renderCodeyRoute(
    stack,
    "settings",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v4", defaultProviderDiffers: true },
  );
  await expect.element(workspaceScope()).toBeVisible();
  await grantHostButton().click();
  const confirm = page.getByRole("alertdialog", {
    name: /Grant Host Full Access to Route test Bot on Render scenarios/,
  });
  await expect.element(confirm).toBeVisible();
  await expect.element(confirm.getByText(/normal OS user.*ADB, HDC, or SSH/)).toBeVisible();
  expect(grantHost).not.toHaveBeenCalled();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect.element(confirm).not.toBeInTheDocument();
  expect(grantHost).not.toHaveBeenCalled();
  await grantHostButton().click();
  await confirm.getByRole("button", { name: "Confirm Host Access" }).click();
  await expect.element(hostScope()).toBeVisible();
  expect(grantHost).toHaveBeenCalledExactlyOnceWith({
    botId,
    expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
    confirmed: true,
  });
  const navigate = (search: { chat?: BotChatId }) =>
    router.navigate({
      to: "/bots/$environmentId/$botId",
      params: { environmentId: ENVIRONMENT_ID, botId },
      search,
    });
  await navigate({ chat: BotChatId.make("routed-job") });
  await expect.element(workspaceScope()).toBeVisible();
  expect(hostScope().query()).toBeNull();
  await navigate({});
  await expect.element(hostScope()).toBeVisible();
  await page.getByText("Plan mode", { exact: true }).click();
  await expect.element(page.getByText("Session permission (Plan)", { exact: true })).toBeVisible();
  expect(hostScope().query()).toBeNull();
  expect(setMode).toHaveBeenCalledWith({
    botId,
    chatId: BotChatId.make("routed-home"),
    interactionMode: "plan",
  });
  await page.getByRole("link", { name: "Manage access scope" }).click();
  await expect.element(page.getByText("Plan · read-only", { exact: true })).toBeVisible();
  await expect.element(revokeHostButton()).toBeEnabled();
});

it("keeps Host Access confirmation open through routine detail refresh, but discards it on an epoch change", async () => {
  await using stack = new AsyncDisposableStack();
  const { grantHost, mutateScope, holdDetail, readDetail, applyDeferredHomeModel } =
    await renderCodeyRoute(stack, "settings", "full-access", false, 0, "applied", {
      probe: "v4",
      defaultProviderDiffers: true,
    });
  await grantHostButton().click();
  const confirm = page.getByRole("alertdialog");
  await expect.element(confirm).toBeVisible();
  const refreshed = Promise.withResolvers<void>();
  const release = holdDetail(refreshed.promise);
  stack.defer(refreshed.resolve);
  const reads = readDetail.mock.calls.length;
  await act(() => mutateScope({ accessScopeEpoch: 0, name: "Renamed on another device" }));
  await expect.poll(() => readDetail.mock.calls.length).toBeGreaterThan(reads);
  const confirmButton = confirm.getByRole("button", { name: "Confirm Host Access" });
  await expect.element(confirm).toBeVisible();
  await expect.element(confirmButton).toBeDisabled();
  release();
  refreshed.resolve();
  await expect.element(confirmButton).toBeEnabled();
  await act(() => mutateScope({ accessScopeEpoch: 1 }));
  await expect.element(confirm).not.toBeInTheDocument();
  await grantHostButton().click();
  await expect.element(confirm).toBeVisible();
  await act(applyDeferredHomeModel);
  await expect.element(confirm).not.toBeInTheDocument();
  await expect.element(grantHostButton()).toBeDisabled();
  expect(grantHost).not.toHaveBeenCalled();
});

it("blocks new Home sends while an otherwise supported Host lane is Unverified", async () => {
  await using stack = new AsyncDisposableStack();
  const { threadId, holdDetail, mutateScope } = await renderCodeyRoute(
    stack,
    "home",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v4", configured: true },
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(hostScope()).toBeVisible();
  await userEvent.fill(editor, "Keep this draft");
  const refresh = Promise.withResolvers<void>();
  const release = holdDetail(refresh.promise);
  stack.defer(refresh.resolve);
  await act(() => mutateScope({ name: "Renamed while detail refreshes" }));
  await expect.element(page.getByTestId("bot-access-scope")).toHaveTextContent("Unverified");
  const form = page.elementLocator(editor.element().closest("form")!);
  await expect
    .element(
      form.getByRole("button", {
        name: "Home Chat permissions are still syncing. Try again when they’re available.",
      }),
    )
    .toBeDisabled();
  await userEvent.keyboard("{Enter}");
  expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
  expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, threadId))).toBe("Keep this draft");
  release();
  refresh.resolve();
  await expect
    .element(form.getByRole("button", { name: "Submit message", exact: true }))
    .toBeEnabled();
});

it("blocks a Host-configured Home on Codey v3 but allows its read-only Plan lane", async () => {
  await using stack = new AsyncDisposableStack();
  const { setMode, threadId } = await renderCodeyRoute(
    stack,
    "home",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v3", configured: true },
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  await expect.element(page.getByText("Unsupported", { exact: true })).toBeVisible();
  await userEvent.fill(editor, "Check Home");
  await expect
    .element(
      page.elementLocator(editor.element().closest("form")!).getByRole("button", {
        name: "Host Full Access is not supported by this provider/version. It requires Codey strict ACP v4.",
      }),
    )
    .toBeDisabled();
  await userEvent.keyboard("{Enter}");
  expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
  await page.getByText("Plan mode", { exact: true }).click();
  await expect.element(page.getByText("Session permission (Plan)", { exact: true })).toBeVisible();
  expect(setMode).toHaveBeenCalledOnce();
  await userEvent.click(editor);
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() =>
      dispatchedCommands().find(
        (command) => command.type === "message.dispatch" && command.threadId === threadId,
      ),
    )
    .toMatchObject({
      text: "Check Home",
      expectedAccessScopeEpoch: 2,
      expectedInteractionMode: "plan",
    });
});

it("keeps a short revocation badge and wraps the explanation independently", async () => {
  await using _screen = await render(
    <div className="w-32">
      <BotAccessScopeBadge scope="revoking" />
    </div>,
  );
  const badge = page.getByText("Revoking", { exact: true });
  const explanation = page.getByRole("status");
  await expect.element(badge).toBeVisible();
  await expect
    .element(explanation)
    .toHaveTextContent("Home Chat is blocked until the previous session stops.");
  expect(badge.element().getAttribute("data-slot")).toBe("badge");
  expect(badge.element().contains(explanation.element())).toBe(false);
  expect(explanation.element().scrollWidth).toBe(explanation.element().clientWidth);
  expect(explanation.element().clientHeight).toBeGreaterThan(badge.element().clientHeight);
});

it("dispatches Home dictation with the permissions from the initial Send click", async () => {
  await using stack = new AsyncDisposableStack();
  const actualSpeech = await vi.importActual<typeof speechInput>(
    "~/speech/useEnvironmentSpeechInput",
  );
  const queued = Promise.withResolvers<(text: string) => void>();
  using _speech = vi
    .spyOn(speechInput, "useEnvironmentSpeechInput")
    .mockImplementation((input) => ({
      ...actualSpeech.useEnvironmentSpeechInput(input),
      blocksSubmission: true,
      submitAfterDictation: queued.resolve,
    }));
  const { threadId, publishHomeMode } = await renderCodeyRoute(
    stack,
    "home",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v4", configured: true },
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(hostScope()).toBeVisible();
  await userEvent.fill(editor, "Dictated draft");
  const form = page.elementLocator(editor.element().closest("form")!);
  await form.getByRole("button", { name: "Submit message", exact: true }).click();
  const submit = await queued.promise;
  expect(dispatchedCommands().some((command) => command.type === "message.dispatch")).toBe(false);
  await act(() => publishHomeMode("plan"));
  await expect.element(page.getByText("Session permission (Plan)", { exact: true })).toBeVisible();
  await act(() => submit("Dictated draft"));
  await expect
    .poll(() =>
      dispatchedCommands().find(
        (command) => command.type === "message.dispatch" && command.threadId === threadId,
      ),
    )
    .toMatchObject({
      text: "Dictated draft",
      expectedAccessScopeEpoch: 1,
      expectedInteractionMode: "default",
    });
});

it("freezes Home authorization before attachment upload and keeps a refused message as a draft", async () => {
  await using stack = new AsyncDisposableStack();
  const { threadId, mutateScope, publishHomeMode, readDetail } = await renderCodeyRoute(
    stack,
    "home",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v4", configured: true },
  );
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-home", relativeUrl: "/upload", expiresAt: 0 }),
  );
  using _verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-home", expiresAt: 0 }),
  );
  const upload = Promise.withResolvers<XMLHttpRequest>();
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    upload.resolve(this);
  });
  const homeDispatch = vi.fn((command: OrchestrationV2Command) =>
    Effect.fail(
      new OrchestrationV2DispatchCommandError({
        commandId: command.commandId,
        commandType: command.type,
        message: "Stale Home authorization",
        refusal: "bot_home_authorization_changed",
      }),
    ),
  );
  using _dispatch = answerRpc(
    ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
    (command: OrchestrationV2Command) =>
      command.type === "message.dispatch" ? homeDispatch(command) : Effect.succeed({ sequence: 1 }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(hostScope()).toBeVisible();
  await expect.element(editor).toBeVisible();
  const input = document.querySelector<HTMLInputElement>(
    'form[data-chat-composer-form] input[type="file"]',
  );
  const files = new DataTransfer();
  files.items.add(new File(["Check permissions"], "home.txt", { type: "text/plain" }));
  input!.files = files.files;
  input!.dispatchEvent(new Event("change", { bubbles: true }));
  await expect.element(page.getByText("home.txt").first()).toBeVisible();
  await userEvent.click(editor);
  await cdp().send("Input.insertText", { text: "Review this file" });
  const send = page
    .elementLocator(editor.element().closest("form")!)
    .getByRole("button", { name: "Submit message", exact: true });
  await expect.element(send).toBeEnabled();
  await send.click();
  await expect.element(page.getByText("Sending…").first()).toBeVisible();
  expect(homeDispatch).not.toHaveBeenCalled();
  await act(() => mutateScope({ accessScopeEpoch: 5 }));
  await act(() => publishHomeMode("plan"));
  await expect.element(page.getByText("Session permission (Plan)", { exact: true })).toBeVisible();
  const getCalls = readDetail.mock.calls.length;
  (await upload.promise).dispatchEvent(new ProgressEvent("load"));
  await expect
    .element(
      page.getByText(
        "Home Chat permissions or mode changed. Review the settings before sending again.",
      ),
    )
    .toBeVisible();
  expect(readComposerDraftPrompt(scopeThreadRef(ENVIRONMENT_ID, threadId))).toContain(
    "Review this file",
  );
  await expect.element(page.getByText("home.txt").first()).toBeVisible();
  await expect.poll(() => readDetail.mock.calls.length).toBeGreaterThan(getCalls);
  expect(homeDispatch).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      threadId,
      expectedAuthorityEpoch: 0,
      expectedAccessScopeEpoch: 1,
      expectedInteractionMode: "default",
      attachments: [expect.objectContaining({ id: "upload-home" })],
    }),
  );
});

it.each(["offline", "failed"] as const)(
  "revokes Host Access even when the provider probe is %s",
  async (probe) => {
    await using stack = new AsyncDisposableStack();
    const { revokeHost, botId } = await renderCodeyRoute(
      stack,
      "settings",
      "full-access",
      false,
      0,
      "applied",
      { probe, configured: true },
    );
    await expect.element(page.getByText("Unsupported", { exact: true })).toBeVisible();
    expect(hostScope().query()).toBeNull();
    await revokeHostButton().click();
    await expect
      .element(page.getByText("Host Full Access revoked.", { exact: true }))
      .toBeVisible();
    await expect.element(workspaceScope()).toBeVisible();
    expect(revokeHost).toHaveBeenCalledExactlyOnceWith({
      botId,
      expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
    });
  },
);

it("keeps Home blocked after failed Host Access teardown and redacts server errors", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, botId } = await renderCodeyRoute(
    stack,
    "settings",
    "full-access",
    false,
    0,
    "applied",
    { probe: "v4", configured: true, teardownFails: true },
  );
  await expect.element(hostScope()).toBeVisible();
  await revokeHostButton().click();
  const pending = page.getByText("Revoking", { exact: true });
  await expect.element(pending).toBeVisible();
  await expect
    .element(
      page.getByText(
        "The host could not confirm that the previous session stopped. Home Chat is blocked. Retry revocation.",
      ),
    )
    .toBeVisible();
  expect(page.getByText(/private path/).query()).toBeNull();
  expect(hostScope().query()).toBeNull();
  await expect.element(revokeHostButton()).toBeEnabled();
  await router.navigate({
    to: "/bots/$environmentId/$botId",
    params: { environmentId: ENVIRONMENT_ID, botId },
    search: {},
  });
  await expect.element(pending).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Manage access scope" })).toBeVisible();
  expect(hostScope().query()).toBeNull();
});

function codeyModels() {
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

  return { modelPicker, pickModel, subLabel, apiLabel, subOption, apiOption };
}

async function openNewCodeyBot() {
  const models = codeyModels();
  await userEvent.click(page.getByRole("button", { name: "New Bot", exact: true }));
  const createBot = page.getByRole("dialog", { name: "New Bot" });
  await userEvent.fill(
    createBot.getByRole("textbox", { name: "Name", exact: true }),
    "Route test Bot",
  );
  await userEvent.click(createBot.getByRole("combobox", { name: "Provider", exact: true }));
  await userEvent.click(page.getByRole("option", { name: "Codey", exact: true }));
  await models.pickModel(createBot, models.subOption);
  return { createBot, ...models };
}

it("preserves the exact Codey routes in role presets without changing the New Bot model", async () => {
  await using stack = new AsyncDisposableStack();
  const { savePreset } = await renderCodeyRoute(stack, "new");
  const { createBot, modelPicker, pickModel, subLabel, subOption, apiOption } =
    await openNewCodeyBot();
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
});

it("preserves the exact Codey route when creating a Bot", async () => {
  await using stack = new AsyncDisposableStack();
  const { create } = await renderCodeyRoute(stack, "new");
  const { createBot } = await openNewCodeyBot();
  await expect.element(createBot.getByText("New Bots start with Workspace access.")).toBeVisible();
  expect(createBot.getByRole("button", { name: "Grant Host Access" }).query()).toBeNull();
  await userEvent.click(createBot.getByRole("button", { name: "Create & Enable" }));
  await expect.element(page.getByRole("button", { name: "New Job Chat" })).toBeVisible();
  await expect.element(workspaceScope()).toBeVisible();
  expect(create.mock.lastCall?.[0]).not.toHaveProperty("accessScope");
  expect(create.mock.lastCall?.[0].defaultModelSelection).toEqual({
    providerInstanceId: providerId,
    model: subscription,
  });
});

it("preserves the exact Codey route when creating a job chat", async () => {
  await using stack = new AsyncDisposableStack();
  const { createJob } = await renderCodeyRoute(stack, "home", "full-access");
  const { modelPicker, pickModel, subLabel, apiOption } = codeyModels();
  await userEvent.click(page.getByRole("button", { name: "New Job Chat" }));
  const job = page.getByRole("dialog", { name: "New Job Chat" });
  await expect.element(modelPicker(job)).toHaveTextContent(subLabel);
  await job.getByRole("combobox", { name: "Permission ceiling" }).click();
  await expect.element(page.getByRole("option", { name: "Approval required" })).toBeDisabled();
  await expect.element(page.getByRole("option", { name: "Full access" })).toBeDisabled();
  await page.getByRole("option", { name: "Read-only", exact: true }).click();
  await userEvent.fill(
    job.getByRole("textbox", { name: "Chat title (optional)", exact: true }),
    "API job",
  );
  await pickModel(job, apiOption);
  await userEvent.click(job.getByRole("button", { name: "Create job chat" }));
  await expect.element(job).not.toBeInTheDocument();
  expect(createJob.mock.lastCall?.[0].modelSelection).toEqual({
    providerInstanceId: providerId,
    model: api,
  });
});

it("applies the saved Codey route to Home sends and keeps existing Job models until migration", async () => {
  await using stack = new AsyncDisposableStack();
  const { update, migrateRuntime, threadId } = await renderCodeyRoute(stack, "settings");
  const { modelPicker, pickModel, subLabel, apiLabel, apiOption } = codeyModels();
  const settings = page.getByRole("heading", { name: "Bot settings", exact: true });
  await expect.element(settings).toBeVisible();
  await expect.element(modelPicker(page)).toHaveTextContent(subLabel);
  await pickModel(page, apiOption);
  const saveSettings = page.getByRole("button", { name: "Save settings" });
  await userEvent.click(saveSettings);
  await expect.element(saveSettings).toBeDisabled();
  expect(update.mock.lastCall?.[0]).toMatchObject({
    defaultModelSelection: { providerInstanceId: providerId, model: api },
    modelSyncScope: "home_only",
  });

  const tabs = page.getByRole("navigation", { name: "Bot sections" });
  await userEvent.click(tabs.getByRole("link", { name: "Chat", exact: true }));
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const composer = page.elementLocator(editor.element().closest("form")!);
  await expect.element(composer.getByText(`Codey · ${apiLabel}`, { exact: true })).toBeVisible();
  await userEvent.fill(editor, "Check the new Home model");
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() =>
      dispatchedCommands().find(
        (command) => command.type === "message.dispatch" && command.threadId === threadId,
      ),
    )
    .toMatchObject({ text: "Check the new Home model" });
  expect(
    dispatchedCommands().find(
      (command) => command.type === "message.dispatch" && command.threadId === threadId,
    ),
  ).not.toHaveProperty("modelSelection");

  await userEvent.click(tabs.getByRole("link", { name: "Settings", exact: true }));
  const runtimesHeading = page.getByRole("heading", { name: "Saved chat runtimes" });
  await expect.element(runtimesHeading).toBeVisible();
  const runtimes = page.elementLocator(runtimesHeading.element().closest("section")!);
  await userEvent.click(
    runtimes.getByRole("button", { name: "Adjust permission ceiling", exact: true }),
  );
  const adjust = page.getByRole("dialog", { name: "Adjust permission ceiling", exact: true });
  await expect.element(adjust).toBeVisible();
  await expect.element(modelPicker(adjust)).not.toBeInTheDocument();
  await expect.element(adjust.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  const form = adjust.element().querySelector("form");
  expect(form).not.toBeNull();
  await act(() => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(migrateRuntime).not.toHaveBeenCalled();
  await userEvent.keyboard("{Escape}");
  await expect.element(adjust).not.toBeInTheDocument();
  const savedJobTitle = runtimes.getByText("Saved job", { exact: true });
  await expect.element(savedJobTitle).toBeVisible();
  const savedJob = page.elementLocator(savedJobTitle.element().parentElement!);
  await expect.element(savedJob.getByText(`Codey · ${subLabel}`, { exact: true })).toBeVisible();
  await userEvent.click(
    savedJob.getByRole("button", { name: "Migrate chat runtime", exact: true }),
  );
  const migrate = page.getByRole("dialog", { name: "Migrate chat runtime" });
  await expect.element(modelPicker(migrate)).toHaveTextContent(subLabel);
  await pickModel(migrate, apiOption);
  await expect.element(modelPicker(migrate)).toHaveTextContent(apiLabel);
  await userEvent.click(migrate.getByRole("button", { name: "Migrate runtime", exact: true }));
  await expect.element(migrate).not.toBeInTheDocument();
  expect(migrateRuntime.mock.lastCall?.[0]).toMatchObject({
    expectedAuthorityEpoch: 0,
    expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
    permissionCeiling: "read-only",
    modelSelection: { providerInstanceId: providerId, model: api },
  });
});

it.each([
  ["pending", "Home Chat model sync is pending."],
  ["failed", "Home Chat model sync failed."],
] as const)(
  "reports %s Home model sync alongside idle Job Chat results",
  async (homeStatus, homeMessage) => {
    await using stack = new AsyncDisposableStack();
    const { update } = await renderCodeyRoute(stack, "settings", "read-only", false, 0, homeStatus);
    const { pickModel, apiOption } = codeyModels();
    await pickModel(page, apiOption);
    const homeOnly = page.getByRole("radio", { name: "Home and new chats only" });
    const bulk = page.getByRole("radio", { name: "Also sync idle existing Job Chats" });
    await expect.element(homeOnly).toBeChecked();
    await bulk.click();
    await page.getByRole("button", { name: "Save settings", exact: true }).click();
    await expect.element(page.getByText("Job Chats synced: 1", { exact: true })).toBeVisible();
    await expect.element(page.getByText(homeMessage, { exact: true })).toBeVisible();
    expect(page.getByText("Private sync details", { exact: true }).query()).toBeNull();
    await expect.element(page.getByText("Busy job: Busy", { exact: true })).toBeVisible();
    await expect
      .element(page.getByText("Job awaiting approval: Pending approval", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText("Incompatible job: Incompatible model", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText("Unavailable job: Unavailable", { exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByText(/Busy chats and chats awaiting approval were left unchanged/))
      .toBeVisible();
    expect(update.mock.lastCall?.[0]).toMatchObject({
      modelSyncScope: "home_and_idle_jobs",
      defaultModelSelection: { providerInstanceId: providerId, model: api },
    });
  },
);

it("gates Home sends on the shell model before Bot Detail catches up and opens model recovery", async () => {
  await using stack = new AsyncDisposableStack();
  const { publishHomeModel, threadId } = await renderCodeyRoute(
    stack,
    "home",
    "read-only",
    false,
    1,
  );
  const { modelPicker, subLabel } = codeyModels();
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const composer = page.elementLocator(editor.element().closest("form")!);
  await expect.element(composer.getByText(`Codey · ${subLabel}`, { exact: true })).toBeVisible();

  await expect.element(page.getByText(`Answer 0 for ${threadId}.`)).toBeVisible();
  const next = {
    providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
    model: "gpt-5.4",
  };
  const threadRef = scopeThreadRef(ENVIRONMENT_ID, threadId);
  await act(() =>
    useComposerDraftStore
      .getState()
      .setModelSelection(
        threadRef,
        { instanceId: next.providerInstanceId, model: next.model },
        { explicit: true },
      ),
  );
  stack.defer(() => useComposerDraftStore.getState().clearDraftThread(threadRef));
  await expect
    .element(page.getByText("Context handoff pending", { exact: true }))
    .not.toBeInTheDocument();

  publishHomeModel(next);
  const recovery = page.getByRole("button", { name: "Choose model", exact: true });
  await expect.element(composer.getByText(/GPT-5\.4/)).toBeVisible();
  await expect.element(recovery).toBeVisible();
  await userEvent.fill(editor, "Do not send on the unsupported model");
  await userEvent.keyboard("{Enter}");
  expect(
    dispatchedCommands().some(
      (command) => command.type === "message.dispatch" && command.threadId === threadId,
    ),
  ).toBe(false);

  await userEvent.click(recovery);
  await expect
    .element(page.getByRole("heading", { name: "Bot settings", exact: true }))
    .toBeVisible();
  await expect.element(modelPicker(page)).toHaveTextContent(subLabel);
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
});

it("shows unapplied Home settings in both tabs until the server clears the marker", async () => {
  await using stack = new AsyncDisposableStack();
  const { applyDeferredHomeModel } = await renderCodeyRoute(stack, "settings", "read-only", true);
  const { pickModel, subLabel, apiLabel, apiOption } = codeyModels();
  await pickModel(page, apiOption);
  await userEvent.click(page.getByRole("button", { name: "Save settings" }));
  const pendingNotice = page.getByText(
    "Model or option changes have not been applied yet. Home Chat is still using the previous configuration.",
    { exact: true },
  );
  await expect.element(pendingNotice).toBeVisible();
  await userEvent.click(
    page
      .getByRole("navigation", { name: "Bot sections" })
      .getByRole("link", { name: "Chat", exact: true }),
  );
  const editor = page.getByTestId("composer-editor");
  await expect.element(editor).toBeVisible();
  const composer = page.elementLocator(editor.element().closest("form")!);
  await expect.element(composer.getByText(`Codey · ${subLabel}`, { exact: true })).toBeVisible();
  await expect.element(pendingNotice).toBeVisible();
  applyDeferredHomeModel();
  await expect.element(pendingNotice).not.toBeInTheDocument();
  await expect.element(composer.getByText(`Codey · ${apiLabel}`, { exact: true })).toBeVisible();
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
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      authVersion: 0,
      defaultModelSelection: defaultSelection,
      permissionCeiling: "approval-required",
      enabledSkills: ["review"],
      enabledMcpServers: [],
      createdAt: at,
      updatedAt: at,
    },
    authorizedProjectIds: [PROJECT_ID],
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
  using _skills = answerRpc(methods.checkSkillCompatibility, () =>
    Effect.succeed({
      maxBytes: 131072,
      skills: [{ name: "review", maxBytes: 131072, status: "supported" }],
    }),
  );
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.concat(
      Stream.succeed({ type: "snapshot", revision: 0, bots: [summary] } satisfies BotIndexEvent),
      Stream.concat(Stream.fromEffect(Effect.promise(() => indexUpdate.promise)), Stream.never),
    ),
  );
  using _list = answerRpc(methods.list, () => Effect.succeed({ revision: 0, bots: [summary] }));
  using _get = answerRpc(methods.get, () => Effect.succeed(current));
  using _avatars = answerRpc(methods.listAvatarProposals, () =>
    Effect.succeed({
      proposals: [
        {
          proposalId: BotAvatarProposalId.make("home-avatar"),
          botId,
          chatId: homeId,
          sourceKind: "builtin_local" as const,
          sourceLabel: "Local",
          prompt: "Home avatar",
          status: "undone" as const,
          candidates: [],
          expiresAt: at,
          createdAt: at,
        },
      ],
      undoableProposalId: null,
    }),
  );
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
    .element(jobSchedule.getByText("official Codey GitHub Release", { exact: false }))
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
  await userEvent.click(page.getByRole("option", { name: `${job.title} · render`, exact: true }));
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
  const workerFooter = page.getByText("Fixture Worker", { exact: true }).last();
  await expect.element(workerFooter).toBeVisible();
  const restoredAvatar = page.getByText("Avatar restored", { exact: true });
  await expect.element(restoredAvatar).toBeVisible();
  expect(restoredAvatar.element().compareDocumentPosition(workerFooter.element())).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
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
