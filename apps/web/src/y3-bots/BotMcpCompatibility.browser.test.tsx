import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotChatId,
  BotCreateProposalId,
  BotId,
  DEFAULT_CLIENT_SETTINGS,
  ProviderInstanceId,
  Y3_BOTS_WS_METHODS as methods,
  Y3BotsError,
  type BotCheckMcpCompatibilityInput,
  type BotConfirmCreateProposalInput,
  type BotCreateInput,
  type BotCreateProposal,
  type BotDetail,
  type BotMcpCompatibilityReport,
  type BotMcpServerCompatibility,
  type BotSummary,
  type BotUpdateInput,
} from "@t3tools/contracts";
import { BOT_PROPOSAL_TOOL_NAMES } from "@t3tools/y3-bots/permissions";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  setFakeMcpGatewayEnabled,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { closeCreateBot, openCreateBot } from "./CreateBotDialog";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Exercise the real forms, atom queries and command guards; substitute only the socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-03-05T00:00:00.000Z";
const thread = threadWithHistory("bot-mcp-compatibility", 0);
const botId = BotId.make("mcp-bot");
const homeChatId = BotChatId.make("mcp-home");
const selection = {
  providerInstanceId: ProviderInstanceId.make(CODEX_PROVIDER.instanceId),
  model: "gpt-5.4",
};
const draft = {
  workspaceMode: "isolated",
  hostEnvironmentId: ENVIRONMENT_ID,
  name: "MCP Bot",
  role: "Review project changes",
  soul: "Check the documentation.",
  avatar: { kind: "emoji", emoji: "🦉" },
  defaultModelSelection: selection,
  permissionCeiling: "read-only",
  enabledSkills: [],
  enabledMcpServers: [],
} as const satisfies BotCreateInput;

function detail(servers: readonly string[] = [], skills: readonly string[] = []): BotDetail {
  return {
    bot: {
      ...draft,
      id: botId,
      status: "active",
      enabledMcpServers: servers,
      enabledSkills: skills,
      homeChatId,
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
}

async function mountApp(
  stack: AsyncDisposableStack,
  {
    current = detail(),
    settings = false,
    gatewayEnabled = true,
  }: {
    current?: BotDetail;
    settings?: boolean;
    gatewayEnabled?: boolean;
  } = {},
) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(1250, 900);
  stack.use(
    installFakeEnvironment([thread], {
      botsEnabled: true,
      settings: { mcpGatewayEnabled: gatewayEnabled },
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
  const bots: BotSummary[] = settings
    ? [
        {
          ...current.bot,
          latestMessagePreview: null,
          latestActivityAt: null,
          needsYouCount: 0,
          unreadCount: 0,
          activeRunCount: 0,
          runState: "idle",
        },
      ]
    : [];
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.make({ type: "snapshot", revision: 0, bots }).pipe(Stream.concat(Stream.never)),
    ),
  );
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision: 0, bots })));
  stack.use(answerRpc(methods.get, () => Effect.succeed(current)));
  stack.use(answerRpc(methods.listRolePresets, () => Effect.succeed([])));
  stack.use(answerRpc(methods.listRuns, () => Effect.succeed({ items: [], nextCursor: null })));
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, onboardingCompletedAt: at });
  const entry = settings
    ? `/bots/${ENVIRONMENT_ID}/${botId}?tab=settings`
    : `/${ENVIRONMENT_ID}/${thread.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [entry] }));
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false, locale: false }));
  stack.defer(closeCreateBot);
}

const dialog = page.getByRole("dialog", { name: "New Bot" });
const createButton = dialog.getByRole("button", { name: "Create & Enable" });

async function fillDraft() {
  await act(() => openCreateBot(ENVIRONMENT_ID));
  await dialog.getByRole("textbox", { name: "Name", exact: true }).fill(draft.name);
  await dialog.getByRole("combobox", { name: "Provider", exact: true }).click();
  await page.getByRole("option", { name: "Codex", exact: true }).click();
  await dialog.getByRole("combobox", { name: "Model", exact: true }).click();
  await page.getByRole("option", { name: "GPT-5.4", exact: true }).click();
}

const docs = { name: "docs-http", transport: "http", status: "supported" } as const;
const review = { name: "review-stdio", transport: "stdio", status: "supported" } as const;
const refusals = [
  ["secret", "missing_secret", "A required MCP secret is missing on the host."],
  ["gateway", "gateway_disabled", "The MCP gateway is turned off on the host."],
  [
    "project",
    "project_config_untrusted",
    "An authorized project supplies an untrusted MCP configuration.",
  ],
  ["command", "invalid_command", "The MCP command is not executable on the host."],
] as const;

it("offers mixed HTTP and stdio servers, rejects unsupported choices, and submits the compatible set", async () => {
  await using stack = new AsyncDisposableStack();
  const extra = { name: "extra", status: "supported" } as const;
  const builtins = BOT_PROPOSAL_TOOL_NAMES.map((name) => `t3-code/${name}`);
  let builtinsAvailable = false;
  const check = vi.fn(({ selectedServers }: BotCheckMcpCompatibilityInput) => {
    if (builtins.every((name) => selectedServers.includes(name))) {
      return builtinsAvailable
        ? Effect.succeed({
            servers: builtins.map((name) => ({ name, status: "supported" as const })),
          })
        : Effect.fail(new Y3BotsError({ code: "unavailable" }));
    }
    const limited = selectedServers.includes(extra.name);
    return Effect.succeed({
      servers: [
        docs,
        review,
        ...refusals.map(([name, reason]) => ({ name, status: "unsupported" as const, reason })),
        limited
          ? { name: extra.name, status: "unsupported", reason: "server_limit_exceeded" }
          : extra,
      ],
      ...(limited && { selectionError: "server_limit_exceeded", maxServers: 2 }),
    } satisfies BotMcpCompatibilityReport);
  });
  const create = vi.fn((input: BotCreateInput) => Effect.succeed(detail(input.enabledMcpServers)));
  stack.use(answerRpc(methods.checkMcpCompatibility, check));
  stack.use(answerRpc(methods.create, create));
  await mountApp(stack);
  await fillDraft();
  const option = (name: string) => dialog.getByRole("checkbox", { name, exact: true });
  await expect.element(dialog.getByText("HTTP · Supported", { exact: true })).toBeVisible();
  await expect.element(dialog.getByText("stdio · Supported", { exact: true })).toBeVisible();
  const proposeBot = dialog.getByRole("checkbox", { name: /Propose new Bots in chat/ });
  const retry = dialog.getByRole("button", { name: "Retry MCP check" });
  await expect.element(retry).toBeVisible();
  await expect.element(proposeBot).toBeDisabled();
  builtinsAvailable = true;
  check.mockClear();
  await retry.click();
  await expect.element(proposeBot).toBeEnabled();
  expect(check).toHaveBeenCalledWith(expect.objectContaining({ selectedServers: [] }));
  expect(check).toHaveBeenCalledWith(
    expect.objectContaining({ selectedServers: builtins.toSorted() }),
  );
  for (const [name, , reason] of refusals) {
    await expect.element(option(name)).toBeDisabled();
    await expect.element(dialog.getByText(reason, { exact: true })).toBeVisible();
  }
  await option(docs.name).click();
  await option(review.name).click();
  await option(extra.name).click();
  const summary = dialog.getByRole("alert");
  await expect
    .element(summary.getByText("extra: The selected Bot runtime allows fewer MCP servers."))
    .toBeVisible();
  await expect.element(createButton).toBeDisabled();
  expect(create).not.toHaveBeenCalled();
  await option(extra.name).click();
  await createButton.click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ enabledMcpServers: [docs.name, review.name] }),
  );
});

it("keeps vanished and disabled selections removable without locking unrelated settings", async () => {
  await using stack = new AsyncDisposableStack();
  const removed = { name: "vanished", status: "unsupported", reason: "server_not_found" } as const;
  const disabled = { name: "disabled", status: "unsupported", reason: "server_disabled" } as const;
  const current = detail([removed.name, disabled.name], ["review"]);
  stack.use(
    answerRpc(methods.checkMcpCompatibility, ({ selectedServers }: BotCheckMcpCompatibilityInput) =>
      Effect.succeed({
        servers: [
          docs,
          disabled,
          ...[removed].filter(({ name }) => selectedServers.includes(name)),
        ],
      }),
    ),
  );
  const update = vi.fn((input: BotUpdateInput) => Effect.succeed({ ...current.bot, ...input }));
  stack.use(answerRpc(methods.update, update));
  await mountApp(stack, { current, settings: true });
  const option = (name: string) => page.getByRole("checkbox", { name, exact: true });
  const save = page.getByRole("button", { name: "Save settings" });
  const authorize = page.getByRole("button", { name: "Re-authorize skills" });
  await expect.element(option(removed.name)).toBeChecked();
  await expect.element(option(disabled.name)).toBeChecked();
  await expect
    .element(
      page.getByText("This MCP server is no longer configured on the host.", { exact: true }),
    )
    .toBeVisible();
  await expect
    .element(page.getByText("This MCP server is disabled on the host.", { exact: true }))
    .toBeVisible();
  await expect.element(authorize).toBeDisabled();
  await page.getByRole("textbox", { name: "Role", exact: true }).fill("Profile-only edit");
  await save.click();
  await expect.element(save).toBeDisabled();
  expect(update.mock.calls[0]?.[0]).toMatchObject({ role: "Profile-only edit" });
  expect(update.mock.calls[0]?.[0]).not.toHaveProperty("enabledMcpServers");
  await option(docs.name).click();
  await expect.element(option(docs.name)).toBeChecked();
  await expect.element(save).toBeDisabled();
  await option(removed.name).click();
  await expect.element(option(removed.name)).not.toBeInTheDocument();
  await expect.element(save).toBeDisabled();
  await option(disabled.name).click();
  await save.click();
  await expect.element(save).toBeDisabled();
  expect(update).toHaveBeenCalledTimes(2);
  expect(update.mock.calls[1]?.[0]).toMatchObject({ enabledMcpServers: [docs.name] });
});

it("blocks incompatible proposal confirmation, lets Refine remove it, and confirms once the host is compatible", async () => {
  await using stack = new AsyncDisposableStack();
  const proposal: BotCreateProposal = {
    ...draft,
    enabledMcpServers: [docs.name],
    proposalId: BotCreateProposalId.make("mcp-proposal"),
    sourceThreadId: thread.id,
    status: "pending",
    requiresElevatedConfirmation: false,
    createdAt: at,
    expiresAt: "2099-01-01T00:00:00.000Z",
  };
  let compatible = false;
  stack.use(answerRpc(methods.listCreateProposals, () => Effect.succeed([proposal])));
  stack.use(
    answerRpc(methods.checkMcpCompatibility, () =>
      Effect.succeed({
        servers: [
          compatible ? docs : { ...docs, status: "unsupported", reason: "gateway_disabled" },
          review,
        ],
      } satisfies BotMcpCompatibilityReport),
    ),
  );
  const confirm = vi.fn((_input: BotConfirmCreateProposalInput) =>
    Effect.succeed(detail([docs.name])),
  );
  stack.use(answerRpc(methods.confirmCreateProposal, confirm));
  await mountApp(stack, { gatewayEnabled: false });
  const button = page.getByRole("button", { name: "Confirm creation and enable" });
  await expect
    .element(
      page.getByText("docs-http: The MCP gateway is turned off on the host.", { exact: true }),
    )
    .toBeVisible();
  await expect.element(button).toBeDisabled();
  await expect.element(page.getByText(review.name, { exact: true })).not.toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Refine in dialog" }).click();
  const choice = dialog.getByRole("checkbox", { name: docs.name, exact: true });
  await expect.element(createButton).toBeDisabled();
  await expect.element(choice).toBeChecked();
  await choice.click();
  await expect.element(createButton).toBeEnabled();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  compatible = true;
  await act(() => setFakeMcpGatewayEnabled(true));
  await button.click();
  await expect.element(page.getByRole("button", { name: "Open Bot Home Chat" })).toBeVisible();
  expect(confirm).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ proposalId: proposal.proposalId }),
  );
});

it("renders the submit refusal instead of raw server details and rechecks the same draft", async () => {
  await using stack = new AsyncDisposableStack();
  const issue = {
    ...docs,
    status: "unsupported",
    reason: "missing_secret",
  } satisfies BotMcpServerCompatibility;
  const restarted = Promise.withResolvers<BotCheckMcpCompatibilityInput>();
  const refreshed = Promise.withResolvers<void>();
  let rejected = false;
  let failRefresh = true;
  stack.use(
    answerRpc(methods.checkMcpCompatibility, (input: BotCheckMcpCompatibilityInput) => {
      if (rejected && input.selectedServers.includes(docs.name)) {
        restarted.resolve(input);
        return failRefresh
          ? Effect.promise(() => refreshed.promise).pipe(
              Effect.andThen(Effect.fail(new Y3BotsError({ code: "unavailable" }))),
            )
          : Effect.succeed({ servers: [docs] });
      }
      return Effect.succeed({ servers: [docs] });
    }),
  );
  const create = vi.fn((_input: BotCreateInput) => {
    rejected = true;
    return Effect.fail(
      new Y3BotsError({
        code: "unavailable",
        detail: "raw process error containing a secret",
        mcpIssues: [issue],
      }),
    );
  });
  stack.use(answerRpc(methods.create, create));
  await mountApp(stack);
  await fillDraft();
  await dialog.getByRole("checkbox", { name: docs.name, exact: true }).click();
  await createButton.click();
  const refusal = dialog
    .getByRole("alert")
    .filter({ hasText: "The host rejected this MCP selection." });
  await expect
    .element(
      refusal.getByText("docs-http: A required MCP secret is missing on the host.", {
        exact: true,
      }),
    )
    .toBeVisible();
  expect(await restarted.promise).toMatchObject({ ...selection, selectedServers: [docs.name] });
  await expect
    .element(dialog.getByText("Checking MCP compatibility…", { exact: true }))
    .toBeVisible();
  await expect
    .element(dialog.getByText("raw process error containing a secret"))
    .not.toBeInTheDocument();
  await expect.element(createButton).toBeDisabled();
  await act(() => refreshed.resolve());
  await expect.element(dialog.getByText("Could not check MCP compatibility.")).toBeVisible();
  await expect.element(dialog.getByText("HTTP · Supported")).not.toBeInTheDocument();
  await expect.element(refusal).toBeVisible();
  await expect.element(createButton).toBeDisabled();
  failRefresh = false;
  await dialog.getByRole("button", { name: "Retry MCP check" }).click();
  await expect.element(createButton).toBeEnabled();
  await expect.element(refusal).not.toBeInTheDocument();
  expect(create).toHaveBeenCalledTimes(1);
});

it("rechecks MCP drift after skill re-authorization without logging the raw refusal", async () => {
  await using stack = new AsyncDisposableStack();
  const current = detail([docs.name], ["review"]);
  const issue = { ...docs, status: "unsupported", reason: "missing_secret" } as const;
  let compatible = true;
  stack.use(
    answerRpc(methods.checkMcpCompatibility, ({ selectedServers }: BotCheckMcpCompatibilityInput) =>
      Effect.succeed({
        servers: [!compatible && selectedServers.includes(docs.name) ? issue : docs],
      }),
    ),
  );
  const update = vi.fn((_input: BotUpdateInput) => {
    compatible = false;
    return Effect.fail(
      new Y3BotsError({
        code: "unavailable",
        detail: "raw skill authorization error containing a secret",
        mcpIssues: [issue],
      }),
    );
  });
  stack.use(answerRpc(methods.update, update));
  await mountApp(stack, { current, settings: true });
  using warn = vi.spyOn(console, "warn");
  const authorize = page.getByRole("button", { name: "Re-authorize skills" });
  await authorize.click();
  await page
    .getByRole("alertdialog", { name: "Re-authorize the current skill files?" })
    .getByRole("button", { name: "Confirm", exact: true })
    .click();
  await expect.element(page.getByText("The host rejected this MCP selection.")).toBeVisible();
  await expect.element(page.getByText("The MCP selection is not compatible.")).toBeVisible();
  await expect.element(authorize).toBeDisabled();
  expect(update).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ reauthorizeSkills: true }),
  );
  expect(warn).not.toHaveBeenCalledWith(
    `[atom-command] ${methods.update} failed`,
    expect.anything(),
  );
});
