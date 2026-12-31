import { createMemoryHistory } from "@tanstack/react-router";
import { BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import {
  BotChatId,
  BotCreateProposalId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotAvatarProposal,
  type BotCreateProposal,
  type BotDetail,
  type BotListCreateProposalsInput,
} from "@t3tools/contracts/y3Bots";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type { BotProviderCapabilities } from "@t3tools/contracts/botProviderCapabilities";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { SidebarProvider } from "~/components/ui/sidebar";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../test/render";
import { useBotProposalTimelineItems } from "./useBotProposalTimelineItems";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- The real chat, virtualizer, queries and command guards use an in-memory socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const thread = threadWithHistory("proposal-timeline", 0);
const otherThread = threadWithHistory("other-proposal-timeline", 0);
const time = (index: number) => new Date(Date.UTC(2026, 6, 1, 0, 0, index)).toISOString();
function threadWithMessages(count: number) {
  const history = threadWithHistory(thread.id, count);
  return {
    ...history,
    items: history.items
      .filter((item) => item.type === "user_message")
      .map((item, index) => ({
        ...item,
        text: `Timeline message ${index}`,
        startedAt: DateTime.makeUnsafe(time(index * 2)),
        completedAt: DateTime.makeUnsafe(time(index * 2)),
        updatedAt: DateTime.makeUnsafe(time(index * 2)),
      })),
  };
}
const makeProposal = (name: string, index: number): BotCreateProposal => ({
  proposalId: BotCreateProposalId.make(name),
  sourceThreadId: thread.id,
  workspaceMode: "isolated",
  status: "pending",
  requiresElevatedConfirmation: false,
  createdAt: time(index),
  expiresAt: "2099-01-01T00:00:00.000Z",
  name,
  role: "Watch project changes",
  soul: "Review updates.",
  avatar: { kind: "emoji", emoji: "🦉" },
  defaultModelSelection: {
    providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
    model: "gpt-5.4",
  },
  permissionCeiling: "read-only",
  enabledSkills: [],
  enabledMcpServers: [],
});

function setup(
  stack: AsyncDisposableStack,
  count: number,
  strictPermissions?: BotProviderCapabilities["strictPermissions"],
) {
  stack.use(
    installFakeEnvironment([threadWithMessages(count), otherThread], {
      botsEnabled: true,
      ...(strictPermissions && { settings: { mcpGatewayEnabled: true } }),
      providers: [
        {
          ...CODEX_PROVIDER,
          ...(strictPermissions && { driver: "codey" }),
          botCapabilities: {
            readOnlySandbox: "supported",
            mcpIsolation: "gateway_only",
            skillsIsolation: "allowlist_only",
            ...(strictPermissions && { strictPermissions }),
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
  const previous = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: time(0) });
}

async function mountApp(entry = `/${ENVIRONMENT_ID}/${thread.id}`) {
  const router = getRouter(createMemoryHistory({ initialEntries: [entry] }));
  await router.load();
  return render(<AppRoot router={router} />, { router: false, locale: false });
}

const rowFor = ({ name }: BotCreateProposal) => page.getByRole("group", { name, exact: true });
const confirmIn = (proposal: BotCreateProposal) =>
  rowFor(proposal).getByRole("button", { name: "Confirm creation and enable" });
const botId = BotId.make("confirmed-from-timeline");

it("deduplicates and scopes creation history between messages, even after reopening", async () => {
  await using stack = new AsyncDisposableStack();
  setup(stack, 3);
  const first = { ...makeProposal("First", 1), status: "cancelled" } as const;
  const second = {
    ...makeProposal("Second", 3),
    status: "confirmed",
    createdBotId: botId,
  } as const;
  const foreign = { ...makeProposal("Foreign", 3), sourceThreadId: otherThread.id };
  const read = vi.fn((_input: BotListCreateProposalsInput) =>
    Effect.succeed([second, foreign, first, first]),
  );
  stack.use(answerRpc(methods.listCreateProposals, read));
  async function assertOrder() {
    await using screen = await mountApp();
    await expect
      .element(rowFor(second).getByRole("link", { name: "Open Bot Home Chat" }))
      .toBeVisible();
    await expect.element(rowFor(first).getByText("Creation cancelled")).toBeVisible();
    const nodes = [
      screen.getByText("Timeline message 0", { exact: true }).element(),
      rowFor(first).element(),
      screen.getByText("Timeline message 1", { exact: true }).element(),
      rowFor(second).element(),
      screen.getByText("Timeline message 2", { exact: true }).element(),
    ];
    for (const [index, node] of nodes.slice(1).entries())
      expect(nodes[index]!.compareDocumentPosition(node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.container.querySelectorAll('[data-timeline-row-id^="bot-create:"]')).toHaveLength(
      2,
    );
    expect(confirmIn(second).query()).toBeNull();
    expect(rowFor(foreign).query()).toBeNull();
  }
  await assertOrder();
  await assertOrder();
  expect(read).toHaveBeenCalledWith({ sourceThreadId: thread.id });
  expect(read.mock.calls.every(([input]) => input?.sourceThreadId === thread.id)).toBe(true);
});

it("interleaves Bot Home avatar and create proposals without leaking another Bot or chat", async () => {
  await using stack = new AsyncDisposableStack();
  setup(stack, 3);
  const create = {
    ...makeProposal("Created From Home", 1),
    status: "confirmed",
    createdBotId: botId,
  } as const;
  const owner = BotId.make("timeline-owner");
  const chatId = BotChatId.make("timeline-owner-home");
  const current: BotDetail = {
    bot: {
      ...create,
      id: owner,
      name: "Timeline Owner",
      status: "active",
      hostEnvironmentId: ENVIRONMENT_ID,
      homeChatId: chatId,
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      authVersion: 1,
      updatedAt: time(0),
    },
    chats: [
      {
        id: chatId,
        botId: owner,
        kind: "home",
        title: "Home Chat",
        threadId: thread.id,
        projectId: PROJECT_ID,
        workspaceLabel: "render",
        frozenModelSelection: create.defaultModelSelection,
        permissionCeiling: "read-only",
        status: "active",
        createdAt: time(0),
        updatedAt: time(0),
        archivedAt: null,
      },
    ],
    workers: [],
    items: [],
    memoryFiles: [],
    automations: [],
  };
  const avatar: BotAvatarProposal = {
    proposalId: BotAvatarProposalId.make("home-avatar"),
    botId: owner,
    chatId,
    sourceKind: "builtin_local",
    sourceLabel: "Local",
    prompt: "Draw a bird",
    candidates: [],
    status: "discarded",
    createdAt: time(3),
    expiresAt: create.expiresAt,
  };
  stack.use(answerRpc(methods.get, () => Effect.succeed(current)));
  stack.use(
    answerRpc(methods.listAvatarProposals, () =>
      Effect.succeed({
        proposals: [
          avatar,
          avatar,
          { ...avatar, proposalId: BotAvatarProposalId.make("wrong-bot"), botId },
          {
            ...avatar,
            proposalId: BotAvatarProposalId.make("wrong-chat"),
            chatId: BotChatId.make("other-chat"),
          },
        ],
        undoableProposalId: null,
      }),
    ),
  );
  stack.use(answerRpc(methods.listCreateProposals, () => Effect.succeed([create])));
  await using screen = await mountApp(`/bots/${ENVIRONMENT_ID}/${owner}`);
  await expect.element(screen.getByText("Avatar suggestion discarded")).toBeVisible();
  await expect
    .element(rowFor(create).getByRole("link", { name: "Open Bot Home Chat" }))
    .toBeVisible();
  const ids = [...screen.container.querySelectorAll<HTMLElement>("[data-timeline-row-id]")].map(
    (row) => row.dataset.timelineRowId,
  );
  const createIndex = ids.indexOf(`bot-create:${create.proposalId}`);
  const avatarIndex = ids.indexOf(`bot-avatar:${avatar.proposalId}`);
  expect(createIndex).toBeGreaterThan(0);
  expect(avatarIndex).toBe(createIndex + 2);
  expect(ids.filter((id) => id?.startsWith("bot-avatar:"))).toEqual([
    `bot-avatar:${avatar.proposalId}`,
  ]);
});

function ScrollingProposal({ proposal }: { proposal: BotCreateProposal }) {
  const { items, controllers } = useBotProposalTimelineItems({
    thread: { environmentId: ENVIRONMENT_ID, threadId: thread.id },
    runRevision: null,
    assignment: null,
  });
  const [inView, setInView] = useState(true);
  const item = items.find(({ id }) => id === `bot-create:${proposal.proposalId}`);
  return (
    <>
      {controllers}
      <div
        role="region"
        aria-label="Test proposal viewport"
        className="fixed inset-0 z-50 overflow-y-auto bg-background"
        onScroll={(event) => setInView(event.currentTarget.scrollTop < 600)}
      >
        <div className="h-[600px]">{inView ? item?.content : null}</div>
        <div className="h-[1800px]" />
      </div>
    </>
  );
}

it("preserves a pending confirmation and the retry error when its virtual row is offscreen", async () => {
  await using stack = new AsyncDisposableStack();
  setup(stack, 3);
  const proposal = makeProposal("Scrolled Proposal", 3);
  const called = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<void>();
  let confirmed = false;
  stack.use(
    answerRpc(methods.listCreateProposals, ({ sourceThreadId }: BotListCreateProposalsInput) =>
      Effect.succeed(
        sourceThreadId === thread.id
          ? [confirmed ? { ...proposal, status: "confirmed", createdBotId: botId } : proposal]
          : [],
      ),
    ),
  );
  const created: BotDetail = {
    bot: {
      ...proposal,
      id: botId,
      hostEnvironmentId: ENVIRONMENT_ID,
      workspaceMode: "isolated",
      homeChatId: BotChatId.make("timeline-home"),
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      status: "active",
      authVersion: 1,
      updatedAt: time(172),
    },
    chats: [],
    workers: [],
    items: [],
    memoryFiles: [],
    automations: [],
  };
  const confirm = vi.fn(() => {
    if (confirm.mock.calls.length === 1) {
      called.resolve();
      return Effect.promise(() => reply.promise).pipe(
        Effect.andThen(
          Effect.fail(
            new Y3BotsError({ code: "invalid_input", detail: "Review the proposal and retry." }),
          ),
        ),
      );
    }
    confirmed = true;
    return Effect.succeed(created);
  });
  stack.use(answerRpc(methods.confirmCreateProposal, confirm));
  await using _app = await mountApp(`/${ENVIRONMENT_ID}/${otherThread.id}`);
  // Force the visible-row boundary instead of depending on LegendList's spare-container budget.
  await using screen = await render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <ScrollingProposal proposal={proposal} />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
  );
  const button = confirmIn(proposal);
  await button.click();
  await called.promise;
  const viewport = screen.getByRole("region", { name: "Test proposal viewport" }).element();
  viewport.scrollTop = 800;
  await expect.element(rowFor(proposal)).not.toBeInTheDocument();
  await act(() => reply.resolve());
  viewport.scrollTop = 0;
  await expect.element(rowFor(proposal).getByText(/Review the proposal and retry/)).toBeVisible();
  await button.click();
  await expect
    .element(rowFor(proposal).getByRole("link", { name: "Open Bot Home Chat" }))
    .toHaveAttribute("href", `/bots/${ENVIRONMENT_ID}/${botId}`);
  expect(button.query()).toBeNull();
  expect(confirm).toHaveBeenCalledTimes(2);
});

it("explains workspace-bound permissions and expires an open Refine dialog in place", async () => {
  await using stack = new AsyncDisposableStack();
  setup(stack, 3, {
    protocolVersion: 3,
    sandbox: "workspace-write",
    backend: "darwin-seatbelt",
    approval: "bounded_permission_modes",
    approvalTools: ["edit", "write", "bash", "mcp"],
    mcpIsolation: "gateway_only",
    skillsIsolation: "allowlist_only",
    workerNetwork: "deny",
    permissionSemantics: "workspace_bound",
    runtimeModes: ["approval-required", "auto-accept-edits", "auto", "full-access"],
    status: "supported",
    reasons: [],
  });
  using _timers = fakeTimers();
  vi.setSystemTime(new Date(time(0)));
  const proposal = {
    ...makeProposal("Expires Soon", 1),
    permissionCeiling: "full-access",
    requiresElevatedConfirmation: true,
    expiresAt: time(5),
  } as const;
  stack.use(answerRpc(methods.listCreateProposals, () => Effect.succeed([proposal])));
  await using _screen = await mountApp();
  await expect
    .element(rowFor(proposal).getByText(/Full access auto-approves workspace actions/))
    .toBeVisible();
  await rowFor(proposal).getByRole("button", { name: "Refine in dialog" }).click();
  const refine = page.getByRole("dialog", { name: "New Bot" });
  await refine
    .getByRole("checkbox", { name: "I approve the elevated permission ceiling." })
    .click();
  const submit = refine.getByRole("button", { name: "Create & Enable" });
  await expect.element(submit).toBeEnabled();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  await expect
    .element(refine.getByRole("alert").getByText("Bot creation proposal expired"))
    .toBeVisible();
  await expect.element(submit).toBeDisabled();
  await refine.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(rowFor(proposal).getByText("Bot creation proposal expired")).toBeVisible();
  expect(confirmIn(proposal).query()).toBeNull();
});
