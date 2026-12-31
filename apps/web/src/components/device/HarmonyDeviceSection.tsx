import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  HarmonyDeviceAction,
  HarmonyDevice,
  HarmonyDeviceDiscovery,
} from "@t3tools/contracts/device";
import { T, useGT, useMessages } from "gt-react";
import { Monitor } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import { DiscoveryList } from "~/components/ui/discovery-list";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { deviceEnvironment } from "~/state/device";
import { formatEnvironmentQueryError } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

export function HarmonyDeviceSection(props: {
  readonly discovery: HarmonyDeviceDiscovery;
  readonly environmentId: EnvironmentId;
  readonly onOpen: (device: HarmonyDevice) => void;
  readonly watchPickerDismissal: () => () => boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const allowed = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const action = useAtomCommand(deviceEnvironment.harmonyAction, { reportFailure: false });
  const list = useAtomCommand(deviceEnvironment.list, { reportFailure: false });
  const [confirm, setConfirm] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [address, setAddress] = useState("");
  const [pending, setPending] = useState(false);
  const [lastTarget, setLastTarget] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(null);
  const lanTvs = props.discovery.devices.filter((device) => device.reconnectable);
  const offline = lanTvs.filter((device) => device.status === "offline");
  const restartTarget =
    lanTvs.find((device) => device.id === lastTarget) ??
    (offline.length === 1 ? offline[0] : undefined) ??
    (lanTvs.length === 1 ? lanTvs[0] : undefined);
  const recover = async (input: HarmonyDeviceAction, openOnReady?: HarmonyDevice) => {
    if (!allowed || pending) return;
    const finishWatching = openOnReady ? props.watchPickerDismissal() : undefined;
    let pickerStillOpen = false;
    const shouldOpen = await (async () => {
      if (input.type === "reconnect") setLastTarget(input.deviceId);
      setConfirm(false);
      setPending(true);
      setResult(null);
      const outcome = await action({ environmentId: props.environmentId, input });
      if (outcome._tag === "Failure") {
        setResult({ error: true, text: formatEnvironmentQueryError(outcome.cause, m) });
      } else if (outcome.value.type === "restart-hdc" && outcome.value.reconnected === false) {
        setResult({ error: true, text: gt`HDC restarted, but the TV is still offline.` });
      } else {
        if (outcome.value.type === "connect-lan") setConnecting(false);
        setResult({
          error: false,
          text:
            outcome.value.type === "connect-lan"
              ? gt`TV connected.`
              : outcome.value.type === "reconnect" ||
                  (outcome.value.type === "restart-hdc" && outcome.value.reconnected)
                ? gt`TV reconnected.`
                : outcome.value.type === "forget-lan"
                  ? gt`TV removed from the list.`
                  : outcome.value.type === "start-emulator"
                    ? gt`Emulator started.`
                    : outcome.value.type === "stop-emulator"
                      ? gt`Emulator stopped.`
                      : gt`HDC restarted.`,
        });
      }
      await list({ environmentId: props.environmentId, input: {} });
      return outcome._tag === "Success" && outcome.value.type === "start-emulator";
    })().finally(() => {
      pickerStillOpen = finishWatching?.() ?? false;
      setPending(false);
    });
    if (pickerStillOpen && openOnReady && shouldOpen) props.onOpen(openOnReady);
  };
  return (
    <section className="flex w-full flex-col gap-3 text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-medium text-muted-foreground">
          <Monitor className="size-4 shrink-0" aria-hidden />
          <T>HarmonyOS Devices</T>
        </h3>
        <div className="flex flex-wrap gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={!allowed || pending}
            onClick={() => {
              setResult(null);
              setConnecting(true);
            }}
          >
            <T>Connect TV</T>
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={!allowed || pending}
            onClick={() => setConfirm(true)}
          >
            <T>Restart local HDC</T>
          </Button>
        </div>
      </div>
      <Dialog
        open={connecting}
        onOpenChange={(open) => {
          if (!pending) setConnecting(open);
        }}
      >
        <DialogPopup>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (address.trim()) void recover({ type: "connect-lan", address: address.trim() });
            }}
            className="flex flex-col gap-4"
          >
            <DialogHeader>
              <DialogTitle>
                <T>Connect a HarmonyOS TV</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  Turn on wireless debugging on the TV and enter the IP address and port shown
                  there.
                </T>
              </DialogDescription>
            </DialogHeader>
            <label className="flex flex-col gap-1 text-sm">
              <T>TV IP address and port</T>
              <Input
                value={address}
                onChange={(event) => setAddress(event.currentTarget.value)}
                placeholder="192.168.1.20:5555"
                maxLength={21}
                autoComplete="off"
                spellCheck={false}
                disabled={pending}
              />
            </label>
            {result?.error ? (
              <p role="alert" className="text-xs text-destructive">
                {result.text}
              </p>
            ) : null}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => setConnecting(false)}
              >
                <T>Cancel</T>
              </Button>
              <Button type="submit" disabled={pending || !address.trim()}>
                <T>Connect</T>
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      </Dialog>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Restart local HDC?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This temporarily disconnects all local HarmonyOS devices and emulators, including
                active DevEco Studio debugging sessions.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() =>
                void recover({
                  type: "restart-hdc",
                  ...(restartTarget ? { deviceId: restartTarget.id } : {}),
                })
              }
            >
              <T>Restart</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
      {pending ? (
        <p role="status" className="text-xs">
          <T>Working…</T>
        </p>
      ) : null}
      {result && !connecting ? (
        <p
          role={result.error ? "alert" : "status"}
          className={result.error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
        >
          {result.text}
        </p>
      ) : null}
      {props.discovery.detail ? (
        <p role="status" className="text-xs text-muted-foreground">
          {props.discovery.detail}
        </p>
      ) : null}
      {props.discovery.devices.length === 0 && !props.discovery.detail ? (
        <p className="text-xs text-muted-foreground">
          <T>
            Connect a HarmonyOS TV or create an emulator in DevEco Studio, then refresh devices.
          </T>
        </p>
      ) : null}
      {props.discovery.devices.length > 0 ? (
        <DiscoveryList>
          {props.discovery.devices.map((device) => (
            <div key={device.id} className="flex flex-col gap-2 px-3 py-3">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-foreground">{device.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[
                      device.deviceType === "tv" ? "TV" : device.deviceType,
                      device.physical
                        ? gt({ context: "physical device, not a simulator" })`Physical`
                        : undefined,
                      device.version,
                      device.status === "ready"
                        ? gt({ context: "device state" })`Ready`
                        : device.status === "offline"
                          ? gt({ context: "device state" })`Offline`
                          : gt({ context: "device state" })`Stopped`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={
                    !allowed ||
                    pending ||
                    (device.status !== "ready" &&
                      !(device.reconnectable && device.status === "offline") &&
                      !(!device.physical && device.status === "stopped"))
                  }
                  onClick={() => {
                    if (device.status === "ready") props.onOpen(device);
                    else if (!device.physical && device.status === "stopped")
                      void recover({ type: "start-emulator", deviceId: device.id }, device);
                    else if (device.reconnectable && device.status === "offline")
                      void recover({ type: "reconnect", deviceId: device.id });
                  }}
                >
                  {!device.physical && device.status === "stopped"
                    ? gt({ context: "verb, boots a device" })`Start`
                    : device.reconnectable && device.status === "offline"
                      ? gt`Reconnect`
                      : gt({ context: "verb, opens a running device" })`Open`}
                </Button>
              </div>
              {!device.physical && device.status !== "stopped" ? (
                <div className="flex justify-end">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!allowed || pending}
                    onClick={() => void recover({ type: "stop-emulator", deviceId: device.id })}
                  >
                    <T>Stop emulator</T>
                  </Button>
                </div>
              ) : null}
              {device.status === "offline" && device.reconnectable ? (
                <div className="flex justify-end">
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!allowed || pending}
                    onClick={() => void recover({ type: "forget-lan", deviceId: device.id })}
                  >
                    <T>Forget TV</T>
                  </Button>
                </div>
              ) : device.status === "offline" ? (
                <p className="text-xs text-muted-foreground">
                  {device.physical
                    ? gt`Reconnect this TV in DevEco Studio, then refresh devices.`
                    : gt`Waiting for an unambiguous local HDC connection. Check DevEco Studio, then refresh devices.`}
                </p>
              ) : null}
            </div>
          ))}
        </DiscoveryList>
      ) : null}
    </section>
  );
}
