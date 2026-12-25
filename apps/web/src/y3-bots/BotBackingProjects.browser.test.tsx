import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopedProjectKey } from "@t3tools/client-runtime/environment";
import {
  BotChatId,
  BotId,
  DEFAULT_CLIENT_SETTINGS,
  ProjectId,
  ProviderInstanceId,
  Y3_BOTS_WS_METHODS as methods,
  type BotDeleteInput,
  type BotIndexEvent,
  type BotSummary,
} from "@t3tools/contracts";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { openCommandPalette } from "~/commandPaletteBus";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { LAST_USED_PROJECT_STORAGE_KEY, createNewThreadHandler } from "~/hooks/useHandleNewThread";
import { getRouter } from "~/router";
import { runMainWindowCommand } from "~/shortcuts/dispatcher";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";
import { readNonBotProjects } from "./state";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Keep the project shell, Bot index and shortcut routing real; substitute only the socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("keeps backing projects out of landing, the Projects sidebar, palette and new-thread shortcuts after deletion and on a cold snapshot", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1250, 900);
  const at = "2026-01-01T00:00:00.000Z";
  const deletedOnServer = {
    id: ProjectId.make("deleted-before-load"),
    title: "Previous isolated backing project",
  };
  const currentBacking = {
    id: ProjectId.make("deleted-live"),
    title: "Current isolated backing project",
  };
  const bot: BotSummary = {
    id: BotId.make("tombstone-bot"),
    name: "Delete fixture Bot",
    avatar: DEFAULT_BOT_AVATAR,
    role: "",
    status: "active",
    hostEnvironmentId: ENVIRONMENT_ID,
    workspaceMode: "isolated",
    backingProjectId: currentBacking.id,
    homeChatId: BotChatId.make("tombstone-home"),
    defaultModelSelection: {
      providerInstanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
    },
    permissionCeiling: "read-only",
    enabledMcpServers: [],
    enabledSkills: [],
    authVersion: 0,
    createdAt: at,
    updatedAt: at,
    latestMessagePreview: null,
    latestActivityAt: null,
    unreadCount: 0,
    needsYouCount: 0,
    activeRunCount: 0,
    runState: "idle",
  };
  using _environment = installFakeEnvironment([threadWithHistory("visible-project-chat", 0)], {
    botsEnabled: true,
    extraProjects: [deletedOnServer, currentBacking],
  });
  const delta = Promise.withResolvers<BotIndexEvent>();
  const remove = vi.fn(({ botId }: BotDeleteInput) => {
    delta.resolve({
      type: "delta",
      fromRevision: 1,
      revision: 2,
      upserted: [],
      removed: [botId],
      deletedBackingProjectIds: [currentBacking.id],
    });
    return Effect.succeed({ botId });
  });
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.make({
      type: "snapshot",
      revision: 1,
      bots: [bot],
      deletedBackingProjectIds: [deletedOnServer.id],
    }).pipe(
      Stream.concat(Stream.fromEffect(Effect.promise(() => delta.promise))),
      Stream.concat(Stream.never),
    ),
  );
  using _list = answerRpc(methods.list, () =>
    Effect.succeed({
      revision: remove.mock.calls.length ? 2 : 1,
      bots: remove.mock.calls.length ? [] : [bot],
      deletedBackingProjectIds: [deletedOnServer.id],
    }),
  );
  using _remove = answerRpc(methods.delete, remove);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  await using _screen = await render(<AppRoot router={router} />, { router: false });
  const activeBot = page.getByRole("link", { name: /Delete fixture Bot/ });
  await expect.element(activeBot).toBeVisible();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  function landedProject() {
    const draftId = DraftId.make(router.state.location.pathname.replace(/^\/draft\//, ""));
    return useComposerDraftStore.getState().getDraftSession(draftId)?.projectId;
  }
  expect(landedProject()).toBe(PROJECT_ID);

  async function checkOrdinaryProjects() {
    await expect
      .element(page.getByText(deletedOnServer.title, { exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText(currentBacking.title, { exact: true }))
      .not.toBeInTheDocument();
    expect(readNonBotProjects().map(({ id }) => id)).toEqual([PROJECT_ID]);
    await act(() => openCommandPalette({ open: "new-thread-in" }));
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await expect.element(palette.getByText("render", { exact: true })).toBeVisible();
    await expect
      .element(palette.getByText(deletedOnServer.title, { exact: true }))
      .not.toBeInTheDocument();
    await expect
      .element(palette.getByText(currentBacking.title, { exact: true }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await userEvent.keyboard("{Escape}");
    await expect.element(palette).not.toBeInTheDocument();
  }
  await checkOrdinaryProjects();
  await userEvent.hover(activeBot);
  await userEvent.click(page.getByRole("button", { name: "Bot actions" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Delete Bot" }));
  const confirm = page.getByRole("alertdialog");
  await userEvent.fill(
    confirm.getByRole("textbox", { name: "Type Delete fixture Bot to confirm" }),
    bot.name,
  );
  await userEvent.click(confirm.getByRole("button", { name: "Permanently Delete" }));
  await expect.element(activeBot).not.toBeInTheDocument();
  expect(remove).toHaveBeenCalledWith({ botId: bot.id, confirmName: bot.name });
  await checkOrdinaryProjects();

  const deletedRef = scopeProjectRef(ENVIRONMENT_ID, currentBacking.id);
  expect(await createNewThreadHandler(router)(deletedRef)).toBeNull();
  const oldLastUsed = localStorage.getItem(LAST_USED_PROJECT_STORAGE_KEY);
  using _storage = {
    [Symbol.dispose]: () => {
      if (oldLastUsed === null) localStorage.removeItem(LAST_USED_PROJECT_STORAGE_KEY);
      else localStorage.setItem(LAST_USED_PROJECT_STORAGE_KEY, oldLastUsed);
    },
  };
  localStorage.setItem(LAST_USED_PROJECT_STORAGE_KEY, JSON.stringify(scopedProjectKey(deletedRef)));
  await router.navigate({ to: `/${ENVIRONMENT_ID}/visible-project-chat` });
  await act(() => {
    expect(
      runMainWindowCommand("chat.newLocal", new KeyboardEvent("keydown", { cancelable: true })),
    ).toBe(true);
  });
  await expect.poll(landedProject).toBe(PROJECT_ID);
});
