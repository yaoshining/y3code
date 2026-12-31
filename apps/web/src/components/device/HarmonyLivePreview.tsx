import {
  HARMONY_DEVICE_VIDEO_PATH,
  type HarmonyDeviceAction,
  type HarmonyPreviewFrameRate,
} from "@t3tools/contracts/device";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AvccDemuxer, avcCodecString, scanAccessUnit } from "@t3tools/client-runtime/device/stream";
import { withDeviceHubQuery } from "@t3tools/client-runtime/state/deviceHubAccess";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, randomUUID } from "~/lib/utils";
import { deviceEnvironment, renewDeviceHubAccess } from "~/state/device";
import { useAtomCommand } from "~/state/use-atom-command";
import { harmonyScreenPoint } from "./harmonyScreenGeometry";

type PointerInput = Extract<HarmonyDeviceAction, { type: "pointer" }>;

export function HarmonyLivePreview(props: {
  readonly environmentId: EnvironmentId;
  readonly deviceId: string;
  readonly onUnavailable: () => void;
  readonly fps: HarmonyPreviewFrameRate;
  readonly projected?: boolean;
}) {
  const gt = useGT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const corners = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false);
  const [viewId] = useState(randomUUID);
  const input = useAtomCommand(deviceEnvironment.harmonyAction, { reportFailure: false });
  const pointer = useRef<{ id: number; point: { x: number; y: number } } | null>(null);
  const sendQueue = useRef({ sending: false, events: [] as PointerInput[] });
  const sendPointer = (phase: PointerInput["phase"], point: { x: number; y: number }) => {
    const queue = sendQueue.current;
    const next: PointerInput = {
      type: "pointer",
      viewId,
      deviceId: props.deviceId,
      phase,
      ...point,
    };
    if (phase === "move" && queue.events.at(-1)?.phase === "move") queue.events.pop();
    queue.events.push(next);
    if (queue.sending) return;
    queue.sending = true;
    const send = async () => {
      for (let event = queue.events.shift(); event; event = queue.events.shift()) {
        const result = await input({ environmentId: props.environmentId, input: event });
        if (result._tag === "Failure" && event.phase !== "move") {
          queue.events.length = 0;
          unavailable();
          return;
        }
      }
    };
    void send().finally(() => {
      queue.sending = false;
    });
  };
  const { environmentId, deviceId, fps } = props;
  const unavailable = useStableCallback(props.onUnavailable);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- binds one decoder and authenticated stream to the visible canvas
  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext("2d");
    if (!surface || !context) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let painted = false;
    const fail = () => {
      if (signal.aborted) return;
      controller.abort();
      unavailable();
    };
    // After HDC recovery the SDK can need a cold retry; a 60 fps IDR took ~24 s before HTTP setup overhead.
    const firstFrame = setTimeout(fail, 40_000);
    const decoder = new VideoDecoder({
      output(frame) {
        if (!signal.aborted) {
          if (surface.width !== frame.displayWidth || surface.height !== frame.displayHeight) {
            surface.width = frame.displayWidth;
            surface.height = frame.displayHeight;
          }
          context.drawImage(frame, 0, 0);
          if (!painted) {
            painted = true;
            clearTimeout(firstFrame);
            setPlaying(true);
          }
        }
        frame.close();
      },
      error: fail,
    });
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const start = async () => {
      const access = await renewDeviceHubAccess(environmentId);
      if (signal.aborted) return;
      if (!access) return fail();
      const url = withDeviceHubQuery(
        `${access.httpBase}${HARMONY_DEVICE_VIDEO_PATH}?${new URLSearchParams({ device: deviceId, fps: String(fps), view: viewId })}`,
        access,
      );
      const response = await fetch(url, {
        credentials: access.credentials ? "include" : "same-origin",
        cache: "no-store",
        signal,
      });
      if (!response.ok || !response.body) return fail();
      const demux = new AvccDemuxer(2 * 1024 * 1024 + 1);
      reader = response.body.getReader();
      let parameterSets = new Uint8Array(0);
      let codec: string | undefined;
      let timestamp = 0;
      let needsKey = true;
      while (!signal.aborted) {
        const { value, done } = await reader.read();
        if (done) return fail();
        if (signal.aborted) return;
        for (const { payload, type } of demux.push(value)) {
          if (type !== "annex-b") continue;
          const { isKey, hasPicture, sps } = scanAccessUnit(payload);
          if (sps) codec = avcCodecString(sps);
          if (!hasPicture) {
            if (sps) parameterSets = Uint8Array.from(payload);
            continue;
          }
          if (decoder.decodeQueueSize > 8) {
            decoder.reset();
            needsKey = true;
          }
          if (needsKey) {
            if (!isKey || !codec) continue;
            decoder.configure({ codec, optimizeForLatency: true });
            needsKey = false;
          }
          const prefix = isKey && !sps ? parameterSets : undefined;
          const data = new Uint8Array((prefix?.length ?? 0) + payload.length);
          if (prefix) data.set(prefix);
          data.set(payload, prefix?.length ?? 0);
          decoder.decode(new EncodedVideoChunk({ type: isKey ? "key" : "delta", timestamp, data }));
          timestamp += Math.round(1_000_000 / fps);
        }
      }
    };
    void start()
      .catch(fail)
      .finally(() => reader?.releaseLock());
    return () => {
      controller.abort();
      clearTimeout(firstFrame);
      if (decoder.state !== "closed") decoder.close();
    };
  }, [deviceId, environmentId, fps, unavailable, viewId]);

  return (
    <>
      <span
        className={
          playing
            ? "sr-only"
            : "absolute inset-0 grid place-content-center text-xs text-muted-foreground"
        }
        role="status"
      >
        {playing ? gt`Live preview` : gt`Connecting to live video…`}
      </span>
      <canvas
        ref={canvas}
        className={cn(
          "size-full bg-black object-contain",
          playing && "cursor-crosshair touch-none",
        )}
        onPointerDown={(event) => {
          if (
            !playing ||
            (props.projected && event.altKey) ||
            event.button !== 0 ||
            pointer.current
          )
            return;
          const point = harmonyScreenPoint(
            event,
            event.currentTarget.width,
            event.currentTarget.height,
            false,
            corners.current,
          );
          if (!point || sendQueue.current.events.length >= 4) return;
          pointer.current = { id: event.pointerId, point };
          event.currentTarget.setPointerCapture(event.pointerId);
          sendPointer("down", point);
        }}
        onPointerMove={(event) => {
          const active = pointer.current;
          if (!active || active.id !== event.pointerId) return;
          const point = harmonyScreenPoint(
            event,
            event.currentTarget.width,
            event.currentTarget.height,
            true,
            corners.current,
          );
          if (!point) return;
          pointer.current = { ...active, point };
          sendPointer("move", point);
        }}
        onPointerUp={(event) => {
          const active = pointer.current;
          if (!active || active.id !== event.pointerId) return;
          pointer.current = null;
          sendPointer(
            "up",
            harmonyScreenPoint(
              event,
              event.currentTarget.width,
              event.currentTarget.height,
              true,
              corners.current,
            ) ?? active.point,
          );
        }}
        onLostPointerCapture={(event) => {
          const active = pointer.current;
          if (!active || active.id !== event.pointerId) return;
          pointer.current = null;
          sendPointer("up", active.point);
        }}
      >
        <T>HarmonyOS live preview</T>
      </canvas>
      {props.projected ? (
        <div ref={corners} aria-hidden className="pointer-events-none absolute inset-0">
          <span className="absolute top-0 left-0 size-0" />
          <span className="absolute top-0 right-0 size-0" />
          <span className="absolute right-0 bottom-0 size-0" />
          <span className="absolute bottom-0 left-0 size-0" />
        </div>
      ) : null}
    </>
  );
}
