import { createMemoryHistory } from "@tanstack/react-router";
import {
  BotRolePresetId,
  Y3_BOTS_WS_METHODS as methods,
  type BotDuplicateRolePresetInput,
  type BotIndexEvent,
  type BotRolePreset,
  type BotRolePresetIdInput,
  type BotUpsertRolePresetInput,
} from "@t3tools/contracts/y3Bots";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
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
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";
import { closeCreateBot } from "./CreateBotDialog";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Substitute only the socket driver; both dialogs and all query atoms run unchanged.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

const at = "2026-01-01T00:00:00.000Z";
const preset = {
  id: BotRolePresetId.make("reviewer"),
  name: "Release reviewer",
  description: "Review changes before release",
  avatar: { kind: "emoji", value: "🤖" },
  soul: "Check failure modes and report the highest priority risks first.",
  enabledSkills: [],
  enabledMcpServers: [],
  permissionCeiling: "read-only",
  createdAt: at,
  updatedAt: at,
} satisfies BotRolePreset;

async function openNewBot(initialPresets: readonly BotRolePreset[] = []) {
  await using stack = new AsyncDisposableStack();
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  stack.defer(() => page.viewport(viewport.width, viewport.height));
  await page.viewport(1100, 900);
  const thread = threadWithHistory("role-presets", 0);
  stack.use(installFakeEnvironment([thread], { botsEnabled: true }));
  const remoteDelta = Promise.withResolvers<BotIndexEvent>();
  stack.use(
    answerRpc(methods.subscribeIndex, () =>
      Stream.make({ type: "snapshot", revision: 0, bots: [] }).pipe(
        Stream.concat(Stream.fromEffect(Effect.promise(() => remoteDelta.promise))),
        Stream.concat(Stream.never),
      ),
    ),
  );
  stack.use(answerRpc(methods.list, () => Effect.succeed({ revision: 0, bots: [] })));
  const presets = new Map(initialPresets.map((entry) => [entry.id, entry]));
  stack.use(answerRpc(methods.listRolePresets, () => Effect.sync(() => [...presets.values()])));
  stack.use(
    answerRpc(methods.upsertRolePreset, (input: BotUpsertRolePresetInput) =>
      Effect.sync(() => {
        expect(input).not.toHaveProperty("preferredModelSelection");
        const preset = {
          soul: "",
          enabledSkills: [],
          enabledMcpServers: [],
          permissionCeiling: "read-only",
          ...input,
          id: input.id ?? BotRolePresetId.make("reviewer"),
          createdAt: at,
          updatedAt: at,
        } satisfies BotRolePreset;
        presets.set(preset.id, preset);
        return preset;
      }),
    ),
  );
  stack.use(
    answerRpc(methods.duplicateRolePreset, (input: BotDuplicateRolePresetInput) =>
      Effect.sync(() => {
        const original = presets.get(input.id);
        if (!original) throw new Error("Missing preset to duplicate");
        const copy = {
          ...original,
          id: BotRolePresetId.make("reviewer-copy"),
          name: input.name ?? `${original.name} (copy)`,
        };
        presets.set(copy.id, copy);
        return copy;
      }),
    ),
  );
  stack.use(
    answerRpc(methods.deleteRolePreset, (input: BotRolePresetIdInput) =>
      Effect.sync(() => {
        presets.delete(input.id);
      }),
    ),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    language: "en",
    onboardingCompletedAt: at,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  stack.use(
    await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    }),
  );
  stack.defer(closeCreateBot);
  const newBot = page.getByRole("button", { name: "New Bot", exact: true });
  await userEvent.click(newBot);
  const create = page.getByRole("dialog", { name: "New Bot" });
  const manager = page.getByRole("dialog", { name: "Manage role presets" });
  const picker = create.getByRole("combobox", { name: "Start from a role preset" });
  const presetRow = (name: string) => manager.getByRole("button", { name, exact: true });
  const option = (name: string) => page.getByRole("option", { name, exact: true });
  return Object.assign(stack.move(), {
    create,
    manager,
    picker,
    presetRow,
    option,
    presets,
    remoteDelta,
  });
}

it("refreshes an open New Bot picker after saving the first role preset", async () => {
  await using fixture = await openNewBot();
  const { create, manager, picker, presetRow, option } = fixture;
  const createName = create.getByRole("textbox", { name: "Name", exact: true });
  const createRole = create.getByRole("textbox", { name: "Role", exact: true });
  const createSoul = create.getByRole("textbox", { name: "Initial instructions (SOUL.md)" });
  const { name, description: role, soul } = preset;
  await expect.element(picker).toBeDisabled();
  await userEvent.fill(createName, name);
  await userEvent.fill(createRole, role);
  await userEvent.fill(createSoul, soul);
  await userEvent.click(create.getByRole("combobox", { name: "Provider", exact: true }));
  await userEvent.click(option(CODEX_PROVIDER.instanceId));
  await userEvent.click(create.getByRole("combobox", { name: "Model", exact: true }));
  await userEvent.click(option("GPT-5.4"));

  await userEvent.click(create.getByRole("button", { name: "Save as role preset" }));
  await expect.element(manager.getByText("No saved role presets.")).toBeVisible();
  await userEvent.click(manager.getByRole("button", { name: "Clear preferred model" }));
  const save = manager.getByRole("button", { name: "Save preset", exact: true });
  await userEvent.click(save);
  await expect.element(manager.getByText("Role preset saved.")).toBeVisible();
  await expect.element(presetRow(name)).toHaveAttribute("aria-pressed", "true");
  await expect.element(manager.getByText("No saved role presets.")).not.toBeInTheDocument();
  await userEvent.click(manager.getByRole("button", { name: "Cancel", exact: true }));
  await expect.element(picker).toBeEnabled();
  await userEvent.click(picker);
  await expect.element(option(name)).toBeVisible();
});

it("applies a saved role preset to the New Bot form after starting from scratch", async () => {
  await using fixture = await openNewBot([preset]);
  const { create, picker, option } = fixture;
  const createName = create.getByRole("textbox", { name: "Name", exact: true });
  const createRole = create.getByRole("textbox", { name: "Role", exact: true });
  const createSoul = create.getByRole("textbox", { name: "Initial instructions (SOUL.md)" });
  const { name, description: role, soul } = preset;
  await userEvent.fill(createName, "Unsaved draft");
  await userEvent.click(create.getByRole("button", { name: "Start from scratch" }));
  await userEvent.click(picker);
  await userEvent.click(option(name));
  await expect.element(createName).toHaveValue(name);
  await expect.element(createRole).toHaveValue(role);
  await expect.element(createSoul).toHaveValue(soul);
  await userEvent.click(create.getByRole("button", { name: "Cancel", exact: true }));
});

it("updates an open New Bot picker after a role preset is renamed", async () => {
  await using fixture = await openNewBot([preset]);
  const { create, manager, picker, presetRow, option } = fixture;
  const { name } = preset;
  const close = manager.getByRole("button", { name: "Cancel", exact: true });
  const manage = create.getByRole("button", { name: "Manage role presets" });
  const save = manager.getByRole("button", { name: "Save preset", exact: true });
  const renamed = "Senior release reviewer";
  await userEvent.click(manage);
  await userEvent.click(presetRow(name));
  await userEvent.fill(manager.getByRole("textbox", { name: "Name", exact: true }), renamed);
  await userEvent.click(save);
  await expect.element(presetRow(renamed)).toHaveAttribute("aria-pressed", "true");
  await expect.element(presetRow(name)).not.toBeInTheDocument();
  await userEvent.click(close);
  await userEvent.click(picker);
  await expect.element(option(renamed)).toBeVisible();
  await expect.element(option(name)).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(picker).toHaveAttribute("aria-expanded", "false");
});

it("updates an open New Bot picker when a role preset is duplicated and the copy is deleted", async () => {
  await using fixture = await openNewBot([preset]);
  const { create, manager, picker, presetRow, option } = fixture;
  const close = manager.getByRole("button", { name: "Cancel", exact: true });
  const manage = create.getByRole("button", { name: "Manage role presets" });
  const copyName = `${preset.name} (copy)`;
  await userEvent.click(manage);
  await userEvent.click(presetRow(preset.name));
  await userEvent.click(manager.getByRole("button", { name: "Duplicate", exact: true }));
  await expect.element(presetRow(copyName)).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(close);
  await userEvent.click(picker);
  await expect.element(option(copyName)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(picker).toHaveAttribute("aria-expanded", "false");

  await userEvent.click(manage);
  const remove = manager.getByRole("button", { name: "Delete preset", exact: true });
  const confirm = page.getByRole("alertdialog").getByRole("button", { name: "Delete preset" });
  await userEvent.click(presetRow(copyName));
  await userEvent.click(remove);
  await userEvent.click(confirm);
  await expect.element(presetRow(copyName)).not.toBeInTheDocument();
  await userEvent.click(close);
  await userEvent.click(picker);
  await expect.element(option(preset.name)).toBeVisible();
  await expect.element(option(copyName)).not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");
  await expect.element(picker).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(create.getByRole("button", { name: "Cancel", exact: true }));
});

it("refreshes an open New Bot picker when the last preset is deleted and another client adds one", async () => {
  await using fixture = await openNewBot([preset]);
  const { create, manager, picker, presetRow, option, presets, remoteDelta } = fixture;
  await expect.element(picker).toBeEnabled();
  await userEvent.click(create.getByRole("button", { name: "Manage role presets" }));
  await userEvent.click(presetRow(preset.name));
  await userEvent.click(manager.getByRole("button", { name: "Delete preset", exact: true }));
  await userEvent.click(
    page.getByRole("alertdialog").getByRole("button", { name: "Delete preset" }),
  );
  await expect.element(manager.getByText("No saved role presets.")).toBeVisible();
  await userEvent.click(manager.getByRole("button", { name: "Cancel", exact: true }));
  await expect.element(picker).toBeDisabled();
  await expect.element(picker).toHaveTextContent("Select an option");

  // A second client writes to the same host; this browser only receives the index delta.
  const remote = {
    ...preset,
    id: BotRolePresetId.make("remote-reviewer"),
    name: "Remote reviewer",
  } satisfies BotRolePreset;
  presets.set(remote.id, remote);
  remoteDelta.resolve({
    type: "delta",
    fromRevision: 0,
    revision: 1,
    upserted: [],
    removed: [],
  });
  await expect.element(picker).toBeEnabled();
  await userEvent.click(picker);
  await expect.element(option(remote.name)).toBeVisible();
});
