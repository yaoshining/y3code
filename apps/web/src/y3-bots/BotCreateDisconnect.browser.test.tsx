import { createMemoryHistory } from "@tanstack/react-router";
import { EnvironmentRegistry, EnvironmentSupervisor } from "@t3tools/client-runtime/connection";
import { EnvironmentRpcUnavailableError } from "@t3tools/client-runtime/rpc";
import { createRuntimeCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  BotChatId,
  BotCreateProposalId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotConfirmCreateProposalInput,
  type BotCreateInput,
  type BotCreateProposal,
  type BotCreateReceipt,
  type BotDetail,
  type BotGetCreateReceiptInput,
  type BotListCreateProposalsInput,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as RpcClientError from "effect/rpc/RpcClientError";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { connectionAtomRuntime } from "~/connection/runtime";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { providerManualRefreshStampAtom } from "~/state/server";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { closeCreateBot, openCreateBot } from "./CreateBotDialog";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Exercise the real UI, connection supervisor and RPC guards; substitute only the socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const thread = threadWithHistory("bot-create-disconnect", 0);
const botId = BotId.make("reconciled-bot");
const homeChatId = BotChatId.make("reconciled-home");
const route = `/bots/${ENVIRONMENT_ID}/${botId}`;
const at = "2026-03-05T00:00:00.000Z";
const avatar = { kind: "emoji", emoji: "🦉" } as const;
const selection = {
  providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
  model: "gpt-5.4",
};
const draft = {
  workspaceMode: "isolated",
  hostEnvironmentId: ENVIRONMENT_ID,
  name: "Disconnect fixture Bot",
  role: "Watch deployment status",
  soul: "Report only verified results.",
  avatar,
  defaultModelSelection: selection,
  permissionCeiling: "approval-required",
  enabledSkills: [],
  enabledMcpServers: [],
} as const satisfies BotCreateInput;

function detail(input: BotCreateInput): BotDetail {
  return {
    bot: {
      ...input,
      workspaceMode: input.workspaceMode ?? "isolated",
      id: botId,
      status: "active",
      role: input.role ?? "",
      permissionCeiling: input.permissionCeiling ?? "read-only",
      enabledSkills: input.enabledSkills ?? [],
      enabledMcpServers: input.enabledMcpServers ?? [],
      homeChatId,
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      authVersion: 0,
      createdAt: at,
      updatedAt: at,
    },
    chats: [
      {
        id: homeChatId,
        botId,
        kind: "home",
        title: "Home Chat",
        threadId: thread.id,
        projectId: PROJECT_ID,
        workspaceLabel: "render",
        frozenModelSelection: input.defaultModelSelection,
        permissionCeiling: input.permissionCeiling ?? "read-only",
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

const setConnected = createRuntimeCommand(connectionAtomRuntime, {
  label: "test:bot-host-connection",
  execute: (connected: boolean) =>
    EnvironmentRegistry.EnvironmentRegistry.pipe(
      Effect.flatMap((registry) =>
        registry.run(
          ENVIRONMENT_ID,
          EnvironmentSupervisor.EnvironmentSupervisor.pipe(
            Effect.flatMap((supervisor) =>
              connected ? supervisor.connect : supervisor.disconnect,
            ),
          ),
        ),
      ),
    ),
});

async function setHostConnected(connected: boolean) {
  const result = await act(() => runAtomCommand(appAtomRegistry, setConnected, connected));
  expect(result._tag).toBe("Success");
}

async function mountApp(stack: AsyncDisposableStack, source: "dialog" | "proposal") {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(1250, 900);
  stack.use(
    installFakeEnvironment([thread], {
      botsEnabled: true,
      providers: [
        {
          ...CODEX_PROVIDER,
          displayName: "Codex",
          botCapabilities: {
            readOnlySandbox: "supported",
            mcpIsolation: "gateway_only",
            skillsIsolation: "allowlist_only",
          },
        },
      ],
    }),
  );
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.make({ type: "snapshot", revision: 0, bots: [] }).pipe(Stream.concat(Stream.never)),
    ),
  );
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision: 0, bots: [] })));
  stack.use(answerRpc(methods.listRolePresets, () => Effect.succeed([])));
  stack.use(answerRpc(methods.get, () => Effect.succeed(detail(draft))));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false, locale: false }));
  if (source === "dialog") {
    stack.defer(closeCreateBot);
    await act(() => openCreateBot(ENVIRONMENT_ID));
  }
  return router;
}

const dialog = page.getByRole("dialog", { name: "New Bot" });
const createButton = dialog.getByRole("button", { name: "Create & Enable" });
const nameField = dialog.getByRole("textbox", { name: "Name", exact: true });
const roleField = dialog.getByRole("textbox", { name: "Role", exact: true });
const soulField = dialog.getByRole("textbox", { name: "Initial instructions (SOUL.md)" });
const modelPicker = dialog.getByRole("combobox", { name: "Model", exact: true });
const permission = "I approve the elevated permission ceiling.";
const offline = "The host is disconnected or reconnecting. Bot creation is unavailable.";
const uncertain = /Connection was lost while creating the Bot/;
const missing = /The host confirmed the Bot was not created/;

async function fillDraft() {
  await nameField.fill(draft.name);
  await roleField.fill(draft.role);
  await soulField.fill(draft.soul);
  await dialog.getByRole("combobox", { name: "Provider", exact: true }).click();
  await page.getByRole("option", { name: "Codex" }).click();
  await modelPicker.click();
  await page.getByRole("option", { name: "GPT-5.4" }).click();
  await dialog.getByRole("combobox", { name: "Permission ceiling" }).click();
  await page.getByRole("option", { name: "Approval required" }).click();
  await dialog.getByRole("checkbox", { name: permission }).click();
  await dialog.getByRole("button", { name: "Choose avatar" }).click();
  const picker = page.getByRole("dialog", { name: "Choose avatar" });
  await picker.getByText("Emoji", { exact: true }).click();
  await picker.getByRole("textbox", { name: "Custom emoji" }).fill(draft.avatar.emoji);
  await picker.getByRole("button", { name: "Use avatar" }).click();
  await expect.element(createButton).toBeEnabled();
}

async function expectPreserved() {
  await expect.element(nameField).toHaveValue(draft.name);
  await expect.element(roleField).toHaveValue(draft.role);
  await expect.element(soulField).toHaveValue(draft.soul);
  await expect.element(dialog.getByText(draft.avatar.emoji, { exact: true }).first()).toBeVisible();
  await expect.element(modelPicker).toHaveTextContent("GPT-5.4");
  await expect
    .element(dialog.getByText("Every Bot has an independent Home.", { exact: false }))
    .toBeVisible();
  await expect
    .element(dialog.getByRole("combobox", { name: "Permission ceiling" }))
    .toHaveTextContent("Approval required");
  await expect.element(dialog.getByRole("checkbox", { name: permission })).toBeChecked();
}

const unavailable = () =>
  new EnvironmentRpcUnavailableError({
    environmentId: ENVIRONMENT_ID,
    message: "Host transport unavailable",
  });
const lostReply = () =>
  new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({
      message: "Reply lost",
      cause: new Error("Socket closed"),
    }),
  });

it("blocks creation while disconnected without clearing the filled draft", async () => {
  await using stack = new AsyncDisposableStack();
  const create = vi.fn(() => Effect.succeed(detail(draft)));
  stack.use(answerRpc(methods.create, create));
  await mountApp(stack, "dialog");
  stack.defer(() => setHostConnected(true));
  await fillDraft();
  await setHostConnected(false);
  await expect.element(dialog.getByText(offline)).toBeVisible();
  await expect.element(createButton).toBeDisabled();
  await expectPreserved();
  expect(create).not.toHaveBeenCalled();
  await setHostConnected(true);
  await expect.element(createButton).toBeEnabled();
  expect(create).not.toHaveBeenCalled();
});

it.each(["missing", "created", "deleted", "unverified"] as const)(
  "reconciles an interrupted create (%s)",
  async (outcome) => {
    await using stack = new AsyncDisposableStack();
    const called = Promise.withResolvers<void>();
    const reply = Promise.withResolvers<void>();
    const checked = Promise.withResolvers<void>();
    const firstReply = outcome === "created" ? lostReply : unavailable;
    const create = vi.fn((input: BotCreateInput) => {
      if (create.mock.calls.length !== 1) return Effect.succeed(detail(input));
      called.resolve();
      return Effect.promise(() => reply.promise).pipe(Effect.andThen(Effect.fail(firstReply())));
    });
    const receipt = vi.fn((_input: BotGetCreateReceiptInput) =>
      Effect.promise(() => checked.promise).pipe(
        Effect.andThen(() => {
          if (outcome === "unverified" && receipt.mock.calls.length === 1)
            return Effect.fail(
              new Y3BotsError({ code: "internal", detail: "Receipt RPC unsupported" }),
            );
          const value: BotCreateReceipt =
            outcome === "created"
              ? { status: "created", bot: detail(draft) }
              : outcome === "deleted"
                ? { status: "deleted", botId }
                : { status: "missing" };
          return Effect.succeed(value);
        }),
      ),
    );
    stack.use(answerRpc(methods.create, create));
    stack.use(answerRpc(methods.getCreateReceipt, receipt));
    const router = await mountApp(stack, "dialog");
    stack.defer(() => setHostConnected(true));
    await fillDraft();
    await createButton.click();
    await called.promise;
    await setHostConnected(false);
    await expect.element(dialog.getByText(offline)).toBeVisible();
    await act(() => reply.resolve());
    await expect.element(dialog.getByText(uncertain)).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Choose avatar" })).toBeEnabled();
    await expectPreserved();
    const input = create.mock.calls[0]?.[0];
    expect(input).toMatchObject(draft);
    expect(input?.clientRequestId).toBeTruthy();
    expect(receipt).not.toHaveBeenCalled();

    await setHostConnected(true);
    await expect.element(dialog.getByText(offline)).not.toBeInTheDocument();
    await expect.element(createButton).toBeDisabled();
    expect(create).toHaveBeenCalledTimes(1);
    if (outcome === "missing") {
      const host = dialog.getByRole("combobox", { name: "Host", exact: true });
      await host.click();
      await page
        .getByRole("option", { name: host.element().textContent!.trim(), exact: true })
        .click();
      await expect.element(dialog.getByText(uncertain)).toBeVisible();
      await expect.element(createButton).toBeDisabled();
      await expectPreserved();
    }
    await act(() => checked.resolve());
    if (outcome === "unverified") {
      await expect
        .element(dialog.getByText(/Could not confirm whether the Bot was created/))
        .toBeVisible();
      await expect.element(createButton).toBeDisabled();
      await dialog.getByRole("button", { name: "Check status" }).click();
    }
    if (outcome !== "created") {
      const notice =
        outcome === "deleted" ? /The Bot was created and has since been deleted/ : missing;
      await expect.element(dialog.getByText(notice)).toBeVisible();
      await expectPreserved();
      expect(create).toHaveBeenCalledTimes(1);
      if (outcome === "unverified") await nameField.fill("Edited after reconciliation");
      await createButton.click();
      expect(create).toHaveBeenCalledTimes(2);
      if (outcome === "missing") expect(create.mock.calls[1]?.[0]).toEqual(input);
      else expect(create.mock.calls[1]?.[0].clientRequestId).not.toBe(input?.clientRequestId);
    }
    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Home Chat", exact: true }))
      .toBeVisible();
    expect(router.state.location.pathname).toBe(route);
    expect(receipt.mock.calls).toEqual(
      Array.from({ length: outcome === "unverified" ? 2 : 1 }, () => [
        { clientRequestId: input?.clientRequestId },
      ]),
    );
    expect(create).toHaveBeenCalledTimes(outcome === "created" ? 1 : 2);
  },
);

it("shows a capability refusal even when provider status changed during creation", async () => {
  await using stack = new AsyncDisposableStack();
  const reply = Promise.withResolvers<void>();
  stack.use(
    answerRpc(methods.create, () =>
      Effect.promise(() => reply.promise).pipe(
        Effect.andThen(
          Effect.fail(new Y3BotsError({ code: "unavailable", reason: "model_unavailable" })),
        ),
      ),
    ),
  );
  await mountApp(stack, "dialog");
  const stamp = providerManualRefreshStampAtom(ENVIRONMENT_ID);
  const previous = appAtomRegistry.get(stamp);
  stack.defer(() => appAtomRegistry.set(stamp, previous));
  await fillDraft();
  await createButton.click();
  await expect.element(modelPicker).toBeDisabled();
  await expect.element(dialog.getByRole("combobox", { name: "Provider" })).toBeDisabled();
  await expect.element(dialog.getByRole("combobox", { name: "Permission ceiling" })).toBeDisabled();
  await expect
    .element(dialog.getByRole("checkbox", { name: /Propose new Bots in chat/ }))
    .toBeDisabled();
  await act(() => appAtomRegistry.set(stamp, { refreshedAt: at, serverCheckedAt: null }));
  await act(() => reply.resolve());
  await expect
    .element(dialog.getByText(/Could not create the Bot: The selected Bot model is unavailable/))
    .toBeVisible();
  await expect.element(createButton).toBeEnabled();
});

const proposal: BotCreateProposal = {
  ...draft,
  proposalId: BotCreateProposalId.make("disconnect-proposal"),
  sourceThreadId: thread.id,
  status: "pending",
  requiresElevatedConfirmation: true,
  createdAt: at,
  expiresAt: "2099-01-01T00:00:00.000Z",
};

it("reconciles a proposal without confirming again and opens the existing Bot", async () => {
  await using stack = new AsyncDisposableStack();
  const called = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  let confirmed = false;
  const list = vi.fn((_input: BotListCreateProposalsInput) =>
    Effect.succeed([
      confirmed ? { ...proposal, status: "confirmed" as const, createdBotId: botId } : proposal,
    ]),
  );
  const confirm = vi.fn((_input: BotConfirmCreateProposalInput) => {
    called.resolve();
    return Effect.promise(() => reply.promise).pipe(Effect.andThen(Effect.fail(lostReply())));
  });
  stack.use(answerRpc(methods.listCreateProposals, list));
  stack.use(answerRpc(methods.confirmCreateProposal, confirm));
  const router = await mountApp(stack, "proposal");
  stack.defer(() => setHostConnected(true));
  const confirmButton = page.getByRole("button", { name: "Confirm creation and enable" });
  const acknowledge = page.getByRole("checkbox", { name: permission });
  await acknowledge.click();
  await expect.element(confirmButton).toBeEnabled();
  await setHostConnected(false);
  await expect.element(page.getByText(offline)).toBeVisible();
  await expect.element(confirmButton).toBeDisabled();
  await expect.element(acknowledge).toBeChecked();
  expect(confirm).not.toHaveBeenCalled();
  await setHostConnected(true);
  await confirmButton.click();
  await called.promise;
  await setHostConnected(false);
  await expect.element(page.getByText(offline)).toBeVisible();
  confirmed = true;
  await act(() => reply.resolve());
  await expect.element(page.getByText(uncertain)).toBeVisible();
  await expect.element(acknowledge).toBeChecked();
  await expect.element(confirmButton).toBeDisabled();
  const readsBeforeReconnect = list.mock.calls.length;
  await setHostConnected(true);
  const open = page.getByRole("link", { name: "Open Bot Home Chat" });
  await expect.element(open).toBeVisible();
  expect(list.mock.calls.slice(readsBeforeReconnect)).toContainEqual([
    { sourceThreadId: thread.id },
  ]);
  expect(confirm).toHaveBeenCalledExactlyOnceWith({
    proposalId: proposal.proposalId,
    workspaceMode: "isolated",
    authorizedProjectIds: [],
    confirmElevatedPermissions: true,
  });
  await open.click();
  await expect.element(page.getByRole("button", { name: "Home Chat", exact: true })).toBeVisible();
  expect(router.state.location.pathname).toBe(route);
});

it.each(["parent", "dialog"] as const)(
  "opens the Bot after interrupted Refine confirmation when the %s read returns first",
  async (first) => {
    await using stack = new AsyncDisposableStack();
    const reply = Promise.withResolvers<void>();
    const confirmed = [{ ...proposal, status: "confirmed" as const, createdBotId: botId }];
    const parentRead = Promise.withResolvers<typeof confirmed>();
    const dialogRead = Promise.withResolvers<typeof confirmed>();
    let reconnecting = false;
    // The reconnect render starts reconciliation before the proposal query refetches.
    const reads = [dialogRead, parentRead].values();
    const confirm = vi.fn((_input: BotConfirmCreateProposalInput) =>
      Effect.promise(() => reply.promise).pipe(Effect.andThen(Effect.fail(lostReply()))),
    );
    stack.use(
      answerRpc(methods.listCreateProposals, () => {
        if (!reconnecting) return Effect.succeed([proposal]);
        const read = reads.next().value;
        return read ? Effect.promise(() => read.promise) : Effect.succeed(confirmed);
      }),
    );
    stack.use(answerRpc(methods.confirmCreateProposal, confirm));
    const router = await mountApp(stack, "proposal");
    stack.defer(() => setHostConnected(true));
    await page.getByRole("button", { name: "Refine in dialog" }).click();
    await dialog.getByRole("checkbox", { name: permission }).click();
    await createButton.click();
    await expect.element(createButton).toBeDisabled();
    await setHostConnected(false);
    await expect.element(dialog.getByText(offline)).toBeVisible();
    await act(() => reply.resolve());
    await expect.element(dialog.getByText(uncertain)).toBeVisible();

    reconnecting = true;
    await setHostConnected(true);
    if (first === "parent") {
      await act(() => parentRead.resolve(confirmed));
      await expect
        .element(page.getByText("Bot created and enabled", { exact: true }))
        .toBeVisible();
      await expect.element(dialog.getByText(uncertain)).toBeVisible();
    }
    await act(() => dialogRead.resolve(confirmed));
    await expect.element(dialog).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Home Chat", exact: true }))
      .toBeVisible();
    parentRead.resolve(confirmed);
    expect(router.state.location.pathname).toBe(route);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        proposalId: proposal.proposalId,
        confirmElevatedPermissions: true,
      }),
    );
  },
);
