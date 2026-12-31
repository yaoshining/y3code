import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DeviceServiceState, HarmonyDevice } from "@t3tools/contracts/device";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import type { RightPanelSurface } from "~/rightPanelStore";
import { act, render } from "../../../test/render";
import { DevicePanel } from "./DevicePanel";
import { HarmonyScreen } from "./HarmonyScreen";

type CommandResult =
  | { _tag: "Success"; value: { hostId: string; deviceId: string } }
  | { _tag: "Failure"; cause: unknown };
const mocks = vi.hoisted(() => ({
  open: vi.fn<(request: unknown) => Promise<CommandResult>>(),
  close: vi.fn<(request: unknown) => Promise<CommandResult>>(),
  list: vi.fn<(request: unknown) => Promise<CommandResult>>(),
  shutdown: vi.fn<(request: unknown) => Promise<CommandResult>>(),
  harmonyAction: vi.fn<(request: unknown) => Promise<unknown>>(),
  openDevice: vi.fn(),
  closeSurface: vi.fn(),
  closeStoppedDevice: vi.fn(),
}));
const phone = {
  hostId: "local",
  id: "phone",
  name: "Phone",
  platform: "ios",
  version: "iOS 19",
  booted: false,
  physical: false,
} as const;
const deviceState: DeviceServiceState = {
  hosts: [
    {
      id: "local",
      kind: "local",
      label: "This Mac",
      platforms: [{ platform: "ios", available: true }],
      hubInstalled: true,
      agentDeviceInstalled: true,
    },
  ],
  hostStatus: "ready",
  hostStatuses: { local: { status: "ready" } },
  devices: [phone],
  sessions: [
    {
      threadId: ThreadId.make("thread-1"),
      hostId: "local",
      deviceId: "phone",
      platform: "ios",
      openedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  onboardingCompleted: true,
  agentAccessEnabled: true,
  hubBasePath: "/api/device-hub",
  revision: 1,
};
let currentState = deviceState;
// One probe per environment, however many views mount it; each probe sends one list.
vi.mock("~/state/device", async () => {
  const Effect = await import("effect/Effect");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    deviceEnvironment: {
      list: "list",
      open: "open",
      close: "close",
      shutdown: "shutdown",
      harmonyAction: "harmonyAction",
    },
    deviceHostProbeAtom: Atom.family((environmentId: string) =>
      Atom.make(() => Effect.promise(() => mocks.list({ environmentId, input: {} }))),
    ),
    NO_DEVICE_PROBE_ATOM: Atom.make(AsyncResult.initial<void, never>()),
    useDeviceState: () => ({ state: currentState, loaded: true }),
    useLocalHarmonyDiscovery: () => currentState.harmonyos,
  };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: string) =>
    command === "open"
      ? mocks.open
      : command === "close"
        ? mocks.close
        : command === "list"
          ? mocks.list
          : command === "shutdown"
            ? mocks.shutdown
            : command === "harmonyAction"
              ? mocks.harmonyAction
              : () => Promise.resolve({ _tag: "Success", value: {} }),
}));
vi.mock("~/state/query", () => ({ formatEnvironmentQueryError: () => "Device failed" }));
vi.mock("~/state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("./HarmonyLivePreview", () => ({
  HarmonyLivePreview: ({ fps }: { fps: number }) => <canvas data-harmony-fps={fps} />,
}));
vi.mock("~/rightPanelStore", () => ({
  useRightPanelStore: {
    getState: () => ({
      byThreadKey: {},
      openDevice: mocks.openDevice,
      closeSurface: mocks.closeSurface,
      closeStoppedDevice: mocks.closeStoppedDevice,
    }),
    subscribe: () => () => undefined,
  },
  rightPanelHostRef: (ref: unknown) => ref,
  startPanelOpen: () => (open: () => void) => open(),
  selectThreadRightPanelState: () => ({
    isOpen: true,
    activeSurfaceId: "device",
    surfaces: [picker],
  }),
}));
vi.mock("~/components/preview/agentOpenedPreviews", () => ({
  trackUserDeviceOpen: () => () => undefined,
}));
vi.mock("~/components/device/DeviceHostUpdates", () => ({ DeviceHostUpdates: () => null }));
vi.mock("~/components/device/DeviceWorkspace", () => ({
  DeviceWorkspace: ({ onPowerOff }: { onPowerOff: () => void }) => (
    <button onClick={onPowerOff}>Power off</button>
  ),
}));
vi.mock("~/components/preview/PreviewPanelShell", () => ({
  PreviewPanelShell: ({ children }: { children: ReactNode }) => (
    <div className="flex h-full min-h-0 flex-col">{children}</div>
  ),
}));

const threadA = {
  environmentId: EnvironmentId.make("environment-a"),
  threadId: ThreadId.make("thread-1"),
};
// The panel stays mounted across both kinds of switch.
const switches = [
  ["another thread", { environmentId: threadA.environmentId, threadId: ThreadId.make("thread-2") }],
  [
    "the same thread id in another environment",
    { ...threadA, environmentId: EnvironmentId.make("environment-b") },
  ],
] as const;
const threadB = switches[0][1];
const picker: Extract<RightPanelSurface, { kind: "device" }> = { id: "device", kind: "device" };
const phoneTarget = { hostId: "local", deviceId: "phone", platform: "ios", name: "Phone" };
const tv = {
  id: "physical/tv/HD",
  name: "MateTV Pro",
  platform: "harmonyos",
  version: "HarmonyOS 6.1",
  deviceType: "tv",
  physical: true,
  livePreview: true,
  status: "ready",
} satisfies HarmonyDevice;
const tvTarget = {
  hostId: "local",
  deviceId: tv.id,
  platform: "harmonyos",
  name: tv.name,
} as const;
const opened = { _tag: "Success", value: { hostId: "local", deviceId: "phone" } } as const;
const failed = { _tag: "Failure", cause: new Error("boom") } as const;

const deferred = () => {
  let settle!: (result: CommandResult) => void;
  const promise = new Promise<CommandResult>((resolve) => (settle = resolve));
  return { promise, settle };
};

let container: HTMLDivElement;
// Fixed key and a changing threadRef, as RightPanelSurfaceContent mounts it.
const devicePanel = (threadRef: ScopedThreadRef, surface = picker) => (
  <DevicePanel
    key="device-panel"
    mode="embedded"
    threadRef={threadRef}
    surface={surface}
    visible
    onDismissSetup={() => undefined}
  />
);
const startButton = () => container.querySelector<HTMLButtonElement>('[aria-label="Start Phone"]');
const click = (button: HTMLButtonElement | null) =>
  act(async () => {
    button!.click();
  });
const errors = () => container.querySelectorAll('[role="alert"]');

function setup() {
  vi.resetAllMocks();
  mocks.list.mockResolvedValue({ _tag: "Success", value: { hostId: "local", deviceId: "" } });
  currentState = deviceState;
  container = document.createElement("div");
  container.style.width = "480px";
  container.style.height = "800px";
}

describe("HarmonyOS devices", () => {
  it("allows setup to continue before the first LAN TV is connected", async () => {
    setup();
    currentState = {
      ...deviceState,
      hosts: [],
      hostStatus: "failed",
      hostStatuses: {},
      devices: [],
      sessions: [],
      onboardingCompleted: false,
      harmonyos: { devices: [], canConnectLan: true },
    };
    await using screen = await render(devicePanel(threadA), { container });
    const next = screen.getByRole("button", { name: "Continue" });
    await expect.element(next).toBeEnabled();
  });
  it("rotates from the shell without stealing gestures on the display", async () => {
    setup();
    using _capture = vi
      .spyOn(HTMLElement.prototype, "setPointerCapture")
      .mockImplementation(() => {});
    const rotate = vi.fn();
    const input = vi.fn();
    const view = (kind: "tablet" | "mate-tv", y: number) => (
      <div className="flex h-full">
        <HarmonyScreen
          kind={kind}
          aspect={kind === "tablet" ? 3 / 2 : 16 / 9}
          threeD
          angle={{ x: 0, y }}
          onRotate={rotate}
          onRemoteKey={vi.fn()}
        >
          <div className="size-full" onPointerDown={input} />
        </HarmonyScreen>
      </div>
    );
    await using screen = await render(view("tablet", 0), { container });
    const model = screen.getByRole("group").element();
    const rect = model.getBoundingClientRect();
    expect(rect.width / rect.height).toBeCloseTo(1.5);
    const bezel = document.elementFromPoint(rect.left - 2, rect.top + rect.height / 2);
    const display = document.elementFromPoint(
      rect.left + rect.width / 2,
      rect.top + rect.height / 2,
    );
    expect(bezel?.closest("[data-device-shell]")).toBe(model);
    expect(display?.closest("[data-harmony-display]")).not.toBeNull();
    const pointer = { bubbles: true, isPrimary: true, pointerId: 1, button: 0 };
    display!.dispatchEvent(new PointerEvent("pointerdown", pointer));
    expect(input).toHaveBeenCalledOnce();
    expect(rotate).not.toHaveBeenCalled();
    bezel!.dispatchEvent(
      new PointerEvent("pointerdown", { ...pointer, clientX: 100, clientY: 100 }),
    );
    model.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: 280, clientY: 70 }));
    expect(rotate).toHaveBeenCalledWith({ x: 10, y: 60 });
    model.dispatchEvent(new PointerEvent("lostpointercapture", pointer));
    display!.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, altKey: true }));
    expect(input).toHaveBeenCalledOnce();
    model.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: 60 }));
    expect(rotate).toHaveBeenLastCalledWith({ x: 0, y: 20 });
    model.dispatchEvent(new PointerEvent("lostpointercapture", pointer));
    await screen.rerender(view("mate-tv", 180));
    const tv = screen.getByRole("group").element();
    const tvRect = tv.getBoundingClientRect();
    expect(tvRect.width / tvRect.height).toBeCloseTo(16 / 9);
    const back = document.elementFromPoint(
      tvRect.left + tvRect.width / 2,
      tvRect.top + tvRect.height / 2,
    );
    expect(back?.matches('[data-harmony-part="back"]')).toBe(true);
    back!.dispatchEvent(new PointerEvent("pointerdown", pointer));
    tv.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: 60 }));
    expect(rotate).toHaveBeenLastCalledWith({ x: 0, y: 200 });
  });
  it("opens a DevEco device tab after a stopped emulator connects", async () => {
    setup();
    const emulator = {
      id: "local-emu",
      name: "DevEco Tablet",
      platform: "harmonyos",
      version: "HarmonyOS",
      physical: false,
      deviceType: "tablet",
      status: "stopped",
    } as const;
    currentState = { ...deviceState, harmonyos: { devices: [emulator] } };
    mocks.harmonyAction.mockResolvedValueOnce({
      _tag: "Success",
      value: { type: "start-emulator" },
    });
    await using screen = await render(devicePanel(threadA), { container });
    await screen.getByRole("button", { name: "Start", exact: true }).click();
    expect(mocks.harmonyAction).toHaveBeenCalledExactlyOnceWith({
      environmentId: threadA.environmentId,
      input: { type: "start-emulator", deviceId: emulator.id },
    });
    expect(mocks.openDevice).toHaveBeenCalledWith(threadA, {
      hostId: "local",
      deviceId: emulator.id,
      platform: "harmonyos",
      name: emulator.name,
    });
  });
  it("connects to a manually entered TV even with no known HarmonyOS devices", async () => {
    setup();
    currentState = { ...deviceState, harmonyos: { devices: [] } };
    mocks.harmonyAction.mockResolvedValueOnce({ _tag: "Success", value: { type: "connect-lan" } });
    await using screen = await render(devicePanel(threadA), { container });
    await screen.getByRole("button", { name: "Connect TV" }).click();
    await screen.getByRole("textbox", { name: "TV IP address and port" }).fill("192.168.3.85:5555");
    await screen.getByRole("button", { name: "Connect", exact: true }).click();
    expect(mocks.harmonyAction).toHaveBeenCalledExactlyOnceWith({
      environmentId: threadA.environmentId,
      input: { type: "connect-lan", address: "192.168.3.85:5555" },
    });
  });
  it("offers per-TV reconnect and requires confirmation before restarting local HDC", async () => {
    setup();
    currentState = {
      ...deviceState,
      harmonyos: { devices: [{ ...tv, status: "offline", reconnectable: true }] },
    };
    mocks.harmonyAction.mockResolvedValueOnce({ _tag: "Failure", cause: new Error("offline") });
    mocks.harmonyAction.mockResolvedValueOnce({
      _tag: "Success",
      value: { type: "restart-hdc", reconnected: true },
    });
    await using _screen = await render(devicePanel(threadA), { container });
    const button = (root: ParentNode, text: string) =>
      Array.from(root.querySelectorAll("button")).find(
        (entry) => entry.textContent?.trim() === text,
      ) ?? null;
    await click(button(container, "Reconnect"));
    expect(mocks.harmonyAction).toHaveBeenCalledExactlyOnceWith({
      environmentId: threadA.environmentId,
      input: { type: "reconnect", deviceId: tv.id },
    });
    await click(button(container, "Restart local HDC"));
    expect(mocks.harmonyAction).toHaveBeenCalledTimes(1);
    const confirmation = document.querySelector('[role="alertdialog"]')!;
    expect(confirmation.textContent).toContain("active DevEco Studio debugging sessions");
    await click(button(confirmation, "Restart"));
    expect(mocks.harmonyAction).toHaveBeenLastCalledWith({
      environmentId: threadA.environmentId,
      input: { type: "restart-hdc", deviceId: tv.id },
    });
  });
  it("sends TV screenshot input in both flat and rotated 3D views", async () => {
    setup();
    using _capture = vi
      .spyOn(HTMLElement.prototype, "setPointerCapture")
      .mockImplementation(() => {});
    currentState = { ...deviceState, harmonyos: { devices: [{ ...tv, livePreview: false }] } };
    const frame = document.createElement("canvas");
    frame.width = 160;
    frame.height = 90;
    const jpegBase64 = frame.toDataURL("image/jpeg").split(",")[1];
    mocks.harmonyAction.mockImplementation(async (request) => {
      const { input } = request as { input: { type: string } };
      return input.type === "preview"
        ? { _tag: "Success", value: { type: "preview", jpegBase64 } }
        : { _tag: "Success", value: { type: "screen-gesture" } };
    });
    const surface = { id: "device:local:tv", kind: "device", target: tvTarget } as const;
    await using screen = await render(devicePanel(threadA, surface), { container });
    const image = screen.getByRole("img", { name: "HarmonyOS device preview" });
    await expect.element(image).toBeVisible();
    await (image.element() as HTMLImageElement).decode();
    const tap = async (x: number, y: number) => {
      const target = document.elementFromPoint(x, y);
      expect(target).toBe(image.element());
      const pointer = {
        bubbles: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        clientX: x,
        clientY: y,
      };
      await act(async () => {
        target!.dispatchEvent(new PointerEvent("pointerdown", pointer));
        target!.dispatchEvent(new PointerEvent("pointerup", pointer));
      });
    };
    const tapCenter = () => {
      const box = image.element().getBoundingClientRect();
      return tap(box.left + box.width / 2, box.top + box.height / 2);
    };
    await tapCenter();
    await click(container.querySelector('button[aria-label="3D view"]'));
    await tapCenter();
    await click(container.querySelector('button[aria-label="Flat view"]'));
    await tapCenter();
    const gestures = mocks.harmonyAction.mock.calls
      .map(
        ([request]) =>
          (
            request as {
              input: { type: string; deviceId: string; from?: { x: number; y: number } };
            }
          ).input,
      )
      .filter(({ type }) => type === "screen-gesture");
    expect(gestures).toHaveLength(3);
    for (const { deviceId, from } of gestures) {
      expect(deviceId).toBe(tv.id);
      expect(from?.x).toBeCloseTo(0.5, 1);
      expect(from?.y).toBeCloseTo(0.5, 1);
    }
  });

  it("opens a local TV in a device tab and preserves its stream between flat and 3D views", async () => {
    setup();
    currentState = { ...deviceState, harmonyos: { devices: [tv] } };
    container.style.width = "min(480px, 100vw)";
    const storageKey = "t3code:harmony-preview-fps";
    localStorage.removeItem(storageKey);
    try {
      await using screen = await render(devicePanel(threadA), { container });
      const open = Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === "Open",
      );
      await click(open ?? null);
      expect(mocks.openDevice).toHaveBeenCalledWith(threadA, tvTarget);
      expect(mocks.open).not.toHaveBeenCalled();
      const surface = { id: "device:local:tv", kind: "device", target: tvTarget } as const;
      await screen.rerender(devicePanel(threadA, surface));
      const canvas = container.querySelector("canvas[data-harmony-fps='60']");
      expect(canvas).not.toBeNull();
      await click(container.querySelector('button[aria-label="3D view"]'));
      expect(
        container.querySelector('button[aria-label="3D view"]')?.getAttribute("aria-pressed"),
      ).toBe("true");
      expect(container.querySelector("canvas")).toBe(canvas);
      const rect = canvas!.getBoundingClientRect();
      expect(rect.width).toBeGreaterThan(100);
      expect(rect.right).toBeLessThanOrEqual(container.getBoundingClientRect().right);
      await click(container.querySelector('button[aria-label="Flat view"]'));
      expect(
        container.querySelector('button[aria-label="Flat view"]')?.getAttribute("aria-pressed"),
      ).toBe("true");
      expect(container.querySelector("canvas")).toBe(canvas);
      await click(container.querySelector('button[aria-label="Frame rate"]'));
      const rate = Array.from(
        document.querySelectorAll<HTMLElement>('[role="menuitemradio"]'),
      ).find((item) => item.textContent === "30 fps");
      expect(rate).toBeDefined();
      await act(async () => rate!.click());
      expect(container.querySelector("canvas[data-harmony-fps='30']")).not.toBeNull();
      await screen.rerender(devicePanel(threadA));
      expect(container.querySelector("canvas")).toBeNull();
      await screen.rerender(devicePanel(threadA, surface));
      expect(container.querySelector("canvas[data-harmony-fps='30']")).not.toBeNull();

      const emulator = {
        ...tv,
        id: "tv-emulator",
        name: "DevEco TV",
        physical: false,
        livePreview: false,
      };
      currentState = { ...deviceState, harmonyos: { devices: [emulator] } };
      mocks.harmonyAction.mockResolvedValue({ _tag: "Failure", cause: new Error("No test frame") });
      await screen.rerender(
        devicePanel(threadA, {
          ...surface,
          target: { ...tvTarget, deviceId: emulator.id, name: emulator.name },
        }),
      );
      const toggle = container.querySelector<HTMLButtonElement>('button[aria-label="3D view"]');
      if (toggle?.getAttribute("aria-pressed") !== "true") await click(toggle);
      expect(
        container.querySelector(
          '[data-harmony-screen="3d"][data-device-shell="mate-tv"] [data-harmony-part="camera"]',
        ),
      ).not.toBeNull();
    } finally {
      localStorage.removeItem(storageKey);
    }
  });
});

describe("DevicePanel thread switches", () => {
  it("keeps the latest pick pending across switches away and back", async () => {
    setup();
    const first = deferred();
    const second = deferred();
    const latest = deferred();
    mocks.open
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(latest.promise);
    await using screen = await render(devicePanel(threadA), { container });
    await click(startButton());
    await screen.rerender(devicePanel(threadB));
    await click(startButton());
    await screen.rerender(devicePanel(threadA));
    await click(startButton());

    await act(async () => first.settle(failed));

    expect(startButton()).toBeNull();
    expect(errors()).toHaveLength(0);
    expect(mocks.openDevice).not.toHaveBeenCalled();

    await act(async () => second.settle(opened));

    expect(startButton()).toBeNull();
    expect(mocks.openDevice.mock.calls).toEqual([[threadB, phoneTarget]]);

    await act(async () => latest.settle(opened));

    expect(startButton()?.disabled).toBe(false);
    expect(errors()).toHaveLength(0);
    expect(mocks.openDevice.mock.calls).toEqual([
      [threadB, phoneTarget],
      [threadA, phoneTarget],
    ]);
  });
});

describe("DevicePanel stopping devices", () => {
  const tablet = { ...phone, id: "tablet", name: "Tablet", booted: true } as const;
  const usbPhone = {
    ...phone,
    id: "usb",
    name: "USB Phone",
    booted: true,
    physical: true,
  } as const;
  const shutdownOf = (device: { readonly id: string }) => [
    {
      environmentId: threadA.environmentId,
      input: { hostId: "local", deviceId: device.id, platform: "ios" },
    },
  ];

  it("stops one running device, and stop all stops every running simulator", async () => {
    setup();
    const runningPhone = { ...phone, booted: true };
    currentState = { ...deviceState, devices: [runningPhone, tablet, usbPhone] };
    mocks.shutdown.mockResolvedValue(opened);
    await using screen = await render(devicePanel(threadA), { container });

    await expect
      .element(screen.getByRole("button", { name: "Stop USB Phone" }))
      .not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Stop Tablet" }).click();
    await vi.waitFor(() => expect(mocks.shutdown.mock.calls).toEqual([shutdownOf(tablet)]));

    mocks.shutdown.mockClear();
    await screen.getByRole("button", { name: "Stop all devices" }).click();
    await vi.waitFor(() =>
      expect(mocks.shutdown.mock.calls).toEqual([shutdownOf(runningPhone), shutdownOf(tablet)]),
    );
  });
});
