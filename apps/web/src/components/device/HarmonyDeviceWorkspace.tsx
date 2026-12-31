import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import {
  DEFAULT_HARMONY_PREVIEW_FRAME_RATE,
  HARMONY_PREVIEW_FRAME_RATES,
  HarmonyPreviewFrameRate,
  type HarmonyDevice,
  type HarmonyDeviceAction,
  type HarmonyTvKey,
} from "@t3tools/contracts/device";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Camera,
  Check,
  Focus,
  Maximize,
  Monitor,
  RotateCw,
  SlidersHorizontal,
  Sun,
  Undo2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "~/components/ui/menu";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { deviceEnvironment } from "~/state/device";
import { formatEnvironmentQueryError } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { RailButton, RailDivider } from "./DeviceControlsRail";
import { HarmonyLivePreview } from "./HarmonyLivePreview";
import { HarmonyScreen, TV_KEYS } from "./HarmonyScreen";
import { harmonyScreenPoint } from "./harmonyScreenGeometry";

function HarmonyScreenshotPreview(props: {
  readonly environmentId: EnvironmentId;
  readonly deviceId: string;
  readonly revision: number;
  readonly projected: boolean;
  readonly onAspect?: ((aspect: number) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const capture = useStableCallback(
    useAtomCommand(deviceEnvironment.harmonyAction, { reportFailure: false }),
  );
  const refresh = useStableCallback(
    useAtomCommand(deviceEnvironment.list, { reportFailure: false }),
  );
  const [frame, setFrame] = useState<string | null>(null);
  const [error, setError] = useState<{ revision: string; message: string } | null>(null);
  const corners = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    id: number;
    clientX: number;
    clientY: number;
    from: { x: number; y: number };
  } | null>(null);
  const sending = useRef(false);
  const [gestureRevision, setGestureRevision] = useState(0);
  const [gestureError, setGestureError] = useState<string | null>(null);
  const { environmentId, deviceId } = props;
  const revision = `${props.revision}:${gestureRevision}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns screenshot polling for the visible device tab
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retrying = false;
    const poll = async () => {
      const result = await capture(
        { environmentId, input: { deviceId, type: "preview" } },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (result._tag === "Failure") {
        setError({ revision, message: formatEnvironmentQueryError(result.cause, m) });
        if (!retrying) void refresh({ environmentId, input: {} });
        retrying = true;
        timer = setTimeout(() => void poll(), 3_000);
        return;
      }
      if (result.value.type !== "preview") return;
      setFrame(result.value.jpegBase64);
      setError(null);
      retrying = false;
      timer = setTimeout(() => void poll(), 1_000);
    };
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [capture, refresh, deviceId, environmentId, revision, m]);

  if (error?.revision === revision)
    return (
      <p role="alert" className="grid h-full place-content-center p-3 text-xs text-destructive">
        {error.message}
      </p>
    );
  if (!frame)
    return (
      <p role="status" className="grid h-full place-content-center text-xs text-muted-foreground">
        <T>Waiting for the first frame…</T>
      </p>
    );
  return (
    <div className="relative size-full">
      <img
        alt={gt`HarmonyOS device preview`}
        src={`data:image/jpeg;base64,${frame}`}
        className="size-full cursor-crosshair touch-none object-contain"
        draggable={false}
        onError={() => setError({ revision, message: gt`Screenshot capture failed. Try again.` })}
        onLoad={
          props.onAspect &&
          ((event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0)
              props.onAspect?.(naturalWidth / naturalHeight);
          })
        }
        onPointerDown={(event) => {
          if (
            (props.projected && event.altKey) ||
            event.button !== 0 ||
            gesture.current ||
            sending.current
          )
            return;
          const { naturalWidth, naturalHeight } = event.currentTarget;
          const from = harmonyScreenPoint(
            event,
            naturalWidth,
            naturalHeight,
            false,
            corners.current,
          );
          if (!from) return;
          gesture.current = {
            id: event.pointerId,
            clientX: event.clientX,
            clientY: event.clientY,
            from,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          const active = gesture.current;
          if (active?.id !== event.pointerId) return;
          gesture.current = null;
          const { naturalWidth, naturalHeight } = event.currentTarget;
          const to =
            Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) >= 6
              ? harmonyScreenPoint(event, naturalWidth, naturalHeight, true, corners.current)
              : null;
          sending.current = true;
          setGestureError(null);
          void capture({
            environmentId,
            input: { type: "screen-gesture", deviceId, from: active.from, ...(to ? { to } : {}) },
          })
            .then((result) => {
              if (result._tag === "Failure")
                setGestureError(formatEnvironmentQueryError(result.cause, m));
              else setGestureRevision((current) => current + 1);
            })
            .finally(() => {
              sending.current = false;
            });
        }}
        onLostPointerCapture={(event) => {
          if (gesture.current?.id === event.pointerId) gesture.current = null;
        }}
      />
      {props.projected ? (
        <div ref={corners} aria-hidden className="pointer-events-none absolute inset-0">
          <span className="absolute top-0 left-0 size-0" />
          <span className="absolute top-0 right-0 size-0" />
          <span className="absolute right-0 bottom-0 size-0" />
          <span className="absolute bottom-0 left-0 size-0" />
        </div>
      ) : null}
      {gestureError ? (
        <p
          role="alert"
          className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/90 p-2 text-xs text-destructive"
        >
          {gestureError}
        </p>
      ) : null}
    </div>
  );
}

function HarmonyPreviewSession(props: {
  readonly device: HarmonyDevice;
  readonly environmentId: EnvironmentId;
  readonly revision: number;
  readonly fps: HarmonyPreviewFrameRate;
  readonly projected?: boolean;
  readonly onAspect?: ((aspect: number) => void) | undefined;
}) {
  const [fallback, setFallback] = useState(false);
  if (
    props.device.livePreview &&
    !fallback &&
    "VideoDecoder" in globalThis &&
    "EncodedVideoChunk" in globalThis
  ) {
    return (
      <HarmonyLivePreview
        environmentId={props.environmentId}
        deviceId={props.device.id}
        fps={props.fps}
        projected={props.projected ?? false}
        onUnavailable={() => setFallback(true)}
      />
    );
  }
  return (
    <>
      <HarmonyScreenshotPreview
        environmentId={props.environmentId}
        deviceId={props.device.id}
        revision={props.revision}
        projected={props.projected ?? false}
        onAspect={props.onAspect}
      />
      <span
        className="pointer-events-none absolute top-2 left-2 rounded bg-black/75 px-2 py-1 text-xs text-white"
        role="status"
      >
        <T>Screenshot preview</T>
      </span>
    </>
  );
}

const DEFAULT_ANGLE = { x: 7, y: -22 };

function useHarmonyPreviewFps() {
  return useLocalStorage(
    "t3code:harmony-preview-fps",
    DEFAULT_HARMONY_PREVIEW_FRAME_RATE,
    HarmonyPreviewFrameRate,
  );
}

export function HarmonyMiniPreview(props: {
  readonly device: HarmonyDevice | undefined;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const allowed = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const action = useAtomCommand(deviceEnvironment.harmonyAction, { reportFailure: false });
  const [fps] = useHarmonyPreviewFps();
  const [revision, setRevision] = useState(0);
  const device = props.device;
  if (!allowed || device?.status !== "ready")
    return (
      <p
        role="status"
        className="grid size-full place-content-center px-3 text-xs text-muted-foreground"
      >{gt`Device unavailable`}</p>
    );
  return (
    <div
      className="absolute inset-0 bg-black focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      tabIndex={0}
      role="group"
      aria-label={gt`HarmonyOS live preview. Use the arrow keys, Enter, and Backspace to control the TV.`}
      onKeyDown={(event) => {
        const key = TV_KEYS[event.key];
        if (device.deviceType !== "tv" || !key || event.metaKey || event.ctrlKey || event.altKey)
          return;
        event.preventDefault();
        if (event.repeat) return;
        void action({
          environmentId: props.environmentId,
          input: { deviceId: device.id, type: "key", key },
        }).then((outcome) => {
          if (outcome._tag === "Success") setRevision((current) => current + 1);
        });
      }}
    >
      <HarmonyPreviewSession
        key={fps}
        device={device}
        environmentId={props.environmentId}
        revision={revision}
        fps={fps}
      />
    </div>
  );
}

export function HarmonyDeviceWorkspace(props: {
  readonly device: HarmonyDevice;
  readonly environmentId: EnvironmentId;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const action = useAtomCommand(deviceEnvironment.harmonyAction, { reportFailure: false });
  const refresh = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const [fps, setFps] = useHarmonyPreviewFps();
  const [threeD, setThreeD] = useState(false);
  const [angle, setAngle] = useState(DEFAULT_ANGLE);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [bundle, setBundle] = useState("");
  const [ability, setAbility] = useState("");
  const [logs, setLogs] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const deviceId = props.device.id;
  const [displayAspect, setDisplayAspect] = useState<{ id: string; value: number }>();
  const isTv = props.device.deviceType === "tv";
  const kind = isTv
    ? !props.device.physical ||
      /\bmate\s*tv\s*pro\b/i.test(props.device.name) ||
      deviceId.split("/")[2] === "EDIS-790A"
      ? "mate-tv"
      : "tv"
    : props.device.deviceType === "tablet"
      ? "tablet"
      : "other";
  const visible = props.visible && allowed && props.device.status === "ready";
  const disabled = !visible || pending;

  const run = async (input: HarmonyDeviceAction) => {
    if (disabled) return;
    setMessage(null);
    if (input.type === "logs") setLogs(null);
    setPending(true);
    const result = await action({ environmentId: props.environmentId, input });
    setPending(false);
    if (result._tag === "Failure") {
      setMessage({ text: formatEnvironmentQueryError(result.cause, m), error: true });
      void refresh({ environmentId: props.environmentId, input: {} });
      return;
    }
    switch (result.value.type) {
      case "install":
        setMessage({ text: gt`HAP installed.`, error: false });
        break;
      case "launch":
        setMessage({ text: gt`App launched.`, error: false });
        setRevision(revision + 1);
        break;
      case "wake":
        setAttempt(attempt + 1);
        break;
      case "key":
        setRevision(revision + 1);
        break;
      case "logs":
        setLogs(result.value.text);
        break;
      case "screenshot": {
        const link = document.createElement("a");
        link.href = `data:image/png;base64,${result.value.pngBase64}`;
        link.download = `${props.device.name.replace(/[^a-z0-9-]/gi, "-")}.png`;
        link.click();
        break;
      }
    }
  };

  const remoteKey = (key: HarmonyTvKey) => {
    if (props.device.deviceType === "tv") void run({ type: "key", deviceId, key });
  };
  const reconnect = async () => {
    if (!allowed || pending) return;
    if (props.device.reconnectable && props.device.status === "offline") {
      setPending(true);
      setMessage(null);
      const result = await action({
        environmentId: props.environmentId,
        input: { type: "reconnect", deviceId },
      });
      setPending(false);
      if (result._tag === "Failure")
        setMessage({ text: formatEnvironmentQueryError(result.cause, m), error: true });
    }
    void refresh({ environmentId: props.environmentId, input: {} });
    setAttempt((current) => current + 1);
  };
  const keys = [
    ["up", gt`Up`, ArrowUp],
    ["down", gt`Down`, ArrowDown],
    ["left", gt`Left`, ArrowLeft],
    ["right", gt`Right`, ArrowRight],
    ["confirm", gt`Confirm`, Check],
    ["back", gt({ context: "TV remote key" })`Back`, Undo2],
    ["focus", gt`Move keyboard focus`, Focus],
  ] as const;

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-muted/25">
      <div className="flex min-h-0 flex-1 flex-col @[380px]:flex-row">
        {visible ? (
          <HarmonyScreen
            threeD={threeD}
            kind={kind}
            aspect={
              isTv
                ? 16 / 9
                : displayAspect?.id === deviceId
                  ? displayAspect.value
                  : kind === "tablet"
                    ? 3 / 2
                    : 16 / 9
            }
            angle={angle}
            onRotate={setAngle}
            onRemoteKey={remoteKey}
          >
            <HarmonyPreviewSession
              key={`${fps}:${attempt}`}
              device={props.device}
              environmentId={props.environmentId}
              revision={revision}
              fps={fps}
              projected={threeD}
              onAspect={
                isTv
                  ? undefined
                  : (value) =>
                      setDisplayAspect((current) =>
                        current?.id === deviceId && current.value === value
                          ? current
                          : { id: deviceId, value },
                      )
              }
            />
          </HarmonyScreen>
        ) : (
          <div className="grid min-h-0 flex-1 place-content-center justify-items-center gap-2 p-4 text-center text-sm text-muted-foreground">
            <p role="status">
              {allowed
                ? gt`Reconnect this TV in DevEco Studio, then refresh devices.`
                : gt`Device unavailable`}
            </p>
            {allowed ? (
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={() => void reconnect()}
              >
                {props.device.reconnectable ? gt`Reconnect` : <T>Refresh devices</T>}
              </Button>
            ) : null}
          </div>
        )}
        <aside
          aria-label={gt`TV remote`}
          className="flex shrink-0 items-center justify-center gap-1 p-2 @[380px]:min-h-0 @[380px]:flex-col"
        >
          <div className="scrollbar-gutter-both flex max-h-full max-w-full flex-wrap items-center justify-center gap-0.5 rounded-xl border border-border/50 bg-background/80 p-1 shadow-sm @[380px]:flex-nowrap @[380px]:flex-col @[380px]:justify-start @[380px]:overflow-y-auto @[380px]:rounded-full @[380px]:p-2 @[380px]:[scrollbar-width:none]">
            {props.device.deviceType === "tv"
              ? keys.map(([key, label, Icon]) => (
                  <RailButton
                    key={key}
                    tooltipSide="left"
                    label={label}
                    disabled={disabled}
                    onClick={() => remoteKey(key)}
                  >
                    <Icon />
                  </RailButton>
                ))
              : null}
            {props.device.deviceType === "tv" ? (
              <RailButton
                tooltipSide="left"
                label={gt`Wake screen`}
                disabled={disabled}
                onClick={() => void run({ deviceId, type: "wake" })}
              >
                <Sun />
              </RailButton>
            ) : null}
            <RailButton
              tooltipSide="left"
              label={gt`Take screenshot`}
              disabled={disabled}
              onClick={() => void run({ deviceId, type: "screenshot" })}
            >
              <Camera />
            </RailButton>
            <RailButton
              tooltipSide="left"
              label={gt`App controls`}
              pressed={toolsOpen}
              disabled={!visible}
              onClick={() => setToolsOpen(!toolsOpen)}
            >
              <SlidersHorizontal />
            </RailButton>
            <RailButton
              tooltipSide="left"
              label={gt`Reconnect`}
              disabled={!allowed || pending}
              onClick={() => void reconnect()}
            >
              <RotateCw />
            </RailButton>
            {props.device.livePreview ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="xs"
                      variant="ghost"
                      aria-label={gt`Frame rate`}
                      disabled={!visible}
                    />
                  }
                >
                  {fps} fps
                </MenuTrigger>
                <MenuPopup side="left" align="end">
                  <MenuGroup>
                    <MenuGroupLabel>
                      <T>Frame rate</T>
                    </MenuGroupLabel>
                    <MenuRadioGroup
                      value={String(fps)}
                      onValueChange={(value) => {
                        const rate = HARMONY_PREVIEW_FRAME_RATES.find(
                          (entry) => String(entry) === value,
                        );
                        if (rate !== undefined) setFps(rate);
                      }}
                    >
                      {HARMONY_PREVIEW_FRAME_RATES.map((rate) => (
                        <MenuRadioItem key={rate} value={String(rate)}>
                          <MenuRadioItemIndicator />
                          {rate} fps
                        </MenuRadioItem>
                      ))}
                    </MenuRadioGroup>
                  </MenuGroup>
                </MenuPopup>
              </Menu>
            ) : null}
            <div className="hidden @[380px]:block">
              <RailDivider />
            </div>
            <RailButton
              tooltipSide="left"
              label={gt`3D view`}
              pressed={threeD}
              disabled={!visible}
              onClick={() => setThreeD(true)}
            >
              <Box />
            </RailButton>
            <RailButton
              tooltipSide="left"
              label={gt`Flat view`}
              pressed={!threeD}
              disabled={!visible}
              onClick={() => setThreeD(false)}
            >
              <Monitor />
            </RailButton>
            {threeD ? (
              <RailButton
                tooltipSide="left"
                label={gt`Restore 3D view`}
                description={gt`Hold Option and drag to rotate the TV.`}
                onClick={() => setAngle(DEFAULT_ANGLE)}
              >
                <Maximize />
              </RailButton>
            ) : null}
          </div>
        </aside>
      </div>
      {message ? (
        <p
          role={message.error ? "alert" : "status"}
          className={cn(
            "px-3 py-2 text-xs",
            message.error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {message.text}
        </p>
      ) : null}
      {toolsOpen && visible ? (
        <section
          className="absolute inset-y-0 right-0 z-10 flex w-full max-w-72 flex-col gap-3 overflow-auto border-l bg-background p-3 shadow-lg"
          aria-label={gt`App controls`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">
              <T>App controls</T>
            </h3>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Close`}
              onClick={() => setToolsOpen(false)}
            >
              <X />
            </Button>
          </div>
          <label className="flex flex-col gap-1 text-xs">
            <T>Install a local HAP</T>
            <Input
              type="file"
              nativeInput
              accept=".hap"
              disabled={disabled}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                const hapPath = file ? window.desktopBridge?.getPathForFile?.(file) : undefined;
                event.currentTarget.value = "";
                if (hapPath) void run({ deviceId, type: "install", hapPath });
                else if (file)
                  setMessage({ text: gt`Could not read the selected HAP path.`, error: true });
              }}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <T>Bundle name</T>
            <Input
              value={bundle}
              placeholder="com.example.app"
              disabled={disabled}
              onChange={(event) => setBundle(event.currentTarget.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <T>Ability name</T>
            <Input
              value={ability}
              placeholder="EntryAbility"
              disabled={disabled}
              onChange={(event) => setAbility(event.currentTarget.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !bundle.trim() || !ability.trim()}
              onClick={() =>
                void run({
                  deviceId,
                  type: "launch",
                  bundle: bundle.trim(),
                  ability: ability.trim(),
                })
              }
            >
              <T>Launch app</T>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !bundle.trim()}
              onClick={() => void run({ deviceId, type: "logs", bundle: bundle.trim() })}
            >
              <T>Read app logs</T>
            </Button>
          </div>
          {pending ? (
            <p role="status" className="text-xs">
              <T>Working…</T>
            </p>
          ) : null}
          {logs !== null ? (
            <pre
              tabIndex={0}
              aria-label={gt`App logs`}
              className="max-h-60 overflow-auto rounded-md border p-2 text-xs"
            >
              {logs || gt`No recent logs for this app.`}
            </pre>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
