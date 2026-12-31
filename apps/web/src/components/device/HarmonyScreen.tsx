import type { HarmonyTvKey } from "@t3tools/contracts/device";
import { useGT } from "gt-react";
import { useRef, type CSSProperties, type ReactNode } from "react";
import "./harmonyScreen.css";

export const TV_KEYS: Readonly<Record<string, HarmonyTvKey | undefined>> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Enter: "confirm",
  Backspace: "back",
};

export function HarmonyScreen(props: {
  readonly threeD: boolean;
  readonly kind: "tv" | "mate-tv" | "tablet" | "other";
  readonly aspect: number;
  readonly angle: { readonly x: number; readonly y: number };
  readonly onRotate: (angle: { x: number; y: number }) => void;
  readonly onRemoteKey: (key: HarmonyTvKey) => void;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const drag = useRef<{ id: number; x: number; y: number; startX: number; startY: number } | null>(
    null,
  );
  const rotate = (x: number, y: number) =>
    props.onRotate({ x: Math.max(-65, Math.min(65, x)), y: y % 360 });
  const style = {
    "--harmony-aspect": props.aspect,
    transform: props.threeD
      ? `rotateX(${props.angle.x}deg) rotateY(${props.angle.y}deg)`
      : undefined,
  } as CSSProperties;
  return (
    <div className="relative grid min-h-0 min-w-0 flex-1 place-items-center p-4 @[500px]:p-7">
      <div className="grid size-full place-items-center [container-type:size] [perspective:850px]">
        <div
          data-harmony-screen={props.threeD ? "3d" : "flat"}
          data-device-shell={props.kind}
          style={style}
          tabIndex={0}
          role="group"
          aria-label={gt`HarmonyOS live preview. Use the arrow keys, Enter, and Backspace to control the TV.`}
          onKeyDown={(event) => {
            if (event.metaKey || event.ctrlKey) return;
            if (event.altKey) {
              if (!props.threeD) return;
              switch (event.key) {
                case "ArrowUp":
                  rotate(props.angle.x + 8, props.angle.y);
                  break;
                case "ArrowDown":
                  rotate(props.angle.x - 8, props.angle.y);
                  break;
                case "ArrowLeft":
                  rotate(props.angle.x, props.angle.y - 8);
                  break;
                case "ArrowRight":
                  rotate(props.angle.x, props.angle.y + 8);
                  break;
                default:
                  return;
              }
              event.preventDefault();
              return;
            }
            const key = TV_KEYS[event.key];
            if (!key) return;
            event.preventDefault();
            if (!event.repeat) props.onRemoteKey(key);
          }}
          onPointerDownCapture={(event) => {
            if (!props.threeD || !event.isPrimary || event.button !== 0 || drag.current) return;
            if (
              !event.altKey &&
              event.target instanceof Element &&
              event.target.closest("[data-harmony-display]")
            )
              return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.focus({ preventScroll: true });
            drag.current = {
              id: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              startX: props.angle.x,
              startY: props.angle.y,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = drag.current;
            if (!props.threeD || start?.id !== event.pointerId) return;
            rotate(
              start.startX - (event.clientY - start.y) / 3,
              start.startY + (event.clientX - start.x) / 3,
            );
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          {props.threeD ? (
            <>
              <div aria-hidden data-harmony-part="rim" />
              <div aria-hidden data-harmony-part="left" />
              <div aria-hidden data-harmony-part="right" />
              <div aria-hidden data-harmony-part="top" />
              <div aria-hidden data-harmony-part="bottom" />
              <div aria-hidden data-harmony-part="back">
                <span data-harmony-part="detail" />
              </div>
              {props.kind === "mate-tv" || props.kind === "tablet" ? (
                <div aria-hidden data-harmony-part="camera" />
              ) : null}
            </>
          ) : null}
          <div data-harmony-display>{props.children}</div>
        </div>
      </div>
    </div>
  );
}
