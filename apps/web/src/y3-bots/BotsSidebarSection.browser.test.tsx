import { RegistryContext } from "@effect/atom-react";
import { BotChatId, type BotSummary } from "@t3tools/contracts/y3Bots";
import { BotId } from "@t3tools/contracts/botIds";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { environmentCatalog } from "../connection/catalog";
import { BotsSidebarSection } from "./BotsSidebarSection";
import { DEFAULT_BOT_AVATAR } from "./botAvatar.logic";
import { environmentSummaries } from "../state/presentation";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { environmentServerConfigsAtom } from "../state/server";
import { y3Bots } from "./state";

function hostConfig(environmentId: EnvironmentId): ServerConfig {
  return {
    environment: {
      environmentId,
      label: "Test host",
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "0.0.0",
      capabilities: { repositoryIdentity: false },
    },
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["browser-session-cookie"],
      sessionCookieName: "t3_session",
    },
    cwd: "/workspace",
    keybindingsConfigPath: "/workspace/keybindings.json",
    keybindings: [],
    issues: [],
    providers: [],
    availableEditors: [],
    observability: {
      logsDirectoryPath: "/logs",
      localTracingEnabled: false,
      otlpTracesEnabled: false,
      otlpMetricsEnabled: false,
      otlpLogsEnabled: false,
    },
    settings: DEFAULT_SERVER_SETTINGS,
    botsEnabled: true,
  };
}

it("opens the same Bot row actions by right-click, ContextMenu and Shift+F10", async () => {
  const environmentId = EnvironmentId.make("test-host");
  const bot = {
    id: BotId.make("fixture-bot"),
    name: "Fixture Bot",
    role: "Review",
    avatar: DEFAULT_BOT_AVATAR,
    defaultModelSelection: { providerInstanceId: ProviderInstanceId.make("test"), model: "test" },
    permissionCeiling: "read-only",
    enabledSkills: [],
    enabledMcpServers: [],
    status: "active",
    hostEnvironmentId: environmentId,
    workspaceMode: "isolated",
    homeChatId: BotChatId.make("fixture-home-chat"),
    accessScope: "workspace",
    accessScopeEpoch: 0,
    effectiveAccessScope: "workspace",
    authVersion: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    latestMessagePreview: null,
    latestActivityAt: null,
    unreadCount: 0,
    needsYouCount: 0,
    activeRunCount: 0,
    runState: "auth_pending",
    capabilityReason: "provider_unauthenticated",
  } satisfies BotSummary;
  using cleanup = new DisposableStack();
  const fixtureValues = [
    Atom.initialValue(
      environmentCatalog.catalogAtom,
      AsyncResult.success({ isReady: true, entries: new Map() }),
      { skipInitialRun: true },
    ),
    Atom.initialValue(
      environmentServerConfigsAtom,
      new Map([[environmentId, hostConfig(environmentId)]]),
    ),
    Atom.initialValue(primaryEnvironmentIdAtom, environmentId),
    Atom.initialValue(environmentSummaries.identitiesAtom, [{ environmentId, label: "Test host" }]),
    Atom.initialValue(environmentSummaries.connectedEnvironmentIdsAtom, [environmentId]),
    Atom.initialValue(
      y3Bots.index(environmentId),
      AsyncResult.success({ type: "snapshot", revision: 1, bots: [bot] }),
    ),
    ...[
      y3Bots.create,
      y3Bots.pause,
      y3Bots.resume,
      y3Bots.archive,
      y3Bots.restore,
      y3Bots.delete,
    ].map((command) => Atom.initialValue(command.permissionAtom(environmentId), true)),
  ];
  const registry = cleanup.adopt(AtomRegistry.make({ initialValues: fixtureValues }), (registry) =>
    registry.dispose(),
  );
  for (const [atom] of fixtureValues) registry.mount<unknown>(atom);

  await using screen = await render(
    <RegistryContext value={registry}>
      <SidebarProvider>
        <div className="w-64">
          <BotsSidebarSection excludedEnvironmentIds={new Set()} />
        </div>
      </SidebarProvider>
    </RegistryContext>,
    { locale: "en" },
  );
  using pause = vi.spyOn(y3Bots.pause, "run").mockReturnValue(Effect.succeed(bot));
  using archive = vi.spyOn(y3Bots.archive, "run").mockReturnValue(Effect.succeed(bot));
  const rowLink = screen.getByRole("link", { name: /Fixture Bot/ });
  await expect.element(rowLink.getByText("Sign-in required")).toBeVisible();
  await expect.element(rowLink.getByText("Ready", { exact: true })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Bot actions" }).query()).toBeNull();
  const menu = page.getByRole("menu");

  async function clickAction(name: string, trigger: "mouse" | "ContextMenu" | "Shift+F10") {
    if (trigger === "mouse") {
      await rowLink.click({ button: "right" });
    } else {
      (rowLink.element() as HTMLElement).focus();
      await userEvent.keyboard(
        trigger === "ContextMenu" ? "{ContextMenu}" : "{Shift>}{F10}{/Shift}",
      );
    }
    await expect.element(menu).toBeVisible();
    expect(getComputedStyle(menu.element()).getPropertyValue("-webkit-app-region")).toBe("no-drag");
    await userEvent.click(menu.getByRole("menuitem", { name }));
    await expect.element(menu).not.toBeInTheDocument();
  }

  const input = { environmentId, input: { botId: bot.id } };
  await clickAction("Pause Bot", "mouse");
  expect(pause).toHaveBeenCalledWith(registry, input);
  await clickAction("Archive Bot", "ContextMenu");
  expect(archive).toHaveBeenCalledWith(registry, input);
  await clickAction("Delete Bot", "Shift+F10");
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  await expect.element(dialog).not.toBeInTheDocument();
  await clickAction("Bot settings", "mouse");
  expect(screen.router?.state.location.href).toBe("/bots/test-host/fixture-bot?tab=settings");
});
