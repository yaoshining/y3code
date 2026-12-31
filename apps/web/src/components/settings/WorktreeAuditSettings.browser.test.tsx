import { RegistryProvider } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { InspectWorktreeResult, WorktreeAuditRow } from "@t3tools/contracts/worktreeAudit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import "~/index.css";
import type { EnvironmentPresentation } from "../../state/environments";
import type { SettingsScopeSearch } from "./settingsScope";

const state = vi.hoisted(() => ({
  environments: [] as EnvironmentPresentation[],
  search: {} as SettingsScopeSearch,
  selectScope: vi.fn(),
  run: vi.fn(),
  unarchiveThread: vi.fn(),
  listRows: null as ((id: string) => WorktreeAuditRow[]) | null,
  inspectResult: null as
    | ((environmentId: string, worktreeId: string) => InspectWorktreeResult)
    | null,
}));

vi.mock(import("../../hooks/useThreadActions"), async (original) => ({
  ...(await original()),
  useThreadActions: (() => ({ unarchiveThread: state.unarchiveThread })) as never,
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online",
    environments: state.environments,
    presentationById: new Map(),
  }),
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentsWithScope: (environments) =>
    new Set(environments.map(({ environmentId }) => environmentId)),
}));
vi.mock(import("./SettingsScopeContext"), async (original) => ({
  ...(await original()),
  useSettingsScope: (() => ({ search: state.search, selectScope: state.selectScope })) as never,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.run) as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const { auditFixture, auditFixtureTime } = await import("./worktreeAudit.testFixtures");
  const list = Atom.family((id: string) =>
    Atom.make(() =>
      AsyncResult.success({
        scannedAt: auditFixtureTime,
        complete: true,
        rows: state.listRows
          ? state.listRows(id)
          : [
              auditFixture(1, { path: `/${id}/fix-1` }),
              auditFixture(2, {
                state: "blocked",
                blockers: ["open_terminal"],
                confirmationToken: null,
              }),
            ],
      }),
    ),
  );
  const detail = Atom.family((key: string) => {
    const [environmentId, worktreeId] = JSON.parse(key) as [string, string];
    return Atom.make(() =>
      AsyncResult.success(
        state.inspectResult
          ? state.inspectResult(environmentId, worktreeId)
          : {
              row: auditFixture(1, { path: `/${environmentId}/fix-1` }),
              threads: [],
              omittedThreads: 0,
            },
      ),
    );
  });
  const allowed = Atom.make(true);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      serverListWorktreeAudit: (({ environmentId }: { environmentId: string }) =>
        list(environmentId)) as never,
      serverInspectWorktree: (({
        environmentId,
        input,
      }: {
        environmentId: string;
        input: { worktreeId: string };
      }) => detail(JSON.stringify([environmentId, input.worktreeId]))) as never,
      serverRemoveWorktrees: {
        ...actual.serverEnvironment.serverRemoveWorktrees,
        permissionAtom: () => allowed,
      },
    },
  };
});

import { WorktreeAuditSettings } from "./WorktreeAuditSettings";
import { auditFixture } from "./worktreeAudit.testFixtures";

const local = EnvironmentId.make("local");
const remote = EnvironmentId.make("remote");

function setup() {
  state.environments = [local, remote].map(
    (environmentId) =>
      ({
        environmentId,
        label: environmentId,
        displayUrl: null,
        connection: { phase: "connected" },
        serverConfig: { environment: { capabilities: { worktreeAudit: true } } },
      }) as unknown as EnvironmentPresentation,
  );
  state.search = { machine: local };
  state.run.mockReset().mockResolvedValue({
    _tag: "Success",
    value: {
      results: [
        {
          worktreeId: auditFixture(1).worktreeId,
          outcome: "blocked",
          blockers: ["open_terminal"],
          estimatedReclaimedBytes: null,
        },
      ],
    },
  });
  state.selectScope.mockReset();
  state.unarchiveThread.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.listRows = null;
  state.inspectResult = null;
}

const panel = () => (
  <RegistryProvider>
    <WorktreeAuditSettings focusWorktree={undefined} />
  </RegistryProvider>
);

it("invalidates an open removal when the environment changes, even if the replacement scan has the same worktree ID and token", async () => {
  setup();
  await using screen = await render(panel());
  const selectAll = screen.getByRole("checkbox", {
    name: "Select all eligible worktrees in these results",
  });
  await selectAll.click();
  await screen.getByRole("button", { name: "Remove selected (1)" }).click();
  const confirmation = page.getByRole("alertdialog");
  await expect.element(confirmation.getByText("/local/fix-1")).toBeVisible();
  const cancel = confirmation.getByRole("button", { name: "Cancel" });
  await expect.element(cancel).toHaveFocus();
  expect(state.run).not.toHaveBeenCalled();

  state.search = { machine: remote };
  await screen.rerender(panel());
  await expect.element(confirmation.getByText("/local/fix-1")).toBeVisible();
  await expect
    .element(confirmation.getByRole("button", { name: "Remove worktrees" }))
    .toBeDisabled();
  await cancel.click();
  expect(state.run).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "fix-1", exact: true }).click();
  const removeOne = screen.getByRole("button", { name: "Remove this worktree" });
  await expect.element(removeOne).toBeEnabled();
  await removeOne.click();
  await expect.element(confirmation.getByText("/remote/fix-1")).toBeVisible();
  await confirmation.getByRole("button", { name: "Remove worktrees" }).click();
  await expect.element(screen.getByText("Kept by safety checks", { exact: false })).toBeVisible();
  const row = auditFixture(1);
  expect(state.run).toHaveBeenCalledExactlyOnceWith({
    environmentId: remote,
    input: { targets: [{ worktreeId: row.worktreeId, confirmationToken: row.confirmationToken }] },
  });
});

it("lets users open associated threads directly and unarchive archived threads before opening", async () => {
  setup();
  const activeThreadId = ThreadId.make("thread-active");
  const archivedThreadId = ThreadId.make("thread-archived");
  const deletedThreadId = ThreadId.make("thread-deleted");
  const liveRow = auditFixture(3, {
    path: "/local/fix-3",
    state: "in_use",
    blockers: ["linked_threads"],
    confirmationToken: null,
    threadCount: 1,
    threads: [{ threadId: activeThreadId, title: "Investigate worktree bug", state: "idle" }],
  });
  const multiRow = auditFixture(4, {
    path: "/local/fix-4",
    state: "in_use",
    blockers: ["linked_threads"],
    confirmationToken: null,
    threadCount: 2,
    threads: [
      { threadId: activeThreadId, title: "Investigate worktree bug", state: "active" },
      { threadId: archivedThreadId, title: "Archived review thread", state: "archived" },
    ],
  });
  state.listRows = () => [liveRow, multiRow];
  state.inspectResult = (_environmentId, worktreeId) =>
    worktreeId === multiRow.worktreeId
      ? {
          row: multiRow,
          threads: [
            { threadId: activeThreadId, title: "Investigate worktree bug", state: "active" },
            { threadId: archivedThreadId, title: "Archived review thread", state: "archived" },
            { threadId: deletedThreadId, title: "Already deleted thread", state: "deleted" },
          ],
          omittedThreads: 0,
        }
      : {
          row: liveRow,
          threads: [{ threadId: activeThreadId, title: "Investigate worktree bug", state: "idle" }],
          omittedThreads: 0,
        };

  await using screen = await render(panel(), { router: "/settings/worktree-audit" });

  // Single non-archived associated thread has direct Open thread links in both the table and inspector.
  const openLinks = screen.getByRole("link", { name: "Open thread" });
  await expect.element(openLinks.first()).toHaveAttribute("href", `/local/${activeThreadId}`);

  // Multi-thread row has a View threads button that opens all threads in the inspector.
  await screen.getByRole("button", { name: "View threads" }).click();
  await expect.element(screen.getByText("Archived review thread")).toBeVisible();
  await expect.element(screen.getByText("Already deleted thread")).toBeVisible();

  // Archived thread uses Unarchive & open so ThreadRouteView does not redirect home.
  await screen.getByRole("button", { name: "Unarchive & open" }).click();
  expect(state.unarchiveThread).toHaveBeenCalledExactlyOnceWith(
    scopeThreadRef(local, archivedThreadId),
    { navigate: true },
  );

  // Clicking Open thread navigates straight to the thread route.
  await openLinks.first().click();
  expect(screen.router?.state.location.pathname).toBe(`/local/${activeThreadId}`);
});

it("allows removing a worktree from the inspector when inspection succeeds after an incomplete list scan", async () => {
  setup();
  const timedOutRow = auditFixture(5, {
    path: "/local/fix-5",
    state: "blocked",
    blockers: ["inspection_incomplete"],
    confirmationToken: null,
  });
  const inspectedToken = `99.${timedOutRow.worktreeId}`;
  const eligibleRow = auditFixture(5, {
    path: "/local/fix-5",
    state: "eligible",
    blockers: [],
    confirmationToken: inspectedToken,
  });
  state.listRows = () => [timedOutRow];
  state.inspectResult = () => ({
    row: eligibleRow,
    threads: [],
    omittedThreads: 0,
  });
  state.run.mockResolvedValue({
    _tag: "Success",
    value: {
      results: [
        {
          worktreeId: timedOutRow.worktreeId,
          outcome: "removed",
          blockers: [],
          estimatedReclaimedBytes: eligibleRow.sizeBytes,
        },
      ],
    },
  });

  await using screen = await render(panel());
  const removeOne = screen.getByRole("button", { name: "Remove this worktree" });
  await expect.element(removeOne).toBeEnabled();
  await removeOne.click();
  const confirmation = page.getByRole("alertdialog");
  await expect.element(confirmation.getByText("/local/fix-5")).toBeVisible();
  await confirmation.getByRole("button", { name: "Remove worktrees" }).click();
  expect(state.run).toHaveBeenCalledExactlyOnceWith({
    environmentId: local,
    input: {
      targets: [{ worktreeId: timedOutRow.worktreeId, confirmationToken: inspectedToken }],
    },
  });
});
