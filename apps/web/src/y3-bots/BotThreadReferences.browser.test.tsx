import { createMemoryHistory } from "@tanstack/react-router";
import { AuthOrchestrationOperateScope, AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  BOT_BACKING_PROJECT_PREFIX,
  BotAcceptanceDeliveryId,
  BotChatId,
  BotClientRequestId,
  BotThreadReferenceId,
  Y3BotsError,
  Y3_BOTS_WS_METHODS as methods,
  type BotAcceptanceDelivery,
  type BotDetail,
  type BotIndexEvent,
  type BotRecordAcceptanceVerdictInput,
  type BotSetChatInteractionModeInput,
  type BotSummary,
  type BotThreadReferenceGrant,
  type BotThreadReferenceInput,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { ComposerContextId } from "@t3tools/contracts/composerContext";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { MessageId, ProjectId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { compactDynamicToolOutput } from "@t3tools/shared/toolOutput";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import {
  answerRpc,
  CODEX_PROVIDER,
  dispatchedCommands,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  PROJECT_ID,
  publishFakeThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../test/render";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Use real routes and permission atoms with a fake host transport.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-12-24T00:00:00.000Z";
const botId = BotId.make("reference-bot");
const homeChatId = BotChatId.make("reference-home");
const backingProjectId = ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}reference-home`);
const home = { ...threadWithHistory("y3-bot-reference-home", 1), projectId: backingProjectId };
const target = threadWithHistory("ordinary-review", 1);
const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
const ref: BotThreadReferenceGrant = {
  referenceId: BotThreadReferenceId.make("home-reference"),
  botId,
  homeChatId,
  targetEnvironmentId: ENVIRONMENT_ID,
  targetThreadId: target.id,
  targetProjectId: PROJECT_ID,
  targetTitle: target.title,
  sourceMessageId: MessageId.make("reference-source"),
  sourceContextId: ComposerContextId.make("thread-chip"),
  readGranted: true,
  deliveryGranted: false,
  deliveryConsumedAt: null,
  createdAt: at,
  expiresAt: "2099-12-25T00:00:00.000Z",
  revokedAt: null,
  revokedReason: null,
};
function receipt(
  name: string,
  status: BotAcceptanceDelivery["status"],
  reachedThread = true,
): BotAcceptanceDelivery {
  return {
    deliveryId: BotAcceptanceDeliveryId.make(name),
    referenceId: ref.referenceId,
    botId,
    homeChatId,
    targetThreadId: target.id,
    targetProjectId: PROJECT_ID,
    idempotencyKey: BotClientRequestId.make(name),
    summary: name,
    changes: "Updated checkout",
    testResults: "Tests passed",
    acceptanceCriteria: "Checkout opens",
    status,
    targetMessageId: reachedThread ? MessageId.make(name) : null,
    targetRunId: reachedThread ? target.runs[0]!.id : null,
    verdictNote: null,
    verdictUpdatedAt: null,
    verdictBy: null,
    createdAt: at,
    updatedAt: at,
  };
}

async function setup(
  stack: AsyncDisposableStack,
  options: {
    readOnly?: boolean;
    error?: "legacy" | "codey" | "omitted";
    expiresAt?: string;
    rejectGrant?: boolean;
    deliveries?: BotAcceptanceDelivery[];
  } = {},
) {
  let operator = true;
  let holdDetail = false;
  let indexPolicy: Partial<Pick<BotSummary, "status" | "permissionCeiling">> = {};
  const refusal = {
    reason: "project_not_authorized",
    message: "-32602 internal stack",
    action: "not localized",
    retryable: false,
  };
  const original = home.items[1]!;
  const errorItem = {
    ...original,
    providerThreadId: null,
    providerTurnId: null,
    id: TurnItemId.make(`denial-${options.error}`),
    ordinal: 2,
    type: "dynamic_tool",
    toolName: "mcp__t3-bot__y3_bot_read_referenced_thread",
    status: options.error === "legacy" ? "failed" : "completed",
    title: null,
    input: null,
    output:
      options.error === "legacy"
        ? { isError: true, structuredContent: { ...refusal, isError: true } }
        : { ok: false, error: true, ...refusal },
  } satisfies OrchestrationV2TurnItem;
  const wireOutput =
    options.error === "codey"
      ? compactDynamicToolOutput(errorItem.output, errorItem.toolName)
      : options.error === "legacy"
        ? { isError: true }
        : undefined;
  const thread = options.error
    ? {
        ...home,
        items: [...home.items, { ...errorItem, output: wireOutput, outputOmitted: true }],
      }
    : home;
  if (options.error) {
    stack.use(
      answerRpc(ORCHESTRATION_V2_WS_METHODS.getTurnItem, () => Effect.succeed({ item: errorItem })),
    );
  }
  const model = {
    providerInstanceId: home.modelSelection!.instanceId,
    model: home.modelSelection!.model,
  };
  const permissionCeiling = options.readOnly ? "read-only" : "full-access";
  let detail: BotDetail = {
    bot: {
      id: botId,
      name: "Reference Bot",
      avatar: { kind: "emoji", value: "🤖" },
      role: "",
      hostEnvironmentId: ENVIRONMENT_ID,
      workspaceMode: "isolated",
      status: "active",
      backingProjectId,
      homeChatId,
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      defaultModelSelection: model,
      permissionCeiling,
      enabledSkills: [],
      enabledMcpServers: [],
      authVersion: 0,
      createdAt: at,
      updatedAt: at,
    },
    authorizedProjectIds: options.error ? [] : [PROJECT_ID],
    items: [],
    workers: [],
    memoryFiles: [],
    automations: [],
    chats: [
      {
        id: homeChatId,
        botId,
        kind: "home",
        title: "Reference Home",
        threadId: home.id,
        workspaceLabel: "Private Home",
        frozenModelSelection: model,
        permissionCeiling,
        status: "active",
        createdAt: at,
        updatedAt: at,
        archivedAt: null,
      },
    ],
    threadReferences: options.error
      ? []
      : [{ ...ref, expiresAt: options.expiresAt ?? ref.expiresAt }],
    acceptanceDeliveries: options.deliveries ?? [],
  };
  const summaries = (): BotSummary[] => [
    {
      ...detail.bot,
      ...indexPolicy,
      authorizedProjectIds: detail.authorizedProjectIds ?? [],
      latestActivityAt: null,
      latestMessagePreview: null,
      unreadCount: 0,
      needsYouCount: 0,
      activeRunCount: 0,
      runState: "idle",
    },
  ];
  stack.use(
    installFakeEnvironment([thread, target], {
      botsEnabled: true,
      acceptCommands: true,
      sessionScopes: () =>
        AuthStandardClientScopes.filter(
          (scope) => operator || scope !== AuthOrchestrationOperateScope,
        ),
      extraProjects: [{ id: backingProjectId, title: "Private Home" }],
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
    }),
  );
  let revision = 0;
  let publish: ((event: BotIndexEvent) => void) | undefined;
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent>((events) =>
        Effect.sync(() => {
          publish = (event) => {
            Queue.offerUnsafe(events, event);
          };
          publish({ type: "snapshot", revision, bots: summaries() });
        }),
      ),
    ),
  );
  stack.use(answerRpc(methods.get, () => (holdDetail ? Effect.never : Effect.sync(() => detail))));
  stack.use(answerRpc(methods.list, () => Effect.sync(() => ({ revision, bots: summaries() }))));
  stack.use(answerRpc(methods.listRolePresets, () => Effect.succeed([])));
  stack.use(
    answerRpc(methods.listAvatarProposals, () =>
      Effect.succeed({ proposals: [], undoableProposalId: null }),
    ),
  );
  stack.use(answerRpc(methods.markChatRead, () => Effect.void));
  const setMode = vi.fn((input: BotSetChatInteractionModeInput) =>
    Effect.sync(() => {
      publishFakeThread({ ...thread, interactionMode: input.interactionMode }, true);
    }),
  );
  const replaceRef = (next: BotThreadReferenceGrant) => {
    detail = { ...detail, threadReferences: [next] };
    return next;
  };
  const revokeRef = () =>
    replaceRef({ ...ref, readGranted: false, revokedAt: at, revokedReason: "grant_revoked" });
  const grant = vi.fn((_input: BotThreadReferenceInput) =>
    options.rejectGrant
      ? Effect.fail(
          new Y3BotsError({
            code: "conflict",
            detail: "test diagnostic",
            coordinatorReason: "read_only_policy",
          }),
        )
      : Effect.sync(() => replaceRef({ ...ref, deliveryGranted: true })),
  );
  const revoke = vi.fn((_input: BotThreadReferenceInput) => Effect.sync(revokeRef));
  const verdict = vi.fn(({ deliveryId, verdict }: BotRecordAcceptanceVerdictInput) =>
    Effect.sync(() => {
      const row = detail.acceptanceDeliveries!.find((item) => item.deliveryId === deliveryId)!;
      const next = { ...row, status: verdict };
      detail = {
        ...detail,
        acceptanceDeliveries: detail.acceptanceDeliveries!.map((item) =>
          item === row ? next : item,
        ),
      };
      return next;
    }),
  );
  const send = vi.fn(() => Effect.die("Receipt actions must not send a Home message"));
  stack.use(answerRpc(methods.setChatInteractionMode, setMode));
  stack.use(answerRpc(methods.grantThreadReferenceDelivery, grant));
  stack.use(answerRpc(methods.revokeThreadReference, revoke));
  stack.use(answerRpc(methods.recordAcceptanceVerdict, verdict));
  stack.use(answerRpc(methods.sendChatMessage, send));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: at,
    toolCallVisibility: options.error === "codey" ? "hideSuccessful" : "showAll",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: [route] }));
  await router.load();
  function publishIndex() {
    publish?.({
      type: "delta",
      fromRevision: revision++,
      revision,
      upserted: summaries(),
      removed: [],
    });
  }
  return {
    router,
    setMode,
    grant,
    revoke,
    verdict,
    send,
    revokeElsewhere() {
      revokeRef();
      publishIndex();
    },
    publishIndex(patch: typeof indexPolicy, pending: boolean) {
      indexPolicy = patch;
      holdDetail = pending;
      publishIndex();
    },
    nextHomeRun() {
      publishFakeThread(
        {
          ...thread,
          ...threadWithHistory("y3-bot-reference-home", 2),
        },
        true,
      );
    },
    setOperator(allowed: boolean) {
      operator = allowed;
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
    },
  };
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const panelSummary = () => page.getByText("Thread references and acceptance", { exact: true });
const openPanel = () => panelSummary().click();
const projectGuidance = "Authorize the project in Bot Settings, then attach the thread again.";

it("switches writable Home from Execution to Plan and back without generic thread dispatch", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, setMode } = await setup(stack);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(button("Execution mode")).toHaveAttribute("aria-pressed", "true");
  await button("Plan mode").click();
  await expect.element(button("Plan mode")).toHaveAttribute("aria-pressed", "true");
  const paused = page.getByText("Job dispatch and acceptance delivery are paused in Plan mode.");
  await expect.element(paused).toBeVisible();
  await button("Execution mode").click();
  await expect.element(button("Execution mode")).toHaveAttribute("aria-pressed", "true");
  await expect.element(paused).not.toBeInTheDocument();
  expect(setMode.mock.calls.map(([input]) => input)).toEqual([
    { botId, chatId: homeChatId, interactionMode: "plan" },
    { botId, chatId: homeChatId, interactionMode: "default" },
  ]);
  expect(dispatchedCommands().filter(({ type }) => type === "thread.interaction-mode.set")).toEqual(
    [],
  );
});

it("does not offer an execution override on read-only Home", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, setMode } = await setup(stack, { readOnly: true });
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(page.getByText("Read-only", { exact: true }).first()).toBeVisible();
  await expect.element(button("Execution mode")).not.toBeInTheDocument();
  await expect.element(button("Plan mode")).not.toBeInTheDocument();
  expect(setMode).not.toHaveBeenCalled();
});

it("confirms separate delivery access and permanently revokes the scoped reference", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, grant, revoke } = await setup(stack);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await openPanel();
  await expect.element(page.getByRole("strong").filter({ hasText: target.title })).toBeVisible();
  await expect.element(page.getByText("Read granted", { exact: true })).toBeVisible();
  await button("Authorize acceptance delivery").click();
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText(target.title, { exact: true })).toBeVisible();
  await expect.element(dialog.getByText("render", { exact: true })).toBeVisible();
  expect(grant).not.toHaveBeenCalled();
  await page.getByRole("alertdialog").getByRole("button", { name: "Authorize delivery" }).click();
  await expect.element(page.getByText("Delivery authorized", { exact: true })).toBeVisible();
  expect(grant).toHaveBeenCalledExactlyOnceWith({ botId, referenceId: ref.referenceId });
  await button("Revoke access").click();
  expect(revoke).not.toHaveBeenCalled();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke access" }).click();
  await expect.element(page.getByText("Access revoked", { exact: true })).toBeVisible();
  await expect.element(button("Authorize acceptance delivery")).not.toBeInTheDocument();
  expect(revoke).toHaveBeenCalledExactlyOnceWith({ botId, referenceId: ref.referenceId });
});

it("disables an open confirmation after operator loss and after a stale grant is revoked elsewhere", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, grant, revokeElsewhere, setOperator } = await setup(stack);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await openPanel();
  const dialog = page.getByRole("alertdialog");
  const confirm = dialog.getByRole("button", { name: "Authorize delivery" });
  await button("Authorize acceptance delivery").click();
  await expect.element(confirm).toBeEnabled();
  setOperator(false);
  await expect.element(confirm).toBeDisabled();
  await expect.element(button("Execution mode")).not.toBeInTheDocument();
  setOperator(true);
  await expect.element(confirm).toBeEnabled();
  revokeElsewhere();
  await expect.element(confirm).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByText("Access revoked", { exact: true })).toBeVisible();
  expect(grant).not.toHaveBeenCalled();
});

it("renders passive receipts, distinguishes revocation timing and records both human verdicts", async () => {
  await using stack = new AsyncDisposableStack();
  const approved = receipt("Checkout report", "awaiting_verdict");
  const changes = receipt("Navigation report", "awaiting_verdict");
  const { router, send, verdict } = await setup(stack, {
    deliveries: [
      approved,
      changes,
      receipt("Before handoff", "revoked", false),
      receipt("After handoff", "revoked"),
    ],
  });
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(page.getByText(approved.summary)).not.toBeInTheDocument();
  await openPanel();
  const receiptCard = page
    .getByRole("link", { name: "Open target thread" })
    .first()
    .element()
    .closest("div.grid");
  expect(receiptCard?.querySelector("strong")?.textContent).toBe(target.title);
  expect(receiptCard?.textContent).toContain("render");
  await panelSummary().click();
  await expect.element(page.getByText(approved.summary)).not.toBeInTheDocument();
  await openPanel();
  await expect.element(page.getByText("Revoked before delivery", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Access revoked after delivery", { exact: true }))
    .toBeVisible();
  await expect.element(page.getByText("Awaiting verdict", { exact: true }).first()).toBeVisible();
  await button("Approve").first().click();
  await expect.element(page.getByText("Approved", { exact: true })).toBeVisible();
  await button("Request changes").click();
  await expect.element(page.getByText("Changes requested", { exact: true })).toBeVisible();
  expect(verdict.mock.calls.map(([input]) => input)).toEqual([
    { botId, deliveryId: approved.deliveryId, verdict: "approved" },
    { botId, deliveryId: changes.deliveryId, verdict: "changes_requested" },
  ]);
  await page.getByRole("link", { name: "Open target thread" }).first().click();
  await expect.element(page.getByText(target.title, { exact: true }).first()).toBeVisible();
  expect(router.state.location.pathname).toBe(`/${ENVIRONMENT_ID}/${target.id}`);
  expect(send).not.toHaveBeenCalled();
  expect(
    dispatchedCommands().filter(
      (cmd) => cmd.type === "message.dispatch" && cmd.threadId === home.id,
    ),
  ).toEqual([]);
});

it.each(["codey", "legacy", "omitted"] as const)(
  "renders safe Home guidance for %s refusals",
  async (error) => {
    await using stack = new AsyncDisposableStack();
    const { router } = await setup(stack, { error });
    await using _screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    await expect.element(page.getByRole("alert").getByText(projectGuidance)).toBeVisible();
    if (error !== "omitted") {
      const failedTool = page.getByText("Failed to read a referenced thread", { exact: true });
      await expect.element(failedTool).toBeVisible();
      await failedTool.click();
      await expect.element(page.getByText(projectGuidance).last()).toBeVisible();
      expect(page.getByText(projectGuidance).all()).toHaveLength(2);
    }
    await expect
      .element(page.getByText("-32602 internal stack", { exact: false }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText("not localized", { exact: false })).not.toBeInTheDocument();
    await page.getByRole("link", { name: "Open project authorizations" }).click();
    await expect
      .element(page.getByRole("heading", { name: "Project authorizations" }))
      .toBeVisible();
    expect(router.state.location.search).toEqual({ tab: "settings" });
    expect(router.state.location.hash).toBe("bot-project-authorizations");
  },
);

it("locks Home mode while Bot detail reloads and honors a newer paused or read-only index", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, publishIndex, setMode } = await setup(stack);
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await expect.element(button("Plan mode")).toBeEnabled();
  publishIndex({}, true);
  await expect.element(button("Plan mode")).toBeDisabled();
  publishIndex({ status: "paused" }, false);
  await expect.element(button("Plan mode")).toBeDisabled();
  publishIndex({}, false);
  await expect.element(button("Plan mode")).toBeEnabled();
  publishIndex({ permissionCeiling: "read-only" }, true);
  await expect.element(button("Plan mode")).not.toBeInTheDocument();
  expect(setMode).not.toHaveBeenCalled();
});

it.each(["timer", "submit"] as const)("handles reference expiry at %s", async (trigger) => {
  await using stack = new AsyncDisposableStack();
  using _timers = fakeTimers();
  vi.setSystemTime(new Date(at));
  const expiresMs = Date.parse(at) + 5_000;
  const { router, grant } = await setup(stack, { expiresAt: new Date(expiresMs).toISOString() });
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await openPanel();
  const readable = page.getByText("Read granted", { exact: true });
  await expect.element(readable).toBeVisible();
  await button("Authorize acceptance delivery").click();
  const dialog = page.getByRole("alertdialog");
  const confirm = dialog.getByRole("button", { name: "Authorize delivery" });
  await expect.element(confirm).toBeEnabled();
  const expiredGuidance = page.getByText("This reference expired. Attach the thread again.");
  if (trigger === "timer") {
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    await expect.element(confirm).toBeDisabled();
    await expect.element(readable).not.toBeInTheDocument();
    await expect.element(expiredGuidance).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect.element(page.getByText("Reference expired", { exact: true })).toBeVisible();
  } else {
    vi.setSystemTime(expiresMs);
    await confirm.click();
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(expiredGuidance).toBeVisible();
  }
  expect(grant).not.toHaveBeenCalled();
});

it("dismisses action failures and does not carry them into the next Home turn", async () => {
  await using stack = new AsyncDisposableStack();
  const { router, nextHomeRun } = await setup(stack, { rejectGrant: true });
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await openPanel();
  const guidance = page.getByText(/The effective policy is read-only/);
  const tryGrant = async () => {
    await button("Authorize acceptance delivery").click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Authorize delivery" }).click();
    await expect.element(guidance).toBeVisible();
  };
  await tryGrant();
  await button("Dismiss").click();
  await expect.element(guidance).not.toBeInTheDocument();
  await tryGrant();
  nextHomeRun();
  await expect.element(page.getByText("y3-bot-reference-home: question 1")).toBeVisible();
  await expect.element(guidance).not.toBeInTheDocument();
});
