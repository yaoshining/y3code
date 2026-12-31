import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  BOT_BACKING_PROJECT_PREFIX,
  BotChatId,
  Y3_BOTS_WS_METHODS as methods,
  type BotAssignThreadInput,
  type BotAuthorizeProjectInput,
  type BotCreateInput,
  type BotDeletionReport,
  type BotDetail,
  type BotIndexEvent,
  type BotProjectAuthorizationInput,
  type BotSummary,
} from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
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
import {
  answerRpc,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  publishFakeProject,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { openBotThreadAssignment } from "./BotThreadAssignmentDialog";
import { closeCreateBot, openCreateBot } from "./CreateBotDialog";
import { readNonBotProjects } from "./state";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Only replace the transport; run the real routes, dialogs and commands.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("creates an independent Home, confirms per-project grants, and reviews preserved checkouts after deletion", async () => {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  await page.viewport(1250, 900);
  using _dialog = { [Symbol.dispose]: closeCreateBot };
  const at = "2026-03-05T00:00:00.000Z";
  const botId = BotId.make("multi-project");
  const homeChatId = BotChatId.make("multi-home");
  const backingProjectId = ProjectId.make(`${BOT_BACKING_PROJECT_PREFIX}multi`);
  const projectA = { id: ProjectId.make("multi-a"), title: "Project A" };
  const projectB = { id: ProjectId.make("multi-b"), title: "Project B" };
  const projectC = { id: ProjectId.make("multi-c"), title: "Project C" };
  const home = { ...threadWithHistory("y3-bot-multi-home", 0), projectId: backingProjectId };
  const thread = { ...threadWithHistory("multi-assignment", 1), projectId: projectC.id };
  const model = {
    providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
    model: CODEX_PROVIDER.models[0]!.slug,
  };
  using _environment = installFakeEnvironment([home, thread], {
    botsEnabled: true,
    extraProjects: [
      projectA,
      projectB,
      projectC,
      { id: backingProjectId, title: "Private Multi Home" },
    ],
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
  });
  let detail: BotDetail | null = null;
  let revision = 0;
  let publish: ((event: BotIndexEvent) => void) | undefined;
  let reports: readonly BotDeletionReport[] = [];
  const summary = (): BotSummary[] =>
    detail
      ? [
          {
            ...detail.bot,
            authorizedProjectIds: detail.authorizedProjectIds ?? [],
            latestActivityAt: null,
            latestMessagePreview: null,
            unreadCount: 0,
            needsYouCount: 0,
            activeRunCount: 0,
            runState: "idle",
          },
        ]
      : [];
  const changed = (removed: BotId[] = []) =>
    publish?.({ type: "delta", fromRevision: revision++, revision, upserted: summary(), removed });
  using _index = answerRpc(methods.subscribeIndex, () =>
    Stream.callback<BotIndexEvent>((events) =>
      Effect.sync(() => {
        publish = (event) => {
          Queue.offerUnsafe(events, event);
        };
        publish({ type: "snapshot", revision, bots: summary() });
      }),
    ),
  );
  using _list = answerRpc(methods.list, () => Effect.succeed({ revision, bots: summary() }));
  using _get = answerRpc(methods.get, () => Effect.sync(() => detail!));
  using _presets = answerRpc(methods.listRolePresets, () => Effect.succeed([]));
  using _runs = answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null }));
  using _reports = answerRpc(methods.listDeletionReports, () => Effect.succeed(reports));
  using _report = answerRpc(methods.getDeletionReport, () => Effect.succeed(reports[0]!));
  const create = vi.fn((input: BotCreateInput) =>
    Effect.sync(() => {
      detail = {
        bot: {
          ...input,
          workspaceMode: "isolated",
          id: botId,
          status: "active",
          role: "",
          backingProjectId,
          homeChatId,
          accessScope: "workspace",
          accessScopeEpoch: 0,
          effectiveAccessScope: "workspace",
          authVersion: 0,
          permissionCeiling: "read-only",
          enabledSkills: [],
          enabledMcpServers: [],
          createdAt: at,
          updatedAt: at,
        },
        authorizedProjectIds: input.authorizedProjectIds ?? [],
        chats: [
          {
            id: homeChatId,
            botId,
            kind: "home",
            title: "Home",
            threadId: home.id,
            projectId: backingProjectId,
            workspaceLabel: "Private Multi Home",
            frozenModelSelection: model,
            permissionCeiling: "read-only",
            status: "active",
            createdAt: at,
            updatedAt: at,
            archivedAt: null,
          },
        ],
        items: [],
        workers: [],
        memoryFiles: [],
        automations: [],
      };
      changed();
      return detail;
    }),
  );
  using _create = answerRpc(methods.create, create);
  function grant(projectId: ProjectId, revoked: boolean) {
    const ids = (detail?.authorizedProjectIds ?? []).filter((id) => id !== projectId);
    detail = { ...detail!, authorizedProjectIds: revoked ? ids : [...ids, projectId] };
    changed();
    return {
      botId,
      projectId,
      authorizedAt: at,
      updatedAt: at,
      ...(revoked ? { revokedAt: at } : {}),
    };
  }
  const authorize = vi.fn((input: BotAuthorizeProjectInput) =>
    Effect.sync(() => grant(input.projectId, false)),
  );
  using _authorize = answerRpc(methods.authorizeProject, authorize);
  using _revoke = answerRpc(
    methods.revokeProjectAuthorization,
    (input: BotProjectAuthorizationInput) => Effect.sync(() => grant(input.projectId, true)),
  );
  const preview = {
    botId,
    botName: "Multi Bot",
    role: "",
    providerDriver: ProviderDriverKind.make("codex"),
    frozenModelSelection: model,
    effectiveCeiling: "read-only" as const,
    confirmationVersion: "first",
  };
  using _preview = answerRpc(methods.previewThreadAssignment, () =>
    Effect.succeed({
      environmentId: ENVIRONMENT_ID,
      projectId: projectC.id,
      threadId: thread.id,
      authorityEpoch: 0,
      assignment: null,
      busyReasonCode: null,
      eligibilityReasonCode: null,
      eligibleBots: [],
      candidates: [
        {
          ...preview,
          preview,
          ineligibleReason: "project_not_authorized",
          canAuthorizeProject: true,
        },
      ],
    }),
  );
  const assign = vi.fn((input: BotAssignThreadInput) =>
    Effect.sync(() => {
      grant(projectC.id, false);
      return {
        environmentId: ENVIRONMENT_ID,
        threadId: input.threadId,
        authorityEpoch: 1,
        assignment: null,
      };
    }),
  );
  using _assign = answerRpc(methods.assignThread, assign);
  using _delete = answerRpc(methods.delete, () =>
    Effect.sync(() => {
      reports = [
        {
          jobId: "multi-delete",
          botId,
          updatedAt: at,
          status: "completed",
          completedSteps: [],
          preservedWorktrees: [{ path: "/worktrees/kept", reasons: ["dirty"] }],
        },
      ];
      detail = null;
      changed([botId]);
      return { botId, report: reports[0]! };
    }),
  );
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  await using _screen = await render(<AppRoot router={router} />, { router: false, locale: false });
  await act(() => openCreateBot(ENVIRONMENT_ID));
  const dialog = page.getByRole("dialog", { name: "New Bot" });
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill("Multi Bot");
  await dialog.getByRole("combobox", { name: "Provider", exact: true }).click();
  await page.getByRole("option", { name: "Codex" }).click();
  await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: "GPT-5.4", exact: true }).click();
  const projectChoice = dialog.getByRole("checkbox", { name: "Project C" });
  const submit = dialog.getByRole("button", { name: "Create & Enable" });
  await expect.element(submit).toBeEnabled();
  await projectChoice.click();
  await expect.element(projectChoice).toBeChecked();
  await act(() => publishFakeProject({ ...projectC, archivedAt: at }));
  await expect.element(dialog.getByText(`Unavailable project: ${projectC.id}`)).toBeVisible();
  await expect.element(projectChoice).not.toBeInTheDocument();
  await expect.element(submit).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
  await dialog.getByRole("button", { name: "Remove", exact: true }).click();
  await expect.element(submit).toBeEnabled();
  await submit.click();
  await act(() => publishFakeProject({ ...projectC, archivedAt: null }));
  await page
    .getByRole("navigation", { name: "Bot sections" })
    .getByRole("link", { name: "Settings" })
    .click();
  expect(create.mock.lastCall?.[0]).toMatchObject({
    authorizedProjectIds: [],
    workspaceMode: "isolated",
  });
  for (const [index, project] of [projectA, projectB].entries()) {
    await page
      .getByRole("group", { name: project.title, exact: true })
      .getByRole("button", { name: "Authorize project" })
      .click();
    const authorization = page.getByRole("dialog", { name: "Authorize project" });
    await expect.element(authorization.getByText(project.title, { exact: false })).toBeVisible();
    expect(authorize).toHaveBeenCalledTimes(index);
    await authorization.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect.element(authorization).not.toBeInTheDocument();
  }
  await expect.element(page.getByRole("button", { name: "Revoke access" }).nth(1)).toBeVisible();
  const ordinaryProjects = readNonBotProjects().map(({ id }) => id);
  expect(ordinaryProjects).toEqual(expect.arrayContaining([projectA.id, projectB.id]));
  expect(ordinaryProjects).not.toContain(backingProjectId);
  await act(() => openBotThreadAssignment(scopeThreadRef(ENVIRONMENT_ID, thread.id), "bot-assign"));
  const assignment = page.getByRole("dialog", { name: "Assign to Bot" });
  await expect
    .element(assignment.getByText("This Bot is not authorized for the project."))
    .toBeVisible();
  await assignment.getByRole("radio", { name: /Multi Bot/ }).click();
  expect(assign).not.toHaveBeenCalled();
  await assignment.getByRole("button", { name: "Authorize project & assign" }).click();
  await expect.element(assignment).not.toBeInTheDocument();
  expect(assign).toHaveBeenCalledWith(expect.objectContaining({ authorizeProject: true, botId }));
  await page
    .getByRole("group", { name: projectA.title, exact: true })
    .getByRole("button", { name: "Revoke access" })
    .click();
  const revocation = page.getByRole("dialog", { name: "Revoke project authorization" });
  await expect
    .element(revocation.getByText(/Project files and ordinary threads will be kept/))
    .toBeVisible();
  await revocation.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect.element(revocation).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Delete Bot", exact: true }).click();
  const deletion = page.getByRole("alertdialog");
  await deletion.getByRole("textbox").fill("Multi Bot");
  await deletion.getByRole("button", { name: "Permanently Delete" }).click();
  const report = page.getByRole("dialog", { name: "Preserved worktrees" });
  await expect.element(report.getByText("/worktrees/kept")).toBeVisible();
  await expect.element(report.getByText("This worktree has uncommitted changes.")).toBeVisible();
  await report.getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("button", { name: "Bots menu" }).click();
  await page.getByRole("menuitem", { name: "Archived Bots" }).click();
  await page.getByRole("button", { name: /Review preserved worktrees/ }).click();
  await expect.element(report.getByText("/worktrees/kept")).toBeVisible();
});
