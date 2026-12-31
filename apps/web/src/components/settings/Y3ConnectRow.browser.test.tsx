import { AuthSessionId, EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  formatY3ConnectEnrollmentLink,
  Y3_CONNECT_DEVICE_SUBJECT_PREFIX,
  type Y3ConnectChange,
  type Y3ConnectChangeResult,
  type Y3ConnectState,
} from "@t3tools/contracts/y3Connect";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import {
  pairingScopePreset,
  type AccessClientSession as ServerClientSessionRecord,
} from "@t3tools/client-runtime/environment-access";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { act, fakeTimers, render, stubGlobal } from "../../../test/render";
import { Y3ConnectRow } from "./Y3ConnectRow";

const { mint } = vi.hoisted(() => ({ mint: vi.fn() }));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => mint) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
}));

it("only offers a device QR after the desktop verifies the gateway", async () => {
  const environmentId = EnvironmentId.make("local");
  const address = "https://connect.example.com";
  const publicBaseUrl = `${address}/e/office`;
  let state: Y3ConnectState = {
    serverOrigin: null,
    environmentId: null,
    enabled: false,
    online: false,
    problem: null,
  };
  mint.mockClear().mockResolvedValue({
    _tag: "Success",
    value: {
      id: "single-use",
      credential: "device-credential",
      expiresAt: DateTime.makeUnsafe(Date.now() + 60_000),
    },
  });
  const change = vi.fn(async (input: Y3ConnectChange): Promise<Y3ConnectChangeResult> => {
    if (input.action === "bind" && input.bindingCode === "ipc-error") {
      throw new Error("IPC unavailable");
    }
    if (input.action === "bind" && input.bindingCode === "wrong") {
      return { ok: false, problem: "binding" };
    }
    if (input.action === "bind") {
      state = {
        serverOrigin: address,
        publicBaseUrl,
        routeId: "office",
        environmentId,
        enabled: true,
        online: false,
        problem: "tunnel",
      };
      return { ok: false, problem: "tunnel" };
    } else if (input.action === "disable") {
      state = { ...state, enabled: false, online: false };
    }
    return { ok: true, state };
  });
  const getState = vi.fn(async () => state);
  using _bridge = stubGlobal("desktopBridge", {
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    getY3ConnectState: getState,
    setY3Connect: change,
  });
  const session = (id: string, subject: string, connected: boolean): ServerClientSessionRecord => ({
    sessionId: AuthSessionId.make(id),
    subject,
    connected,
    method: "dpop-access-token",
    scopes: [],
    client: { deviceType: "mobile" },
    issuedAt: "",
    expiresAt: "",
    lastConnectedAt: null,
    current: false,
  });
  const sessions = [
    session("gateway", Y3_CONNECT_DEVICE_SUBJECT_PREFIX + "phone", false),
    session("lan", Y3_CONNECT_DEVICE_SUBJECT_PREFIX + "phone", true),
    session("other", Y3_CONNECT_DEVICE_SUBJECT_PREFIX + "tablet", false),
    session("t3-connect", "cloud-connect", true),
  ];
  await using screen = await render(
    <AppAtomRegistryProvider>
      <Y3ConnectRow
        environmentId={environmentId}
        canPair
        scopes={AuthStandardClientScopes}
        sessions={sessions}
        lanAddress="http://192.168.1.2:3773"
        managed={undefined}
      />
    </AppAtomRegistryProvider>,
  );
  const toggle = screen.getByRole("switch", { name: "Enable Y3 Connect" });
  const showQr = screen.getByRole("button", { name: "Show pairing QR code" });
  await expect.element(toggle).not.toBeChecked();
  expect(showQr.query()).toBeNull();
  await toggle.click();
  const dialog = page.getByRole("dialog", { name: "Set up Y3 Connect" });
  await dialog.getByRole("button", { name: "Enter a code manually" }).click();
  const origin = dialog.getByLabelText("Server address");
  const bindingCode = dialog.getByLabelText("Host binding code");
  await expect.element(origin).toHaveValue("");
  await origin.fill(address);
  const bind = dialog.getByRole("button", { name: "Bind and enable" });
  await bindingCode.fill("ipc-error");
  await bind.click();
  await expect.element(dialog.getByText("Could not read or update Y3 Connect.")).toBeVisible();
  await expect.element(bind).toBeEnabled();

  await bindingCode.fill("wrong");
  await bind.click();
  await expect
    .element(
      dialog.getByText(
        "The gateway could not bind this host. Check the binding code and try again.",
      ),
    )
    .toBeVisible();
  expect(showQr.query()).toBeNull();

  using timers = fakeTimers();
  await bindingCode.fill("a".repeat(32));
  await bind.click();
  await expect.element(toggle).toBeChecked();
  await expect
    .element(screen.getByText(`Gateway address: ${address}`, { exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByText(`Public URL: ${publicBaseUrl}`, { exact: true }))
    .toBeVisible();
  using copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await screen.getByRole("button", { name: "Copy address" }).click();
  expect(copy).toHaveBeenCalledWith(publicBaseUrl);
  const offlineMessage = screen.getByText("The tunnel is offline. Y3 Code will try to reconnect.");
  await expect.element(offlineMessage).toBeVisible();
  expect(showQr.query()).toBeNull();

  getState.mockRejectedValueOnce(new Error("IPC unavailable"));
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  await expect.element(toggle).toBeDisabled();
  state = { ...state, online: true, problem: null };
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  await expect.element(showQr).toBeVisible();
  expect(offlineMessage.query()).toBeNull();
  timers[Symbol.dispose]();
  await showQr.click();
  const createQr = screen.getByRole("button", { name: "Create pairing QR code" });
  await expect.element(createQr).toBeDisabled();
  expect(mint).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Read only", exact: true }).click();
  await createQr.click();
  await expect
    .element(screen.getByRole("img", { name: "Y3 Connect pairing QR code" }))
    .toBeVisible();
  expect(mint).toHaveBeenCalledWith({
    environmentId,
    input: {
      scopes: pairingScopePreset("read-only", AuthStandardClientScopes),
      purpose: "y3-connect",
    },
  });
  await expect.element(screen.getByText("Paired: 2 · Online: 1")).toBeVisible();
  expect(screen.container.querySelectorAll("[data-online=true]")).toHaveLength(1);
  await screen.getByRole("button", { name: "Pair a LAN route" }).click();
  await screen.getByRole("button", { name: "Standard", exact: true }).click();
  await createQr.click();
  await expect.element(screen.getByRole("img", { name: "LAN pairing QR code" })).toBeVisible();
  await toggle.click();
  await expect.element(toggle).not.toBeChecked();
  expect(showQr.query()).toBeNull();
  expect(change).toHaveBeenLastCalledWith({ action: "disable" });
  await expect
    .element(screen.getByText(`Public URL: ${publicBaseUrl}`, { exact: true }))
    .toBeVisible();
});

it("reviews an exact host assignment before contacting the gateway and recovers a lost reply", async () => {
  const environmentId = EnvironmentId.make("isolated-local-host");
  const serverOrigin = "https://connect.example.test";
  const publicBaseUrl = `${serverOrigin}/e/office`;
  const bindingCode = "d".repeat(32);
  const assignment = { environmentId, publicBaseUrl };
  let state: Y3ConnectState = {
    serverOrigin: null,
    environmentId: null,
    enabled: false,
    online: false,
    problem: null,
  };
  mint.mockClear();
  const change = vi.fn(async (input: Y3ConnectChange): Promise<Y3ConnectChangeResult> => {
    if (input.action === "bind") {
      state = { ...state, pendingEnrollment: { ...assignment, serverOrigin } };
      return { ok: false, problem: "binding" };
    }
    state = { ...assignment, serverOrigin, enabled: true, online: true, problem: null };
    return { ok: true, state };
  });
  using _bridge = stubGlobal("desktopBridge", {
    getLocalEnvironmentEnabled: () => false,
    getLocalEnvironmentBootstraps: () => [],
    getY3ConnectState: async () => state,
    setY3Connect: change,
  });
  await using screen = await render(
    <AppAtomRegistryProvider>
      <Y3ConnectRow
        environmentId={environmentId}
        canPair
        scopes={AuthStandardClientScopes}
        sessions={null}
        lanAddress={null}
        managed={undefined}
      />
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("switch", { name: "Enable Y3 Connect" }).click();
  const dialog = page.getByRole("dialog", { name: "Set up Y3 Connect" });
  const field = dialog.getByLabelText("Host enrollment link");
  const review = dialog.getByRole("button", { name: "Review enrollment" });
  await field.fill(
    formatY3ConnectEnrollmentLink({
      ...assignment,
      environmentId: EnvironmentId.make("wrong-host"),
      bindingCode,
    }),
  );
  await review.click();
  await expect
    .element(dialog.getByText("This enrollment link names a different environment."))
    .toBeVisible();
  expect(change).not.toHaveBeenCalled();
  await field.fill(formatY3ConnectEnrollmentLink({ ...assignment, bindingCode }));
  await review.click();
  await expect.element(dialog.getByText("Confirm the assignment")).toBeVisible();
  await expect.element(dialog.getByText(serverOrigin, { exact: true })).toBeVisible();
  await expect.element(dialog.getByText(publicBaseUrl, { exact: true })).toBeVisible();
  expect(change).not.toHaveBeenCalled();
  await dialog.getByRole("button", { name: "Bind and enable" }).click();
  expect(change).toHaveBeenCalledExactlyOnceWith({
    action: "bind",
    serverOrigin,
    bindingCode,
    assignment,
  });
  await expect.element(dialog.getByRole("button", { name: "Recover enrollment" })).toBeVisible();
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await screen.getByRole("button", { name: "Resume host enrollment" }).click();
  await dialog.getByRole("button", { name: "Recover enrollment" }).click();
  await expect.element(screen.getByRole("switch", { name: "Enable Y3 Connect" })).toBeChecked();
  expect(change).toHaveBeenLastCalledWith({ action: "recover" });
  expect(mint).not.toHaveBeenCalled();
});
