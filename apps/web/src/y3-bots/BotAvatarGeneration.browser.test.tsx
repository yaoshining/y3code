import { RegistryContext } from "@effect/atom-react";
import { awaitAtomResult } from "@t3tools/client-runtime/state/runtime";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { BotAvatarAssetId, BotAvatarProposalId, BotId } from "@t3tools/contracts/botIds";
import {
  BotAvatarCandidateId,
  BotChatId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotApplyAvatarProposalInput,
  type BotAvatarCapabilities,
  type BotAvatarProposal,
  type BotChat,
  type BotThreadAssignment,
  type BotCancelAvatarGenerationInput,
  type BotDiscardAvatarProposalInput,
  type BotGenerateAvatarCandidatesInput,
  type BotRecord,
  type BotSaveImageGenConfigInput,
  type BotTestImageGenConfigInput,
  type BotUndoAvatarChangeInput,
} from "@t3tools/contracts/y3Bots";
import { MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { AssetCreateUrlInput } from "@t3tools/contracts/assets";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { MessagesTimeline } from "~/components/chat/MessagesTimeline";
import { ToastProvider, toastManager } from "~/components/ui/toast";
import { useEnvironmentQuery } from "~/state/query";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, fakeTimers, render } from "../../test/render";
import { BotAvatar } from "./BotAvatar";
import { BotAvatarDraftField } from "./BotAvatarPickerDialog";
import { BotAvatarGenerator } from "./BotAvatarGenerator";
import { BotAvatarGenerationAction, BotAvatarProposalCard } from "./BotAvatarProposalCard";
import {
  useAssignedBotAvatarTimelineItems,
  useBotAvatarTimelineItems,
} from "./useBotAvatarTimelineItems";
import { BotImageGenSettingsDialog } from "./BotImageGenSettingsDialog";
import { y3Bots } from "./state";
import { useBotAvatarGeneration } from "./useBotAvatarGeneration";
import { useBotProposalTimelineItems } from "./useBotProposalTimelineItems";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Keep the UI, permission checks and query invalidation real; replace only the socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-07-01T00:00:00.000Z";
const selection = {
  providerInstanceId: ProviderInstanceId.make("codex-work"),
  model: "gpt-6.3-astra",
};
const harness = { ...selection, label: "Codex", mode: "session_artifact" } as const;
const harnessLabel = "Codex · codex-work · gpt-6.3-astra";
const harnessSource = "Image-capable harness and model";
const original: BotRecord = {
  id: BotId.make("atlas"),
  name: "Atlas",
  avatar: { kind: "emoji", emoji: "🤖" },
  role: "",
  defaultModelSelection: selection,
  permissionCeiling: "read-only",
  enabledSkills: [],
  enabledMcpServers: [],
  status: "active",
  hostEnvironmentId: ENVIRONMENT_ID,
  workspaceMode: "isolated",
  homeChatId: BotChatId.make("atlas-home"),
  accessScope: "workspace",
  accessScopeEpoch: 0,
  effectiveAccessScope: "workspace",
  authVersion: 0,
  createdAt: at,
  updatedAt: at,
};
const candidates = [
  {
    candidateId: BotAvatarCandidateId.make("first"),
    assetId: BotAvatarAssetId.make("494ef367-efd0-48a9-b470-a0450b626e01"),
    label: "First",
  },
  {
    candidateId: BotAvatarCandidateId.make("second"),
    assetId: BotAvatarAssetId.make("494ef367-efd0-48a9-b470-a0450b626e02"),
    label: "Second",
  },
];
const proposalFor = (
  input: BotGenerateAvatarCandidatesInput,
  bot: BotRecord,
  sequence: number,
): BotAvatarProposal => ({
  proposalId: BotAvatarProposalId.make(`generated-${sequence}`),
  botId: input.botId ?? null,
  ...(input.chatId === undefined ? {} : { chatId: input.chatId }),
  sourceKind: input.source,
  sourceLabel: harness.label,
  prompt: input.prompt,
  previousAvatar: bot.avatar,
  candidates,
  status: "pending",
  authVersion: bot.authVersion,
  expiresAt: "2099-01-01T00:00:00.000Z",
  createdAt: at,
});

function setup({ verified = true, configured = true } = {}) {
  using stack = new DisposableStack();
  const registry = AtomRegistry.make();
  stack.defer(() => registry.dispose());
  stack.use(installFakeEnvironment([], { botsEnabled: true }));
  let capabilities: BotAvatarCapabilities = {
    builtinLocalAvailable: true,
    harnesses: verified
      ? [harness, { ...harness, providerInstanceId: ProviderInstanceId.make("codex-personal") }]
      : [],
    imageGenConfig: configured
      ? { mode: "harness", harnessSelection: selection }
      : { mode: "builtin_local" },
  };
  const save = vi.fn(({ mode, harnessSelection }: BotSaveImageGenConfigInput) =>
    Effect.sync(() => {
      const imageGenConfig = { mode, ...(harnessSelection ? { harnessSelection } : {}) };
      capabilities = { ...capabilities, imageGenConfig };
      return imageGenConfig;
    }),
  );
  const loadCapabilities = vi.fn((): Effect.Effect<BotAvatarCapabilities, Y3BotsError> =>
    Effect.sync(() => capabilities),
  );
  stack.use(answerRpc(methods.getAvatarCapabilities, loadCapabilities));
  stack.use(answerRpc(methods.saveImageGenConfig, save));
  return Object.assign(stack.move(), {
    save,
    loadCapabilities,
    refreshProposals: () =>
      // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- Chromium tests use the app registry and await its real refresh.
      Effect.runPromise(
        awaitAtomResult(
          registry,
          y3Bots.listAvatarProposals({
            environmentId: ENVIRONMENT_ID,
            input: { botId: original.id },
          }),
          { refresh: true },
        ),
      ),
    wrap: (ui: ReactNode) => (
      <RegistryContext.Provider value={registry}>{ui}</RegistryContext.Provider>
    ),
  });
}

function SavedAvatarPicker() {
  const [avatar, setAvatar] = useState(original.avatar);
  return (
    <BotAvatarDraftField
      name={original.name}
      avatar={avatar}
      botId={original.id}
      initialPrompt="Round robot"
      environmentId={ENVIRONMENT_ID}
      onSelect={setAvatar}
    />
  );
}

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type NativeRows = TimelineProps["timelineEntries"];
const NO_ENTRIES: NativeRows = [];
const THREAD_KEY = "avatar:home";
const messageAt = (index: number): NativeRows[number] => {
  const createdAt = `2026-07-01T00:00:0${index}.000Z`;
  return {
    id: `entry-${index}`,
    kind: "message",
    createdAt,
    message: {
      id: MessageId.make(`message-${index}`),
      role: "user",
      text: `Message ${index}`,
      runId: null,
      createdAt,
      updatedAt: createdAt,
      streaming: false,
    },
  };
};
const message1 = messageAt(1);
const message2 = messageAt(2);

function AvatarTimeline({
  timelineEntries = NO_ENTRIES,
  extraTimelineItems,
  routeThreadKey = THREAD_KEY,
  footer,
}: Pick<TimelineProps, "extraTimelineItems" | "footer"> & {
  timelineEntries?: NativeRows;
  routeThreadKey?: string;
}) {
  const listRef = useRef(null);
  return (
    <div className="flex h-[600px] w-[780px] flex-col">
      <MessagesTimeline
        timelineEntries={timelineEntries}
        extraTimelineItems={extraTimelineItems}
        routeThreadKey={routeThreadKey}
        footer={footer}
        isWorking={false}
        listRef={listRef}
        latestRun={null}
        turnDiffSummaries={[]}
        runs={[]}
        onOpenThread={() => {}}
        onForkFromRun={async () => {}}
        supportsConversationRollback={false}
        onRevertToTurnCount={() => {}}
        isRevertingCheckpoint={false}
        onImageExpand={() => {}}
        activeThreadEnvironmentId={ENVIRONMENT_ID}
        markdownCwd={undefined}
        resolvedTheme="light"
        timestampFormat="locale"
        workspaceRoot={undefined}
        anchorMessageId={null}
        onAnchorReady={() => {}}
        onAnchorSizeChanged={() => {}}
        contentInsetEndAdjustment={0}
        emptyPlaceholderInset={0}
        liveFollowEnabled
        onIsAtEndChange={() => {}}
      />
    </div>
  );
}

function BotAvatarWorkspace({ entries = NO_ENTRIES }: { entries?: NativeRows }) {
  const { data } = useEnvironmentQuery(
    y3Bots.get({ environmentId: ENVIRONMENT_ID, input: { botId: original.id } }),
  );
  const bot = data?.bot ?? original;
  const items = useBotAvatarTimelineItems(
    { environmentId: ENVIRONMENT_ID, botId: bot.id, chatId: bot.homeChatId },
    null,
  );
  return (
    <>
      <section aria-label="Saved Bot avatar">
        <BotAvatar avatar={bot.avatar} environmentId={ENVIRONMENT_ID} botId={bot.id} />
      </section>
      <BotAvatarGenerationAction bot={bot} chatId={bot.homeChatId} environmentId={ENVIRONMENT_ID} />
      <AvatarTimeline timelineEntries={entries} extraTimelineItems={items} />
    </>
  );
}

function VirtualAvatarRow({ visible }: { visible: boolean }) {
  const avatarItems = useBotAvatarTimelineItems(
    { environmentId: ENVIRONMENT_ID, botId: original.id, chatId: original.homeChatId },
    null,
  );
  const { items, controllers } = useBotProposalTimelineItems({
    thread: scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("avatar-virtual-row")),
    assignment: null,
    avatarItems,
    runRevision: null,
  });
  return (
    <>
      {controllers}
      {visible && items[0]?.content}
    </>
  );
}

const button = (name: string) => page.getByRole("button", { name, exact: true });
const imageSource = (name = "Image source") => page.getByRole("combobox", { name, exact: true });
const option = (name: string) => page.getByRole("option", { name, exact: true });

it("applies and restores a verified avatar in place across messages and a remount", async () => {
  using fixture = setup({ configured: false });
  let bot = original;
  let proposals: BotAvatarProposal[] = [];
  let undoableProposalId: BotAvatarProposal["proposalId"] | null = null;
  const generate = vi.fn((input: BotGenerateAvatarCandidatesInput) =>
    Effect.sync(() => {
      const proposal = proposalFor(input, bot, proposals.length);
      proposals = [...proposals, proposal];
      return proposal;
    }),
  );
  const discard = vi.fn(({ proposalId }: BotDiscardAvatarProposalInput) =>
    Effect.sync(() => {
      const proposal = proposals.find((entry) => entry.proposalId === proposalId)!;
      const discarded = { ...proposal, status: "discarded" } as const;
      proposals = proposals.map((entry) => (entry === proposal ? discarded : entry));
      return discarded;
    }),
  );
  const apply = vi.fn(({ candidateId, proposalId }: BotApplyAvatarProposalInput) =>
    Effect.sync(() => {
      const assetId = candidates.find((entry) => entry.candidateId === candidateId)!.assetId;
      bot = { ...bot, avatar: { kind: "image", assetId }, updatedAt: "2026-07-01T00:00:01.000Z" };
      undoableProposalId = proposalId;
      proposals = proposals.map((entry) =>
        entry.proposalId === proposalId
          ? { ...entry, status: "applied", appliedAt: "2026-07-01T00:00:03.000Z" }
          : entry,
      );
      return bot;
    }),
  );
  using _generate = answerRpc(methods.generateAvatarCandidates, generate);
  using _discard = answerRpc(methods.discardAvatarProposal, discard);
  using _apply = answerRpc(methods.applyAvatarProposal, apply);
  const undo = vi.fn(({ proposalId }: BotUndoAvatarChangeInput) =>
    Effect.sync(() => {
      bot = { ...original, updatedAt: "2026-07-01T00:00:02.000Z" };
      undoableProposalId = null;
      proposals = proposals.map((entry) =>
        entry.proposalId === proposalId ? { ...entry, status: "undone" } : entry,
      );
      return bot;
    }),
  );
  const detail = vi.fn(() => Effect.sync(() => ({ bot })));
  using _undo = answerRpc(methods.undoAvatarChange, undo);
  using _list = answerRpc(methods.listAvatarProposals, () =>
    Effect.sync(() => ({ proposals, undoableProposalId })),
  );
  using _detail = answerRpc(methods.get, detail);
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, ({ resource }: AssetCreateUrlInput) => {
    expect(["bot_avatar_candidate", "bot_avatar"]).toContain(resource._tag);
    return Effect.succeed({
      relativeUrl:
        "assetId" in resource && resource.assetId === candidates[0]?.assetId
          ? "/favicon-16x16.png"
          : "/favicon-32x32.png",
      expiresAt: Date.parse("2099-01-01T00:00:00.000Z"),
    });
  });
  await using screen = await render(fixture.wrap(<BotAvatarWorkspace />));
  const saved = screen.getByRole("region", { name: "Saved Bot avatar" });

  await userEvent.click(button("Generate AI avatar"));
  await userEvent.click(imageSource());
  await userEvent.click(option(harnessSource));
  await userEvent.click(button("Image generation settings"));
  const settings = page.getByRole("dialog", { name: "Image generation settings" });
  await userEvent.click(settings.getByRole("combobox", { name: "Image source" }));
  await userEvent.click(option(harnessSource));
  await userEvent.click(settings.getByRole("combobox", { name: "Verified harness and model" }));
  await expect.element(option("Codex · codex-personal · gpt-6.3-astra")).toBeVisible();
  await userEvent.click(option(harnessLabel));
  await userEvent.click(settings.getByRole("button", { name: "Save", exact: true }));
  await expect.element(settings.getByText("Image generation settings saved.")).toBeVisible();
  expect(fixture.save).toHaveBeenCalledExactlyOnceWith({
    mode: "harness",
    harnessSelection: selection,
    apiKeyAction: "keep",
  });
  await userEvent.click(settings.getByRole("button", { name: "Cancel", exact: true }));
  await expect.element(page.getByText(`Verified harness and model: ${harnessLabel}`)).toBeVisible();

  const generateNow = async () => {
    await userEvent.fill(page.getByRole("textbox", { name: "Avatar prompt" }), "Round robot");
    await userEvent.click(button("Generate two candidates"));
  };
  await generateNow();
  await userEvent.click(button("Keep original avatar"));
  await expect.element(screen.getByText("Avatar suggestion discarded")).toBeVisible();
  expect(bot.avatar).toEqual(original.avatar);
  await expect.element(saved).toHaveTextContent("🤖");
  expect(apply).not.toHaveBeenCalled();

  await userEvent.click(button("Generate AI avatar"));
  await generateNow();
  for (const [index, size] of [16, 32].entries()) {
    const preview = page
      .getByRole("radiogroup", { name: "Avatar candidates" })
      .getByRole("presentation");
    const image = preview.nth(index);
    await expect.element(image).toBeVisible();
    const element = image.element();
    if (!(element instanceof HTMLImageElement))
      throw new Error("Expected a candidate preview image");
    await element.decode();
    expect(element.naturalWidth).toBe(size);
  }
  await screen.rerender(fixture.wrap(<BotAvatarWorkspace entries={[message1]} />));
  const proposalId = proposals[1]?.proposalId;
  const row = () =>
    screen.container.querySelector(`[data-timeline-row-id="bot-avatar:${proposalId}"]`);
  const assertBefore = (earlier: Element | null, later: Element) => {
    expect(earlier?.compareDocumentPosition(later)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  };
  assertBefore(row(), screen.getByText("Message 1").element());
  expect(row()?.querySelectorAll("img")).toHaveLength(2);
  await userEvent.click(page.getByRole("radio", { name: "Option 2" }));
  detail.mockClear();
  await userEvent.click(button("Replace with new avatar"));
  await expect
    .element(saved.getByRole("presentation"))
    .toHaveAttribute("src", `${window.location.origin}/favicon-32x32.png`);
  expect(apply).toHaveBeenCalledExactlyOnceWith({
    botId: original.id,
    proposalId: proposals[1]?.proposalId,
    candidateId: candidates[1]?.candidateId,
    expectedAuthVersion: original.authVersion,
    expectedUpdatedAt: original.updatedAt,
  });
  expect(bot.avatar).toEqual({ kind: "image", assetId: candidates[1]?.assetId });
  expect(detail).toHaveBeenCalledExactlyOnceWith({ botId: original.id });
  await expect.element(screen.getByText("Avatar updated")).toBeVisible();
  const assertCompactBeforeMessages = () => {
    expect(row()?.querySelector("time")?.dateTime).toBe(at);
    expect(row()?.querySelectorAll("img")).toHaveLength(0);
    assertBefore(row(), screen.getByText("Message 1").element());
  };
  assertCompactBeforeMessages();
  const entries = [message1, message2];
  await screen.rerender(fixture.wrap(<BotAvatarWorkspace entries={entries} />));
  await expect.element(screen.getByText("Message 2")).toBeVisible();
  assertBefore(screen.getByText("Message 1").element(), screen.getByText("Message 2").element());
  assertCompactBeforeMessages();
  await screen.rerender(fixture.wrap(<BotAvatarWorkspace key="remounted" entries={entries} />));
  await expect.element(screen.getByText("Avatar updated")).toBeVisible();
  assertCompactBeforeMessages();
  detail.mockClear();
  await userEvent.click(button("Restore previous avatar"));
  await expect.element(saved).toHaveTextContent("🤖");
  await expect.element(screen.getByText("Avatar restored")).toBeVisible();
  assertCompactBeforeMessages();
  expect(
    screen.container.querySelectorAll(`[data-timeline-row-id="bot-avatar:${proposalId}"]`),
  ).toHaveLength(1);
  expect(detail).toHaveBeenCalledExactlyOnceWith({ botId: original.id });
  expect(undo).toHaveBeenCalledOnce();
  expect(discard).toHaveBeenCalledOnce();
  for (const [input] of generate.mock.calls) {
    expect(input).toMatchObject({
      source: "harness",
      chatId: original.homeChatId,
      expectedHarnessId: selection.providerInstanceId,
      expectedModel: selection.model,
    });
  }
  const ids = generate.mock.calls.map(([input]) => input.requestId);
  expect(ids).not.toContain(undefined);
  expect(new Set(ids).size).toBe(2);
});

it("collapses a pending avatar proposal and revalidates when its deadline passes on an idle tab", async () => {
  using fixture = setup();
  using _timers = fakeTimers();
  vi.setSystemTime(new Date(at));
  const proposal = {
    ...proposalFor(
      { prompt: "Round robot", source: "harness", botId: original.id, chatId: original.homeChatId },
      original,
      0,
    ),
    expiresAt: message1.createdAt,
  };
  const revalidate = vi.fn();
  await using screen = await render(
    fixture.wrap(
      <BotAvatarProposalCard
        environmentId={ENVIRONMENT_ID}
        bot={original}
        chatId={original.homeChatId}
        proposal={proposal}
        undoableProposalId={null}
        onConflict={revalidate}
      />,
    ),
  );
  const nextAvatar = screen.getByRole("button", { name: "Replace with new avatar" });
  const expired = screen.getByText("Avatar suggestion expired");
  await act(() => vi.advanceTimersByTimeAsync(999));
  expect(nextAvatar.query()).not.toBeNull();
  expect(expired.query()).toBeNull();
  expect(revalidate).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(expired.query()).not.toBeNull();
  expect(nextAvatar.query()).toBeNull();
  expect(screen.getByRole("radiogroup", { name: "Avatar candidates" }).query()).toBeNull();
  expect(screen.container.querySelectorAll("img")).toHaveLength(0);
  expect(revalidate).toHaveBeenCalledOnce();
});

it("isolates compact avatar history to the owning Bot and chat, before the Worker footer", async () => {
  using fixture = setup();
  const other = { ...original, id: BotId.make("other") };
  const jobId = BotChatId.make("job");
  const assignedChatId = BotChatId.make("assigned");
  const assignedThreadId = ThreadId.make("assigned-thread");
  const assignedChat: BotChat = {
    id: assignedChatId,
    botId: original.id,
    kind: "assigned",
    title: "Assigned",
    threadId: assignedThreadId,
    workspaceLabel: "",
    frozenModelSelection: selection,
    permissionCeiling: original.permissionCeiling,
    status: "active",
    createdAt: at,
    updatedAt: at,
    archivedAt: null,
  };
  const assignment: BotThreadAssignment = {
    environmentId: ENVIRONMENT_ID,
    botId: original.id,
    botName: original.name,
    chatId: assignedChatId,
    threadId: assignedThreadId,
    authorityEpoch: 1,
  };
  const proposal = (
    sequence: number,
    status: BotAvatarProposal["status"],
    attribution: Partial<BotAvatarProposal>,
  ) => ({
    ...proposalFor(
      { prompt: "Round robot", source: "harness", botId: original.id },
      original,
      sequence,
    ),
    status,
    ...attribution,
  });
  let history = [
    proposal(0, "applied", { chatId: original.homeChatId, appliedAt: message2.createdAt }),
    proposal(1, "expired", { chatId: original.homeChatId }),
    proposal(2, "discarded", { chatId: original.homeChatId }),
    proposal(3, "applied", { chatId: assignedChatId }),
    proposal(4, "discarded", { botId: other.id, chatId: original.homeChatId }),
    proposal(5, "expired", {}),
    proposal(6, "undone", { chatId: original.homeChatId }),
    proposal(8, "discarded", { botId: other.id, chatId: jobId }),
  ];
  using _list = answerRpc(methods.listAvatarProposals, () =>
    Effect.succeed({ proposals: history, undoableProposalId: history[3]!.proposalId }),
  );
  using _get = answerRpc(methods.get, ({ botId }: { botId: BotRecord["id"] }) =>
    Effect.succeed({ bot: botId === other.id ? other : original, chats: [assignedChat] }),
  );
  const requestAsset = vi.fn(() =>
    Effect.succeed({ relativeUrl: "/unavailable-avatar.png", expiresAt: 0 }),
  );
  using _asset = answerRpc(WS_METHODS.assetsCreateUrl, requestAsset);
  const entries = [message1, message2];

  function Workspace({
    chatId,
    botId,
    thread,
    owner,
  }: {
    chatId?: BotChatId;
    botId?: BotRecord["id"];
    thread?: ScopedThreadRef;
    owner?: BotThreadAssignment;
  }) {
    const chatItems = useBotAvatarTimelineItems(
      botId && chatId ? { environmentId: ENVIRONMENT_ID, botId, chatId } : null,
      null,
    );
    const assignedItems = useAssignedBotAvatarTimelineItems(thread ?? null, owner ?? null, null);
    return (
      <AvatarTimeline
        routeThreadKey={thread?.threadId ?? `${botId}:${chatId}`}
        timelineEntries={entries}
        extraTimelineItems={thread ? assignedItems : chatItems}
        footer={<p>Worker details</p>}
      />
    );
  }

  await using screen = await render(
    fixture.wrap(<Workspace botId={original.id} chatId={original.homeChatId} />),
  );
  await expect.element(screen.getByText("Avatar updated")).toBeVisible();
  const rows = () =>
    Array.from(screen.container.querySelectorAll("[data-timeline-row-id]"), (row) =>
      row.getAttribute("data-timeline-row-id"),
    );
  expect(rows()).toEqual([
    "bot-avatar:generated-0",
    "bot-avatar:generated-1",
    "bot-avatar:generated-2",
    "bot-avatar:generated-6",
    "entry-1",
    "entry-2",
  ]);
  await expect.element(screen.getByText("Avatar suggestion expired")).toBeVisible();
  await expect.element(screen.getByText("Avatar suggestion discarded")).toBeVisible();
  await expect.element(screen.getByText("Avatar restored")).toBeVisible();
  expect(screen.container.querySelectorAll("[data-timeline-row-kind=extra] img")).toHaveLength(0);
  expect(button("Restore previous avatar").query()).toBeNull();
  const footer = screen.getByText("Worker details");
  await expect.element(footer).toBeVisible();
  expect(screen.getByText("Message 2").element().compareDocumentPosition(footer.element())).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );

  // Simulate a tool creating a proposal on the host while Home Chat is idle.
  history = [...history, proposal(7, "applied", { chatId: jobId })];
  await screen.rerender(fixture.wrap(<Workspace botId={original.id} chatId={jobId} />));
  await expect.element(screen.getByText("Avatar updated")).toBeVisible();
  expect(rows()).toEqual(["bot-avatar:generated-7", "entry-1", "entry-2"]);
  await screen.rerender(
    fixture.wrap(<Workspace botId={original.id} chatId={original.homeChatId} />),
  );
  await expect.element(screen.getByText("Avatar restored")).toBeVisible();
  expect(rows()).not.toContain("bot-avatar:generated-7");
  await screen.rerender(fixture.wrap(<Workspace botId={other.id} chatId={jobId} />));
  await expect.element(screen.getByText("Avatar suggestion discarded")).toBeVisible();
  expect(rows()).toEqual(["bot-avatar:generated-8", "entry-1", "entry-2"]);
  const assignedRef = scopeThreadRef(ENVIRONMENT_ID, assignedThreadId);
  await screen.rerender(fixture.wrap(<Workspace thread={assignedRef} />));
  expect(rows()).toEqual(["entry-1", "entry-2"]);
  await screen.rerender(
    fixture.wrap(
      <Workspace thread={assignedRef} owner={{ ...assignment, chatId: original.homeChatId }} />,
    ),
  );
  expect(rows()).toEqual(["entry-1", "entry-2"]);
  await screen.rerender(fixture.wrap(<Workspace thread={assignedRef} owner={assignment} />));
  await expect.element(button("Restore previous avatar")).toBeVisible();
  expect(rows()).toEqual(["bot-avatar:generated-3", "entry-1", "entry-2"]);
  await screen.rerender(
    fixture.wrap(
      <Workspace
        thread={scopeThreadRef(ENVIRONMENT_ID, ThreadId.make("unassigned"))}
        owner={assignment}
      />,
    ),
  );
  expect(rows()).toEqual(["entry-1", "entry-2"]);
  expect(requestAsset).not.toHaveBeenCalled();
});

it("blocks generation and saving when the host has no verified harness", async () => {
  using fixture = setup({ verified: false });
  const generate = vi.fn(() => Effect.never);
  using _generate = answerRpc(methods.generateAvatarCandidates, generate);
  await using _screen = await render(fixture.wrap(<SavedAvatarPicker />));
  await userEvent.click(button("AI generation"));
  const empty = "No live harness and model have verified image generation support on this host.";
  await expect.element(page.getByText(empty)).toBeVisible();
  await expect.element(imageSource()).toHaveTextContent(harnessSource);
  await expect.element(button("Generate two candidates")).toBeDisabled();
  await userEvent.click(button("Image generation settings"));
  const settings = page.getByRole("dialog", { name: "Image generation settings" });
  await expect.element(settings.getByText(empty)).toBeVisible();
  await expect
    .element(settings.getByRole("combobox", { name: "Verified harness and model" }))
    .not.toBeInTheDocument();
  await expect.element(settings.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(generate).not.toHaveBeenCalled();
});

it.each(["Cancel generation", "Cancel", "Escape"] as const)(
  "cancels an in-flight request via %s without changing the avatar or source",
  async (action) => {
    using fixture = setup();
    const request = Promise.withResolvers<BotGenerateAvatarCandidatesInput>();
    const cancelled = Promise.withResolvers<BotCancelAvatarGenerationInput>();
    const lateProposal = Promise.withResolvers<BotAvatarProposal>();
    const discardedLate = Promise.withResolvers<BotDiscardAvatarProposalInput>();
    const generate = vi.fn((input: BotGenerateAvatarCandidatesInput) => {
      request.resolve(input);
      return Effect.promise(() => lateProposal.promise);
    });
    using _generate = answerRpc(methods.generateAvatarCandidates, generate);
    using _cancel = answerRpc(
      methods.cancelAvatarGeneration,
      (input: BotCancelAvatarGenerationInput) => Effect.sync(() => cancelled.resolve(input)),
    );
    using _discard = answerRpc(
      methods.discardAvatarProposal,
      (input: BotDiscardAvatarProposalInput) =>
        Effect.sync(() => {
          discardedLate.resolve(input);
          return {
            ...proposalFor({ prompt: "Round robot", source: "harness" }, original, 0),
            status: "discarded" as const,
          };
        }),
    );
    await using screen = await render(
      fixture.wrap(
        <ToastProvider>
          <SavedAvatarPicker />
        </ToastProvider>,
      ),
    );
    using toast = vi.spyOn(toastManager, "add");
    using toastCleanup = new DisposableStack();
    toastCleanup.defer(() => {
      for (const result of toast.mock.results)
        if (result.type === "return") toastManager.close(result.value);
    });
    await userEvent.click(button("AI generation"));
    await userEvent.click(button("Generate two candidates"));
    const input = await request.promise;
    expect(input).toMatchObject({ source: "harness", requestId: expect.any(String) });
    const dialog = page.getByRole("dialog", { name: "Choose avatar" });
    if (action === "Escape") await userEvent.keyboard("{Escape}");
    else await userEvent.click(button(action));
    expect(await cancelled.promise).toEqual({ requestId: input.requestId });
    const feedback = "Avatar generation cancelled. The original avatar was not changed.";
    await expect.element(page.getByText(feedback, { exact: true })).toBeVisible();
    if (action === "Cancel generation") {
      await expect.element(imageSource()).toHaveTextContent(harnessSource);
      await expect.element(button("Use avatar")).toBeDisabled();
    } else {
      await expect.element(dialog).not.toBeInTheDocument();
    }
    const late = proposalFor(input, original, 0);
    lateProposal.resolve(late);
    expect(await discardedLate.promise).toEqual({ botId: null, proposalId: late.proposalId });
    expect(screen.container.textContent).toContain("🤖");
    expect(generate).toHaveBeenCalledOnce();
    expect(fixture.save).not.toHaveBeenCalled();
  },
);

it("preserves avatar selection and a failed regeneration across virtual row detachment", async () => {
  using fixture = setup({ configured: false });
  const proposal: BotAvatarProposal = {
    proposalId: BotAvatarProposalId.make("offscreen-avatar"),
    botId: original.id,
    chatId: original.homeChatId,
    sourceKind: "builtin_local",
    sourceLabel: "Local",
    prompt: "Round robot",
    previousAvatar: original.avatar,
    candidates,
    status: "pending",
    authVersion: original.authVersion,
    createdAt: at,
    expiresAt: "2099-01-01T00:00:00.000Z",
  };
  const started = Promise.withResolvers<void>();
  const reply = Deferred.makeUnsafe<BotAvatarProposal, Y3BotsError>();
  using _generate = answerRpc(methods.generateAvatarCandidates, () => {
    started.resolve();
    return Deferred.await(reply);
  });
  using _list = answerRpc(methods.listAvatarProposals, () =>
    Effect.succeed({ proposals: [proposal], undoableProposalId: null }),
  );
  using _get = answerRpc(methods.get, () => Effect.succeed({ bot: original }));
  const cancel = vi.fn(() => Effect.void);
  using _cancel = answerRpc(methods.cancelAvatarGeneration, cancel);
  await using screen = await render(fixture.wrap(<VirtualAvatarRow visible />));
  const candidate = page.getByRole("radio", { name: "Option 2" });
  await candidate.click();
  await expect.element(candidate).toBeChecked();
  await button("Regenerate").click();
  const dialog = page.getByRole("dialog", { name: "Regenerate" });
  await dialog.getByRole("button", { name: "Regenerate", exact: true }).click();
  await started.promise;

  await screen.rerender(fixture.wrap(<VirtualAvatarRow visible={false} />));
  expect(
    page.getByRole("heading", { name: "Bot avatar proposal", exact: true }).query(),
  ).toBeNull();
  await expect.element(dialog.getByRole("button", { name: "Generating avatars…" })).toBeDisabled();
  expect(cancel).not.toHaveBeenCalled();
  await act(() =>
    Deferred.doneUnsafe(reply, Effect.fail(new Y3BotsError({ code: "unavailable" }))),
  );
  const failure = dialog.getByText("Generation failed. The original avatar was not changed.");
  await expect.element(failure).toBeVisible();
  await screen.rerender(fixture.wrap(<VirtualAvatarRow visible />));
  await expect.element(failure).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.element(candidate).toBeChecked();
  expect(cancel).not.toHaveBeenCalled();
});

it("never offers a cancelled chat proposal, even across refreshes and a failed discard", async () => {
  using fixture = setup();
  const input = Promise.withResolvers<BotGenerateAvatarCandidatesInput>();
  const reply = Deferred.makeUnsafe<BotAvatarProposal>();
  const discardReply = Deferred.makeUnsafe<BotAvatarProposal, Y3BotsError>();
  const discarded = Promise.withResolvers<BotDiscardAvatarProposalInput>();
  const logged = Promise.withResolvers<void>();
  const cancel = vi.fn(() => Effect.void);
  let proposals: BotAvatarProposal[] = [];
  using _generate = answerRpc(
    methods.generateAvatarCandidates,
    (request: BotGenerateAvatarCandidatesInput) => {
      input.resolve(request);
      return Deferred.await(reply);
    },
  );
  using _list = answerRpc(methods.listAvatarProposals, () =>
    Effect.sync(() => ({ proposals, undoableProposalId: null })),
  );
  using _get = answerRpc(methods.get, () => Effect.succeed({ bot: original }));
  using _cancel = answerRpc(methods.cancelAvatarGeneration, cancel);
  using _discard = answerRpc(
    methods.discardAvatarProposal,
    (request: BotDiscardAvatarProposalInput) => {
      discarded.resolve(request);
      return Deferred.await(discardReply);
    },
  );
  using _warn = vi.spyOn(console, "warn").mockImplementation((message) => {
    if (message === "[y3Bots] Could not discard avatar proposal.") logged.resolve();
  });
  using bufferCheck = new DisposableStack();
  bufferCheck.defer(() => {
    const replayed = vi.fn();
    const unsubscribe = toastManager[" subscribe"](replayed);
    unsubscribe();
    expect(replayed).not.toHaveBeenCalled();
  });
  await using screen = await render(
    fixture.wrap(
      <ToastProvider>
        <BotAvatarWorkspace />
      </ToastProvider>,
    ),
  );
  using toast = vi.spyOn(toastManager, "add");
  using toastCleanup = new DisposableStack();
  toastCleanup.defer(() => {
    for (const result of toast.mock.results)
      if (result.type === "return") toastManager.close(result.value);
  });
  const offered = vi.fn();
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.textContent?.includes("Replace with new avatar")) offered();
      }
    }
  });
  observer.observe(screen.container, { childList: true, subtree: true });
  using _observer = { [Symbol.dispose]: () => observer.disconnect() };

  await userEvent.click(button("Generate AI avatar"));
  await userEvent.fill(
    page.getByRole("textbox", { name: "Avatar prompt" }),
    "Cancelled chat avatar",
  );
  await userEvent.click(button("Generate two candidates"));
  const request = await input.promise;
  expect(request.botId).toBe(original.id);
  await userEvent.click(button("Close"));
  await expect
    .element(page.getByRole("dialog", { name: "Generate AI avatar" }))
    .not.toBeInTheDocument();
  expect(cancel).toHaveBeenCalledExactlyOnceWith({ requestId: request.requestId });
  await expect
    .element(page.getByText("Avatar generation cancelled. The original avatar was not changed."))
    .toBeVisible();

  const late = proposalFor(request, original, 0);
  proposals = [late];
  // Simulate a chat refresh after host commit but before the generation reply is delivered.
  await act(async () => expect((await fixture.refreshProposals()).proposals).toEqual([]));
  Deferred.doneUnsafe(reply, Effect.succeed(late));
  expect(await discarded.promise).toEqual({ botId: original.id, proposalId: late.proposalId });
  await act(async () => expect((await fixture.refreshProposals()).proposals).toEqual([]));
  Deferred.doneUnsafe(discardReply, Effect.fail(new Y3BotsError({ code: "unavailable" })));
  await logged.promise;
  await act(async () => expect((await fixture.refreshProposals()).proposals).toEqual([]));
  expect(screen.container.textContent).not.toContain(late.prompt);
  expect(offered).not.toHaveBeenCalled();
});

it("locks harness generation through a failed post-save capability reload until reverified", async () => {
  using fixture = setup();
  const reload = Deferred.makeUnsafe<BotAvatarCapabilities, Y3BotsError>();
  const generate = vi.fn((request: BotGenerateAvatarCandidatesInput) =>
    Effect.succeed(proposalFor(request, original, 0)),
  );
  using _generate = answerRpc(methods.generateAvatarCandidates, generate);
  await using _screen = await render(fixture.wrap(<SavedAvatarPicker />));
  await userEvent.click(button("AI generation"));
  await expect.element(page.getByText(`Verified harness and model: ${harnessLabel}`)).toBeVisible();
  await userEvent.click(button("Image generation settings"));
  const settings = page.getByRole("dialog", { name: "Image generation settings" });
  const personalLabel = "Codex · codex-personal · gpt-6.3-astra";
  await userEvent.click(settings.getByRole("combobox", { name: "Verified harness and model" }));
  await userEvent.click(option(personalLabel));
  fixture.loadCapabilities.mockImplementationOnce(() => Deferred.await(reload));
  await userEvent.click(settings.getByRole("button", { name: "Save", exact: true }));
  await expect.element(settings.getByText("Image generation settings saved.")).toBeVisible();
  await userEvent.click(settings.getByRole("button", { name: "Cancel", exact: true }));
  const generateButton = button("Generate two candidates");
  await expect.element(generateButton).toBeDisabled();
  await expect.element(page.getByText("Loading image generation capabilities…")).toBeVisible();
  Deferred.doneUnsafe(reload, Effect.fail(new Y3BotsError({ code: "unavailable" })));
  await expect.element(button("Retry")).toBeVisible();
  await expect.element(generateButton).toBeDisabled();
  await expect
    .element(page.getByText(`Verified harness and model: ${harnessLabel}`))
    .not.toBeInTheDocument();
  expect(generate).not.toHaveBeenCalled();
  await userEvent.click(button("Retry"));
  await expect
    .element(page.getByText(`Verified harness and model: ${personalLabel}`))
    .toBeVisible();
  await userEvent.click(generateButton);
  expect(generate).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      source: "harness",
      expectedHarnessId: "codex-personal",
      expectedModel: selection.model,
    }),
  );
});

it.each(["Cancel", "Close", "Escape"] as const)(
  "cancels Test connection via %s and ignores a late reply",
  async (action) => {
    using fixture = setup();
    const input = Promise.withResolvers<BotTestImageGenConfigInput>();
    const reply = Deferred.makeUnsafe<void>();
    const cancelled = Promise.withResolvers<BotCancelAvatarGenerationInput>();
    using _test = answerRpc(methods.testImageGenConfig, (request: BotTestImageGenConfigInput) => {
      input.resolve(request);
      return Deferred.await(reply);
    });
    using _cancel = answerRpc(
      methods.cancelAvatarGeneration,
      (request: BotCancelAvatarGenerationInput) => Effect.sync(() => cancelled.resolve(request)),
    );
    function Settings() {
      const [open, setOpen] = useState(true);
      return open ? (
        <BotImageGenSettingsDialog environmentId={ENVIRONMENT_ID} onClose={() => setOpen(false)} />
      ) : (
        <button type="button" onClick={() => setOpen(true)}>
          Reopen settings
        </button>
      );
    }
    await using _screen = await render(fixture.wrap(<Settings />));
    await userEvent.click(button("Test connection"));
    const request = await input.promise;
    expect(request.requestId).toEqual(expect.any(String));
    if (action === "Escape") await userEvent.keyboard("{Escape}");
    else await userEvent.click(button(action));
    expect(await cancelled.promise).toEqual({ requestId: request.requestId });
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(button("Reopen settings"));
    await act(() => Deferred.doneUnsafe(reply, Effect.void));
    await expect.element(button("Test connection")).toBeEnabled();
    await expect
      .element(page.getByText("Image generation test succeeded."))
      .not.toBeInTheDocument();
  },
);

it("reports structured Test connection failure, rechecks the host, and reports a failed Save", async () => {
  using fixture = setup();
  const reload = Deferred.makeUnsafe<BotAvatarCapabilities>();
  using _test = answerRpc(methods.testImageGenConfig, () =>
    Effect.fail(
      new Y3BotsError({
        code: "unavailable",
        avatarGenerationReason: "harness_unavailable",
        detail: "opaque provider trace",
      }),
    ),
  );
  using _save = answerRpc(methods.saveImageGenConfig, () =>
    Effect.fail(new Y3BotsError({ code: "internal" })),
  );
  await using _screen = await render(
    fixture.wrap(<BotImageGenSettingsDialog environmentId={ENVIRONMENT_ID} onClose={() => {}} />),
  );
  await expect.element(button("Test connection")).toBeEnabled();
  fixture.loadCapabilities.mockClear();
  fixture.loadCapabilities.mockImplementationOnce(() => Deferred.await(reload));
  await userEvent.click(button("Test connection"));
  const error =
    "The selected harness and model are no longer available or authenticated on this host.";
  const alert = page.getByRole("alert").filter({ hasText: error });
  await expect.element(alert).toHaveTextContent(error);
  expect(alert.element().textContent).not.toContain("opaque provider trace");
  await expect.element(button("Test connection")).toBeDisabled();
  expect(fixture.loadCapabilities).toHaveBeenCalledOnce();
  Deferred.doneUnsafe(
    reload,
    Effect.succeed({
      builtinLocalAvailable: true,
      harnesses: [],
      imageGenConfig: { mode: "harness", harnessSelection: selection },
    }),
  );
  await expect
    .element(
      page.getByText(
        "No live harness and model have verified image generation support on this host.",
      ),
    )
    .toBeVisible();
  await userEvent.click(imageSource());
  await userEvent.click(option("Built-in local generation"));
  await userEvent.click(button("Save"));
  await expect
    .element(page.getByRole("alert").filter({ hasText: "Could not save. Try again." }))
    .toBeVisible();
});

it.each(["inactive", "retargeted", "unmounted"] as const)(
  "invalidates a request when %s without discarding the previous proposal",
  async (change) => {
    using fixture = setup();
    const input = Promise.withResolvers<BotGenerateAvatarCandidatesInput>();
    const discarded = Promise.withResolvers<BotDiscardAvatarProposalInput>();
    const reply = Deferred.makeUnsafe<BotAvatarProposal>();
    const cancel = vi.fn(() => Effect.void);
    const onGenerate = vi.fn();
    const previousProposal = proposalFor(
      { prompt: "Previous draft", source: "harness" },
      original,
      0,
    );
    const discard = vi.fn((request: BotDiscardAvatarProposalInput) =>
      Effect.sync(() => {
        discarded.resolve(request);
        return {
          ...previousProposal,
          proposalId: request.proposalId,
          status: "discarded" as const,
        };
      }),
    );
    using _generate = answerRpc(
      methods.generateAvatarCandidates,
      (request: BotGenerateAvatarCandidatesInput) => {
        input.resolve(request);
        return Deferred.await(reply);
      },
    );
    using _cancel = answerRpc(methods.cancelAvatarGeneration, cancel);
    using _discard = answerRpc(methods.discardAvatarProposal, discard);
    function Draft({ active, targetId }: { active: boolean; targetId: string }) {
      const generation = useBotAvatarGeneration({
        environmentId: ENVIRONMENT_ID,
        initialPrompt: previousProposal.prompt,
        previousProposal,
        active,
        targetId,
      });
      return (
        <BotAvatarGenerator
          environmentId={ENVIRONMENT_ID}
          generation={generation}
          disabled={false}
          onGenerate={onGenerate}
        />
      );
    }
    await using screen = await render(fixture.wrap(<Draft active targetId="first" />));
    await userEvent.click(button("Regenerate"));
    const request = await input.promise;
    if (change === "unmounted") await screen.unmount();
    else
      await screen.rerender(
        fixture.wrap(
          <Draft
            active={change !== "inactive"}
            targetId={change === "retargeted" ? "next" : "first"}
          />,
        ),
      );
    expect(cancel).toHaveBeenCalledExactlyOnceWith({ requestId: request.requestId });
    const late = proposalFor(request, original, 1);
    Deferred.doneUnsafe(reply, Effect.succeed(late));
    expect(await discarded.promise).toEqual({ botId: null, proposalId: late.proposalId });
    expect(discard).toHaveBeenCalledOnce();
    expect(onGenerate).not.toHaveBeenCalled();
  },
);

it.each([
  ["timeout", "头像生成超时，未能完成。原头像未更改。"],
  ["harness_unavailable", "所选运行环境和模型在此主机上已不可用或未登录。"],
  ["generation_failed", "头像生成失败。原头像未更改。"],
] as const)(
  "renders localized %s feedback without switching sources or leaking server details",
  async (avatarGenerationReason, message) => {
    using fixture = setup();
    const generate = vi.fn(() =>
      Effect.fail(
        new Y3BotsError({
          code: "unavailable",
          avatarGenerationReason,
          detail: "opaque provider trace",
        }),
      ),
    );
    using _generate = answerRpc(methods.generateAvatarCandidates, generate);
    await using screen = await render(fixture.wrap(<SavedAvatarPicker />), { locale: "zh" });
    await userEvent.click(button("AI 生图"));
    await expect.element(button("生成两个候选头像")).toBeEnabled();
    fixture.loadCapabilities.mockClear();
    await userEvent.click(button("生成两个候选头像"));
    const alert = page.getByRole("alert");
    await expect.element(alert.getByText(message, { exact: true })).toBeVisible();
    expect(alert.element().textContent).not.toContain("opaque provider trace");
    await expect.element(alert.getByRole("button", { name: "重试" })).toBeEnabled();
    await expect.element(alert.getByRole("button", { name: "选择其他来源" })).toBeEnabled();
    await expect.element(imageSource("生图来源")).toHaveTextContent("支持生图的 Harness 和模型");
    expect(screen.container.textContent).toContain("🤖");
    expect(generate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ source: "harness" }),
    );
    expect(fixture.loadCapabilities).toHaveBeenCalledTimes(
      avatarGenerationReason === "harness_unavailable" ? 1 : 0,
    );
    expect(fixture.save).not.toHaveBeenCalled();
  },
);
