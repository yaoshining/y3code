import { RegistryContext } from "@effect/atom-react";
import { createMemoryHistory } from "@tanstack/react-router";
import { BearerConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  scopeProjectRef,
  scopedProjectKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  BOT_BACKING_PROJECT_PREFIX,
  BotChatId,
  type BotCreateInput,
  type BotDetail,
  Y3_BOTS_WS_METHODS as methods,
  type BotDeleteInput,
  type BotIndexEvent,
  type BotSummary,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { openCommandPalette } from "~/commandPaletteBus";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { environmentCatalog } from "~/connection/catalog";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { LAST_USED_PROJECT_STORAGE_KEY, createNewThreadHandler } from "~/hooks/useHandleNewThread";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { runMainWindowCommand } from "~/shortcuts/dispatcher";
import { readProject, readProjects } from "~/state/entities";
import { environmentProjects } from "~/state/projects";
import { environmentServerConfigsAtom } from "~/state/server";
import { openThreadWorkspaceDialog } from "~/state/threadWorkspace";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  publishFakeProject,
  stageFakeThread,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { closeCreateBot } from "./CreateBotDialog";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";
import { canOpenNonBotProject, readNonBotProjects, useNonBotProjects, y3Bots } from "./state";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Keep the project shell, Bot index and shortcut routing real; substitute only the socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

function waitForListRevision(revision: number) {
  const list = y3Bots.list({ environmentId: ENVIRONMENT_ID, input: {} });
  const result = Promise.withResolvers<readonly BotSummary[]>();
  const unsubscribe = appAtomRegistry.subscribe(
    list,
    (value) => {
      if (AsyncResult.isSuccess(value) && value.value.revision === revision) {
        result.resolve(value.value.bots);
      }
    },
    { immediate: true },
  );
  return result.promise.finally(unsubscribe);
}

function waitForDetach(element: Element) {
  if (!element.isConnected) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (element.isConnected) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(element.ownerDocument, { childList: true, subtree: true });
  });
}

it.each(["local", "peer"] as const)(
  "drops a permanently deleted Bot from the open Archived Bots dialog (%s)",
  async (source) => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    await page.viewport(1250, 900);
    const at = "2026-03-05T00:00:00.000Z";
    const backingProjectId = ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}archive-fixture`);
    const bot = {
      id: BotId.make("archive-fixture"),
      name: "Archive fixture Bot",
      avatar: DEFAULT_BOT_AVATAR,
      role: "",
      status: "active",
      hostEnvironmentId: ENVIRONMENT_ID,
      workspaceMode: "isolated",
      backingProjectId,
      homeChatId: BotChatId.make("archive-fixture-home"),
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      defaultModelSelection: {
        providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
        model: CODEX_PROVIDER.models[0]!.slug,
      },
      permissionCeiling: "read-only",
      enabledSkills: [],
      enabledMcpServers: [],
      authVersion: 0,
      createdAt: at,
      updatedAt: at,
      latestMessagePreview: null,
      latestActivityAt: null,
      unreadCount: 0,
      needsYouCount: 0,
      activeRunCount: 0,
      runState: "idle",
    } satisfies BotSummary;
    const archived = { ...bot, status: "archived" as const };
    let publishIndex: ((event: BotIndexEvent) => void) | undefined;
    let revision = 1;
    let listing: BotSummary[] = [bot];
    const tombstones: ProjectId[] = [];
    function publishRemoval(deleted: boolean) {
      const fromRevision = revision++;
      publishIndex?.({
        type: "delta",
        fromRevision,
        revision,
        removed: [bot.id],
        upserted: [],
        ...(deleted ? { deletedBackingProjectIds: [...tombstones] } : {}),
      });
    }
    using _environment = installFakeEnvironment(
      [threadWithHistory("ordinary-archive-fixture", 0)],
      {
        botsEnabled: true,
      },
    );
    using _index = answerRpc(methods.subscribeIndex, () =>
      Stream.callback<BotIndexEvent>((events) =>
        Effect.sync(() => {
          publishIndex = (event) => {
            Queue.offerUnsafe(events, event);
          };
          publishIndex({
            type: "snapshot",
            revision,
            bots: listing.filter(({ status }) => status !== "archived"),
          });
        }),
      ),
    );
    using _list = answerRpc(methods.list, () =>
      Effect.succeed({ revision, bots: listing, deletedBackingProjectIds: [...tombstones] }),
    );
    using _archive = answerRpc(methods.archive, () =>
      Effect.sync(() => {
        listing = [archived];
        publishRemoval(false);
        return archived;
      }),
    );
    function deleteOnServer() {
      listing = [];
      tombstones.push(backingProjectId);
      if (source === "local") revision++;
      else publishRemoval(true);
    }
    const remove = vi.fn(({ botId }: BotDeleteInput) =>
      Effect.sync(() => {
        deleteOnServer();
        return { botId };
      }),
    );
    using _remove = answerRpc(methods.delete, remove);
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
    const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
    await router.load();
    await using _screen = await render(<AppRoot router={router} />, {
      router: false,
      locale: false,
    });
    const active = page.getByRole("link", { name: /Archive fixture Bot/ });
    await expect.element(active).toBeVisible();
    await active.click({ button: "right" });
    await userEvent.click(page.getByRole("menuitem", { name: "Archive Bot" }));
    await expect.element(active).not.toBeInTheDocument();

    const dialog = page.getByRole("dialog", { name: "Archived Bots" });
    const archivedRow = dialog.getByText(bot.name, { exact: true });
    const empty = dialog.getByText("No archived Bots");
    async function openArchived() {
      await userEvent.click(page.getByRole("button", { name: "Bots menu" }));
      await userEvent.click(page.getByRole("menuitem", { name: "Archived Bots" }));
    }
    await openArchived();
    await expect.element(archivedRow).toBeVisible();
    if (source === "local") {
      const input = { botId: bot.id, confirmName: bot.name };
      // Archived Bots has no delete form; run the same command without mounting a competing modal.
      const result = await act(() =>
        runAtomCommand(appAtomRegistry, y3Bots.delete, { environmentId: ENVIRONMENT_ID, input }),
      );
      expect(result._tag).toBe("Success");
      expect(remove).toHaveBeenCalledExactlyOnceWith(input);
    } else {
      // Another client completed the delete. This client only receives the index delta.
      await act(deleteOnServer);
      expect(remove).not.toHaveBeenCalled();
    }
    expect(await waitForListRevision(3)).toEqual([]);
    await expect.element(empty).toBeVisible();
    expect(archivedRow.query()).toBeNull();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    await openArchived();
    await expect.element(empty).toBeVisible();
    expect(archivedRow.query()).toBeNull();
  },
);

it.each(["creator", "peer", "cold"] as const)(
  "sends the first isolated Bot Home message without listing its workspace (%s)",
  async (surface) => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    await page.viewport(1250, 900);
    using _dialog = { [Symbol.dispose]: closeCreateBot };
    const at = "2026-01-01T00:00:00.000Z";
    const project = {
      id: ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}${surface}`),
      title: "Private backing workspace",
    };
    const ref = scopeProjectRef(ENVIRONMENT_ID, project.id);
    const ordinary = threadWithHistory(`ordinary-${surface}`, 0);
    const home = { ...threadWithHistory(`y3-bot-home-${surface}`, 0), projectId: project.id };
    const botId = BotId.make(`isolated-${surface}`);
    const chatId = BotChatId.make(`home-${surface}`);
    const model = {
      providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
      model: CODEX_PROVIDER.models[0]!.slug,
    };
    const bot: BotSummary = {
      id: botId,
      homeChatId: chatId,
      accessScope: "workspace",
      accessScopeEpoch: 0,
      effectiveAccessScope: "workspace",
      hostEnvironmentId: ENVIRONMENT_ID,
      name: "Isolated test Bot",
      role: "",
      avatar: DEFAULT_BOT_AVATAR,
      status: "active",
      workspaceMode: "isolated",
      backingProjectId: project.id,
      defaultModelSelection: model,
      permissionCeiling: "read-only",
      enabledSkills: [],
      enabledMcpServers: [],
      authVersion: 0,
      createdAt: at,
      updatedAt: at,
      latestMessagePreview: null,
      latestActivityAt: null,
      needsYouCount: 0,
      unreadCount: 0,
      activeRunCount: 0,
      runState: "idle",
    };
    const detail: BotDetail = {
      bot,
      chats: [
        {
          id: chatId,
          botId,
          kind: "home",
          title: "Home",
          threadId: home.id,
          projectId: project.id,
          workspaceLabel: "Isolated workspace",
          frozenModelSelection: model,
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
    const cold = surface === "cold";
    using _environment = installFakeEnvironment(cold ? [ordinary, home] : [ordinary], {
      botsEnabled: true,
      ...(cold ? { extraProjects: [project] } : {}),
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
    });
    let created = cold;
    const indexEvent = Promise.withResolvers<BotIndexEvent>();
    const provision = () => {
      stageFakeThread(home);
      created = true;
      indexEvent.resolve({
        type: "delta",
        revision: 1,
        fromRevision: 0,
        upserted: [bot],
        removed: [],
      });
    };
    using _index = answerRpc(methods.subscribeIndex, () =>
      Stream.make({
        type: "snapshot" as const,
        revision: cold ? 1 : 0,
        bots: cold ? [bot] : [],
      }).pipe(
        Stream.concat(Stream.fromEffect(Effect.promise(() => indexEvent.promise))),
        Stream.concat(Stream.never),
      ),
    );
    using _list = answerRpc(methods.list, () =>
      Effect.succeed({ revision: Number(created), bots: created ? [bot] : [] }),
    );
    using _get = answerRpc(methods.get, () => Effect.succeed(detail));
    const create = vi.fn((input: BotCreateInput) =>
      Effect.sync(() => {
        expect(input.workspaceMode).toBe("isolated");
        provision();
        return detail;
      }),
    );
    using _create = answerRpc(methods.create, create);
    const sent = Promise.withResolvers<OrchestrationV2Command>();
    using _dispatch = answerRpc(
      ORCHESTRATION_V2_WS_METHODS.dispatchCommand,
      (command: OrchestrationV2Command) =>
        Effect.sync(() => {
          if (command.type === "message.dispatch") sent.resolve(command);
          return { sequence: 10 };
        }),
    );
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
    const router = getRouter(
      createMemoryHistory({
        initialEntries: [
          cold ? `/bots/${ENVIRONMENT_ID}/${botId}` : `/${ENVIRONMENT_ID}/${ordinary.id}`,
        ],
      }),
    );
    await router.load();
    await using _screen = await render(<AppRoot router={router} />, { router: false });
    const editor = page.getByTestId("composer-editor");
    const send = page.getByRole("button", { name: "Submit message", exact: true });
    const activeBot = page.getByRole("link", { name: /Isolated test Bot/ });
    await expect.element(editor).toBeVisible();
    if (!cold) {
      expect(readProject(ref)).toBeNull();
      expect(readNonBotProjects().map(({ id }) => id)).toEqual([PROJECT_ID]);
    }
    if (surface === "creator") {
      await userEvent.click(page.getByRole("button", { name: "New Bot", exact: true }));
      const dialog = page.getByRole("dialog", { name: "New Bot" });
      await userEvent.fill(dialog.getByRole("textbox", { name: "Name", exact: true }), bot.name);
      await userEvent.click(dialog.getByRole("combobox", { name: "Provider", exact: true }));
      await userEvent.click(
        page.getByRole("option", { name: CODEX_PROVIDER.instanceId, exact: true }),
      );
      await userEvent.click(dialog.getByRole("combobox", { name: "Model", exact: true }));
      await userEvent.click(page.getByRole("option", { name: "GPT-5.4", exact: true }));
      await userEvent.click(dialog.getByRole("button", { name: "Create & Enable" }));
      await expect.element(page.getByRole("button", { name: "New Job Chat" })).toBeVisible();
      await userEvent.fill(editor, "First Home message");
      expect(readProject(ref)).toBeNull();
      expect(page.getByRole("button", { name: "Loading…", exact: true }).element()).toBeDisabled();
      await userEvent.keyboard("{Enter}");
      expect(page.getByText("Choose a project first").query()).toBeNull();
      await act(() => publishFakeProject(project));
    } else if (surface === "peer") {
      const { promise, resolve } = Promise.withResolvers<void>();
      const unsubscribe = appAtomRegistry.subscribe(
        environmentProjects.projectAtom(ref),
        (value) => {
          if (value !== null) resolve();
        },
      );
      await act(() => publishFakeProject(project));
      await promise;
      unsubscribe();
      expect(activeBot.query()).toBeNull();
      expect(readProjects().map(({ id }) => id)).toEqual([PROJECT_ID]);
      expect(canOpenNonBotProject(ref)).toBe(false);
      await act(provision);
      await userEvent.click(activeBot);
      await expect.element(page.getByRole("button", { name: "New Job Chat" })).toBeVisible();
    }
    if (surface !== "creator") await userEvent.fill(editor, "First Home message");
    await expect.element(send).toBeEnabled();
    expect(readProject(ref)?.id).toBe(project.id);
    expect(readProjects().map(({ id }) => id)).toEqual([PROJECT_ID]);
    expect(readNonBotProjects().map(({ id }) => id)).toEqual([PROJECT_ID]);
    await userEvent.click(send);
    expect(await sent.promise).toMatchObject({
      type: "message.dispatch",
      threadId: home.id,
      text: "First Home message",
    });
    expect(page.getByText("Choose a project first").query()).toBeNull();
  },
);

it("withholds a cached legacy backing project while its host config is unknown", async () => {
  const environmentId = EnvironmentId.make("legacy-backing-before-config");
  const project = {
    environmentId,
    id: ProjectId.make("legacy-backing"),
    title: "Cached legacy backing workspace",
    workspaceRoot: "/workspace/legacy-backing",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  using cleanup = new DisposableStack();
  const registry = cleanup.adopt(
    AtomRegistry.make({
      initialValues: [
        Atom.initialValue(
          environmentCatalog.catalogValueAtom,
          {
            isReady: true,
            entries: new Map([
              [
                environmentId,
                {
                  target: new BearerConnectionTarget({
                    environmentId,
                    connectionId: environmentId,
                    label: "Test host",
                  }),
                  profile: Option.none(),
                  enabled: true,
                },
              ],
            ]),
          },
          { skipInitialRun: true },
        ),
        Atom.initialValue(environmentProjects.projectsAtom, [project], { skipInitialRun: true }),
        Atom.initialValue(environmentServerConfigsAtom, new Map(), { skipInitialRun: true }),
      ],
    }),
    (registry) => registry.dispose(),
  );
  function DraftCandidates() {
    const projects = useNonBotProjects();
    return (
      <output>{projects.map(({ title }) => title).join(", ") || "No draft candidates"}</output>
    );
  }
  await using screen = await render(
    <RegistryContext value={registry}>
      <DraftCandidates />
    </RegistryContext>,
  );
  expect(screen.getByRole("status").element().textContent).toBe("No draft candidates");
});

it("keeps legacy backing projects out of ordinary project surfaces before and after deletion", async () => {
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
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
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
  const ordinary = threadWithHistory("visible-project-chat", 0);
  using _environment = installFakeEnvironment([ordinary], {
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
  const releaseIndex = Promise.withResolvers<void>();
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.fromEffect(Effect.promise(() => releaseIndex.promise)).pipe(
      Stream.map(() => ({
        type: "snapshot" as const,
        revision: 1,
        bots: [bot],
        deletedBackingProjectIds: [deletedOnServer.id],
      })),
      Stream.concat(Stream.fromEffect(Effect.promise(() => delta.promise))),
      Stream.concat(Stream.never),
    ),
  );
  using _list = answerRpc(methods.list, () =>
    Effect.succeed({
      revision: remove.mock.calls.length ? 2 : 1,
      bots: [],
      deletedBackingProjectIds: [deletedOnServer.id],
    }),
  );
  using _remove = answerRpc(methods.delete, remove);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  await using _screen = await render(<AppRoot router={router} />, { router: false });
  await waitForListRevision(1);
  await expect
    .element(page.getByRole("button", { name: "Add project", exact: true }).first())
    .toBeVisible();
  expect(readProjects().map(({ id }) => id)).toContain(currentBacking.id);
  expect(readNonBotProjects()).toEqual([]);
  expect(canOpenNonBotProject(scopeProjectRef(ENVIRONMENT_ID, currentBacking.id))).toBe(false);
  expect(router.state.location.pathname).toBe("/");
  await expect
    .element(page.getByText(currentBacking.title, { exact: true }))
    .not.toBeInTheDocument();
  await act(releaseIndex.resolve);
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
  expect(readProjects().map(({ id }) => id)).toContain(currentBacking.id);
  await act(() =>
    openThreadWorkspaceDialog(scopeThreadRef(ENVIRONMENT_ID, ordinary.id), "project"),
  );
  const move = page.getByRole("dialog", { name: "Move thread to project" });
  await expect.element(move.getByRole("searchbox")).toBeVisible();
  expect(move.getByText(currentBacking.title, { exact: true }).query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  await expect.element(move).not.toBeInTheDocument();

  (activeBot.element() as HTMLElement).focus();
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  await userEvent.click(page.getByRole("menuitem", { name: "Delete Bot" }));
  const confirm = page.getByRole("alertdialog");
  await userEvent.fill(
    confirm.getByRole("textbox", { name: "Type Delete fixture Bot to confirm" }),
    bot.name,
  );
  const popup = confirm.element();
  await userEvent.click(confirm.getByRole("button", { name: "Permanently Delete" }));
  await Promise.all([waitForDetach(popup), waitForListRevision(2)]);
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
  const landed = Promise.withResolvers<void>();
  const unsubscribe = router.subscribe("onResolved", ({ toLocation }) => {
    if (toLocation.pathname.startsWith("/draft/")) landed.resolve();
  });
  using _route = { [Symbol.dispose]: unsubscribe };
  await act(() => {
    expect(
      runMainWindowCommand("chat.newLocal", new KeyboardEvent("keydown", { cancelable: true })),
    ).toBe(true);
  });
  await landed.promise;
  expect(landedProject()).toBe(PROJECT_ID);
});
