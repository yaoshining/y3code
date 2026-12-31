import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotChatId,
  BotMemoryRevisionId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotCreateMemoryTopicInput,
  type BotDetail,
  type BotGetMemoryRevisionInput,
  type BotListMemoryRevisionsInput,
  type BotMemoryFileInput,
  type BotMemoryMutationResult,
  type BotMemoryPath,
  type BotMemoryRevision,
  type BotRollbackMemoryFileInput,
  type BotWriteMemoryFileInput,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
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

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Only the socket driver is replaced; the app and its query atoms are real.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("refreshes memory history after save, restore and topic creation without losing conflicting drafts", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1280, 900);
  const at = "2026-01-01T00:00:00.000Z";
  const thread = threadWithHistory("bot-memory", 0);
  using _environment = installFakeEnvironment([thread], { botsEnabled: true });
  const botId = BotId.make("memory-bot");
  const chatId = BotChatId.make("memory-home");
  const selection = {
    providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
    model: CODEX_PROVIDER.models[0]!.slug,
  };
  const detail: BotDetail = {
    bot: {
      id: botId,
      name: "Memory Bot",
      avatar: { kind: "emoji", emoji: "🤖" },
      role: "",
      status: "active",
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
  const index = {
    revision: 0,
    bots: [
      {
        ...detail.bot,
        runState: "idle" as const,
        latestMessagePreview: null,
        latestActivityAt: null,
        needsYouCount: 0,
        unreadCount: 0,
        activeRunCount: 0,
      },
    ],
  };
  const remoteChange = Promise.withResolvers<void>();
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.make({ type: "snapshot" as const, ...index }).pipe(
      Stream.concat(
        Stream.fromEffect(
          Effect.promise(() => remoteChange.promise).pipe(
            Effect.as({
              type: "delta" as const,
              fromRevision: 0,
              revision: 1,
              upserted: index.bots.map((bot) => ({ ...bot })),
              removed: [],
            }),
          ),
        ),
      ),
      Stream.concat(Stream.never),
    ),
  );
  using _list = answerRpc(methods.list, () => Effect.succeed(index));
  using _detail = answerRpc(methods.get, () => Effect.succeed(detail));

  const history = new Map<BotMemoryPath, readonly BotMemoryRevision[]>();
  const latest = (path: BotMemoryPath) => history.get(path)![0]!;
  const file = ({ path, content, revisionId, createdAt }: BotMemoryRevision) => ({
    path,
    kind: path === "MEMORY.md" ? ("memory" as const) : ("topic" as const),
    currentRevision: revisionId,
    updatedAt: createdAt,
    sizeBytes: new TextEncoder().encode(content).length,
  });
  const commit = (
    path: BotMemoryPath,
    content: string,
    fields: Pick<BotMemoryRevision, "author" | "summary" | "rolledBackFromVersion">,
  ): BotMemoryMutationResult => {
    const previous = history.get(path) ?? [];
    const version = previous.length + 1;
    const revision = {
      path,
      version,
      revisionId: BotMemoryRevisionId.make(`${path.replaceAll(/[^a-z0-9-]/gi, "-")}-${version}`),
      createdAt: `2026-01-01T00:00:0${version}.000Z`,
      ...fields,
    };
    const row = { ...revision, content };
    history.set(path, [row, ...previous]);
    return { file: file(row), revision };
  };
  const original = "# Initial memory";
  const saved = "# Updated memory";
  const summary = "Record the release decision";
  const topic: BotMemoryPath = "topics/release-notes.md";
  const draft = "# Unsaved local work";
  const v1 = commit("MEMORY.md", original, { author: "owner" });
  using _files = answerRpc(methods.listMemoryFiles, () =>
    Effect.sync(() => ({ files: [...history.keys()].map((path) => file(latest(path))) })),
  );
  using _read = answerRpc(methods.readMemoryFile, ({ path }: BotMemoryFileInput) =>
    Effect.sync(() => ({ ...file(latest(path)), content: latest(path).content })),
  );
  const refetchStarted = vi.fn();
  const releaseHistory = Promise.withResolvers<void>();
  using _history = answerRpc(methods.listMemoryRevisions, ({ path }: BotListMemoryRevisionsInput) =>
    Effect.gen(function* () {
      const items = history.get(path)!.map(({ content: _content, ...row }) => row);
      if (path === "MEMORY.md" && items[0]?.version === 2) {
        refetchStarted();
        yield* Effect.promise(() => releaseHistory.promise);
      }
      return { items, nextCursor: null };
    }),
  );
  const findRevision = ({ path, revisionId }: BotGetMemoryRevisionInput) =>
    history.get(path)!.find((row) => row.revisionId === revisionId)!;
  using _revision = answerRpc(methods.getMemoryRevision, (input: BotGetMemoryRevisionInput) =>
    Effect.sync(() => findRevision(input)),
  );
  const topicWriteStarted = Promise.withResolvers<void>();
  const releaseTopicWrite = Promise.withResolvers<void>();
  const write = vi.fn(({ path, content, summary, expectedRevision }: BotWriteMemoryFileInput) =>
    Effect.gen(function* () {
      if (path === topic) {
        topicWriteStarted.resolve();
        yield* Effect.promise(() => releaseTopicWrite.promise);
      }
      if (expectedRevision !== latest(path).revisionId)
        return yield* new Y3BotsError({ code: "revision_conflict", botId });
      return commit(path, content, { author: "owner", ...(summary ? { summary } : {}) });
    }),
  );
  using _write = answerRpc(methods.writeMemoryFile, write);
  using _restore = answerRpc(methods.rollbackMemoryFile, (input: BotRollbackMemoryFileInput) =>
    Effect.sync(() => {
      expect(input.expectedRevision).toBe(latest(input.path).revisionId);
      expect(input.revisionId).toBe(v1.revision.revisionId);
      const previous = findRevision(input);
      return commit(input.path, previous.content, {
        author: "rollback",
        rolledBackFromVersion: previous.version,
      });
    }),
  );
  using _create = answerRpc(methods.createMemoryTopic, (input: BotCreateMemoryTopicInput) =>
    Effect.sync(() => commit(`topics/${input.slug}.md`, input.content, { author: "owner" })),
  );

  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/bots/${ENVIRONMENT_ID}/${botId}?tab=memory`] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });
  const historyPanel = screen.getByRole("complementary", { name: "Bot details" });
  const row = (version: number) =>
    historyPanel
      .getByRole("listitem")
      .filter({ has: page.getByText(`v${version}`, { exact: true }) });
  const current = (version: number) => row(version).getByText("Current", { exact: true });
  const editor = screen.getByRole("textbox", { name: "Markdown memory editor" });
  const save = screen.getByRole("button", { name: "Save revision" });
  await expect.element(current(1)).toBeVisible();
  await expect.element(editor).toHaveValue(original);
  await userEvent.fill(editor, saved);
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Revision summary (optional)" }),
    summary,
  );
  await userEvent.click(save);
  await expect.element(current(2)).toBeVisible();
  await expect.element(row(2).getByText(summary)).toBeVisible();
  await expect.element(row(2).getByText(/Owner/)).toBeVisible();
  await expect
    .element(row(2).getByRole("time"))
    .toHaveAttribute("datetime", latest("MEMORY.md").createdAt);
  expect(write).toHaveBeenCalledWith(
    expect.objectContaining({ expectedRevision: v1.revision.revisionId }),
  );
  await vi.waitFor(() => expect(refetchStarted).toHaveBeenCalled());
  releaseHistory.resolve();

  await userEvent.click(row(1).getByRole("button", { name: "Compare" }));
  await expect
    .element(screen.getByLabelText("Line-by-line memory diff").getByText(/Initial memory/))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Restore to v1" }));
  await expect.element(current(3)).toBeVisible();
  await expect.element(editor).toHaveValue(original);
  await expect.element(row(1).getByRole("button", { name: "Compare" })).toBeEnabled();
  await expect.element(row(2).getByRole("button", { name: "Compare" })).toBeEnabled();

  await userEvent.click(screen.getByRole("button", { name: "New topic" }));
  const dialog = page.getByRole("dialog", { name: "New memory topic" });
  await userEvent.fill(dialog.getByRole("textbox", { name: "Topic file name" }), "release-notes");
  await userEvent.fill(dialog.getByRole("textbox", { name: "Markdown" }), "# Release notes");
  await userEvent.click(dialog.getByRole("button", { name: "Create topic" }));
  await expect
    .element(screen.getByRole("button", { name: topic }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(editor).toHaveValue("# Release notes");
  await expect.element(current(1)).toBeVisible();
  await expect.element(row(3)).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: "MEMORY.md", exact: true }));
  await expect.element(current(3)).toBeVisible();
  await userEvent.fill(editor, draft);
  await userEvent.click(screen.getByRole("button", { name: "Undo memory edit" }));
  await expect.element(editor).toHaveValue(original);
  await expect.element(save).toBeDisabled();
  const remote = "# Saved by a second client";
  commit("MEMORY.md", remote, { author: "owner" });
  remoteChange.resolve();
  await expect.element(current(4)).toBeVisible();
  await expect.element(editor).toHaveValue(remote);

  await userEvent.fill(editor, draft);
  const expectedRevision = latest("MEMORY.md").revisionId;
  commit("MEMORY.md", "# A newer change on the host", { author: "bot" });
  await userEvent.click(save);
  await expect.element(screen.getByText("A newer revision exists")).toBeVisible();
  await expect.element(editor).toHaveValue(draft);
  expect(write).toHaveBeenLastCalledWith(
    expect.objectContaining({ expectedRevision, content: draft }),
  );

  const topicTab = screen.getByRole("button", { name: topic });
  const memoryTab = screen.getByRole("button", { name: "MEMORY.md", exact: true });
  await userEvent.click(topicTab);
  const updatedTopic = "# Updated release notes";
  await userEvent.fill(editor, updatedTopic);
  await userEvent.click(save);
  await topicWriteStarted.promise;
  await userEvent.click(memoryTab);
  await expect.element(editor).toHaveValue(draft);
  releaseTopicWrite.resolve();
  await userEvent.click(topicTab);
  await expect.element(current(2)).toBeVisible();
  await expect.element(editor).toHaveValue(updatedTopic);
  await userEvent.click(memoryTab);
  await expect.element(editor).toHaveValue(draft);
  await expect.element(screen.getByText("A newer revision exists")).toBeVisible();
});
