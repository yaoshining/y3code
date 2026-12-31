// oxlint-disable-next-line effecttsgo/node-builtin-import -- The pure TV metadata parser hashes the hardware identity synchronously.
import * as NodeCrypto from "node:crypto";
import {
  DeviceId,
  HarmonyDeviceError,
  type HarmonyDeviceAction,
  type HarmonyDeviceActionResult,
  HarmonyDevice,
  type HarmonyTvKey,
  type HarmonyPreviewFrameRate,
} from "@t3tools/contracts/device";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { extractPng } from "@t3tools/shared/png";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Scope from "effect/Scope";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { ProcessRunner } from "../processRunner.ts";
import * as HarmonyVideoBackend from "./HarmonyVideoBackend.ts";

const EmulatorRecord = Schema.Struct({
  uuid: DeviceId,
  name: Schema.NonEmptyString,
  deviceType: Schema.String,
  "os.osVersion": Schema.String,
  isRunning: Schema.Literals(["true", "false"]),
  "hw.lcd.single.width": Schema.optional(Schema.String),
  "hw.lcd.single.height": Schema.optional(Schema.String),
});
const decodeInstances = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Array(EmulatorRecord)),
);
type Instance = typeof EmulatorRecord.Type;
const RememberedTvsJson = Schema.fromJsonString(Schema.Array(HarmonyDevice));
const decodeRememberedTvs = Schema.decodeUnknownOption(RememberedTvsJson);
const encodeRememberedTvs = Schema.encodeEffect(RememberedTvsJson);
const MAX_REMEMBERED_TVS = 16;
const LOOPBACK_TARGET = /^127\.0\.0\.1:([0-9]{1,5})$/;
const isLoopbackTarget = (value: string) => {
  const port = Number(LOOPBACK_TARGET.exec(value)?.[1]);
  return port > 0 && port <= 65535;
};

const isLanTarget = (value: string) => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):([0-9]{1,5})$/.exec(value);
  if (!match) return false;
  const [a, b, c, d, port] = match.slice(1).map(Number);
  return (
    a !== undefined &&
    b !== undefined &&
    c !== undefined &&
    d !== undefined &&
    port !== undefined &&
    port > 0 &&
    port <= 65535 &&
    c <= 255 &&
    d <= 255 &&
    ((a === 10 && b <= 255) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254))
  );
};

function parseConnected(
  output: string,
  accept: (target: string, transport: string | undefined) => boolean,
) {
  const seen = new Set<string>();
  const connected = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    const [target = "", transport, state] = fields;
    if (!accept(target, transport)) continue;
    if (seen.has(target)) connected.delete(target);
    else if (state === "Connected" && fields.length >= 5 && fields.at(-1) === "hdc") {
      connected.add(target);
    }
    seen.add(target);
  }
  return connected;
}

export const connectedTargets = (output: string) =>
  parseConnected(output, (target, transport) => transport === "TCP" && isLoopbackTarget(target));

export const connectedPhysicalTargets = (output: string) =>
  parseConnected(output, (target, transport) =>
    transport === "TCP"
      ? isLanTarget(target)
      : transport === "USB" && /^[A-Za-z0-9_.-]{1,128}$/.test(target) && !target.startsWith("-"),
  );

export function matchEmulatorTargets(
  instances: readonly Instance[],
  emulator: string,
  connected: ReadonlySet<string>,
  listeners: readonly { pid: string; target: string }[],
  commands: ReadonlyMap<string, string>,
) {
  const targets = new Map<DeviceId, string>();
  for (const instance of instances) {
    if (
      instance.isRunning !== "true" ||
      instance.name.includes(" -") ||
      instances.filter((other) => other.name === instance.name).length !== 1
    )
      continue;
    const matches = listeners.filter(({ pid, target }) => {
      if (
        !connected.has(target) ||
        listeners.filter((entry) => entry.target === target).length !== 1
      )
        return false;
      const command = commands.get(pid)?.trim();
      return ["-start", "-hvd"].some((flag) => {
        const prefix = `${emulator} ${flag} ${instance.name}`;
        return command === prefix || command?.startsWith(`${prefix} -`);
      });
    });
    if (matches.length === 1) targets.set(instance.uuid, matches[0]!.target);
  }
  return targets;
}

function parseListeners(output: string) {
  const listeners = new Map<string, { pid: string; target: string }>();
  let pid: string | undefined;
  for (const line of output.split(/\r?\n/)) {
    if (line.startsWith("p")) pid = /^p([1-9][0-9]*)$/.exec(line)?.[1];
    const target = line.slice(1);
    if (pid && line.startsWith("n") && isLoopbackTarget(target)) {
      listeners.set(`${pid}/${target}`, { pid, target });
    }
  }
  return [...listeners.values()];
}

const error = (message: string) => new HarmonyDeviceError({ message });

const hdcFailed = (output: string) => /^\s*\[Fail\]/im.test(output);
const MAX_SCREENSHOT_BYTES = 16 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 512 * 1024;
const TV_KEYS: Record<HarmonyTvKey, string> = {
  up: "2012",
  down: "2013",
  left: "2014",
  right: "2015",
  // Enter activates focused ArkUI controls on MateTV; injected D-pad Center did not.
  confirm: "2054",
  back: "2",
  focus: "2049",
};
const TV_METADATA =
  "param get const.product.devicetype; param get const.product.model; param get const.product.name; param get const.ohos.fullname";
const TV_NETWORK_MARKER = "__y3_tv_network__";
const TV_LAN_METADATA = `${TV_METADATA}; echo ${TV_NETWORK_MARKER}; ifconfig eth0 2>/dev/null; ifconfig wlan0 2>/dev/null`;

type DisplaySize = { readonly width: number; readonly height: number };
const previewSize = (width: number, height: number): DisplaySize | undefined => {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    return undefined;
  const scale = Math.min(1, 960 / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

export function readPhysicalTv(serial: string, output: string): HarmonyDevice | undefined {
  const [metadata = "", interfaces] = output.split(TV_NETWORK_MARKER, 2);
  const [deviceType, model, name, version] = metadata
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim());
  if (
    deviceType !== "tv" ||
    !model ||
    !/^[A-Za-z0-9_.-]{1,64}$/.test(model) ||
    /^emulator$/i.test(model) ||
    !name ||
    name.includes("fail!")
  )
    return undefined;
  const lan = isLanTarget(serial);
  const mac = [
    ...(interfaces ?? "").matchAll(/\b(?:HWaddr|ether)\s+((?:[0-9a-f]{2}:){5}[0-9a-f]{2})\b/gi),
  ]
    .map((match) => match[1]!.toLowerCase())
    .find(
      (value) =>
        value !== "00:00:00:00:00:00" && (Number.parseInt(value.slice(0, 2), 16) & 3) === 0,
    );
  if (lan && !mac) return undefined;
  const identity = mac ? `/${NodeCrypto.createHash("sha256").update(mac).digest("hex")}` : "";
  return {
    id: DeviceId.make(`physical/${serial}/${model}${identity}`),
    platform: "harmonyos",
    name,
    physical: true,
    ...(lan ? { reconnectable: true } : {}),
    deviceType,
    version: version && !version.includes("fail!") ? version : "HarmonyOS",
    status: "ready",
  };
}

export const make = Effect.fn("HarmonyDeviceBackend.make")(function* (
  rememberedTvsPath?: string,
  emulatorScope?: Scope.Scope,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner;
  const env = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin") return undefined;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const home = yield* HostProcess.HomeDirectory;
  const jar =
    env.T3_HOSCRCPY_JAR ??
    path.join(
      home,
      "Library",
      "Application Support",
      "Y3 Code",
      "HOScrcpy",
      "hosscrcpy-1.0.15-beta.jar",
    );
  const java =
    env.JAVA_HOME && path.isAbsolute(env.JAVA_HOME)
      ? path.join(env.JAVA_HOME, "bin", "java")
      : "java";
  const video = yield* HarmonyVideoBackend.make(jar, java);

  const exists = (file: string) => fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  const studio = [
    "/Applications/DevEco-Studio.app",
    ...(env.HOME ? [path.join(env.HOME, "Applications", "DevEco-Studio.app")] : []),
  ];
  const resolveTool = (override: string | undefined, relative: string) =>
    Effect.findFirst(
      override
        ? path.isAbsolute(override)
          ? [override]
          : []
        : studio.map((app) => path.join(app, relative)),
      exists,
    );
  const run = (
    command: string,
    args: readonly string[],
    timeout: Duration.Input = "5 seconds",
    maxOutputBytes = 256 * 1024,
  ) => runner.run({ command, args, timeout, maxOutputBytes });

  const hdcTool = resolveTool(env.T3_DEVECO_HDC, "Contents/sdk/default/openharmony/toolchains/hdc");
  const listHdc = (hdc: string) =>
    run(hdc, ["list", "targets", "-v"]).pipe(
      Effect.map(({ code, stdout }) => (code === 0 && !hdcFailed(stdout) ? stdout : undefined)),
      Effect.orElseSucceed(() => undefined),
    );
  const inspectTv = (hdc: string, target: string) =>
    run(
      hdc,
      ["-t", target, "shell", isLanTarget(target) ? TV_LAN_METADATA : TV_METADATA],
      "3 seconds",
      4096,
    ).pipe(
      Effect.map(({ code, stdout }) => (code === 0 ? readPhysicalTv(target, stdout) : undefined)),
      Effect.orElseSucceed(() => undefined),
    );

  const emulatorTool = resolveTool(env.T3_DEVECO_EMULATOR, "Contents/tools/emulator/Emulator");
  const discoverEmulators = Effect.fn("HarmonyDeviceBackend.discoverEmulators")(function* (
    hdcOutput: string,
  ) {
    const emulator = yield* emulatorTool;
    if (emulator._tag === "None") {
      return {
        instances: [],
        targets: new Map<DeviceId, string>(),
        detail:
          "DevEco Emulator not found. Install it in DevEco Studio or set T3_DEVECO_EMULATOR to its absolute path.",
      };
    }
    const realEmulator = yield* fs
      .realPath(emulator.value)
      .pipe(Effect.orElseSucceed(() => emulator.value));
    const listed = yield* run(realEmulator, ["-list", "-details"]).pipe(Effect.option);
    const decoded =
      listed._tag === "Some" && listed.value.code === 0
        ? yield* decodeInstances(listed.value.stdout).pipe(Effect.option)
        : undefined;
    if (
      decoded?._tag !== "Some" ||
      new Set(decoded.value.map(({ uuid }) => uuid)).size !== decoded.value.length
    ) {
      return {
        instances: [],
        targets: new Map<DeviceId, string>(),
        detail: "Could not read the DevEco emulator list. Check DevEco Studio and refresh devices.",
      };
    }
    const instances = decoded.value;
    const connected = connectedTargets(hdcOutput);
    if (!instances.some(({ isRunning }) => isRunning === "true") || connected.size === 0) {
      return { instances, targets: new Map<DeviceId, string>() };
    }
    // A TCP serial alone does not prove emulator identity; check its owning DevEco process.
    const sockets = yield* run("/usr/sbin/lsof", [
      "-nP",
      "-a",
      "-c",
      path.basename(realEmulator),
      "-iTCP",
      "-sTCP:LISTEN",
      "-Fpn",
    ]).pipe(Effect.option);
    const listeners =
      sockets._tag === "Some" && sockets.value.code === 0
        ? parseListeners(sockets.value.stdout).filter(({ target }) => connected.has(target))
        : [];
    const commands = yield* Effect.forEach(
      new Set(listeners.map(({ pid }) => pid)),
      (pid) =>
        run("/bin/ps", ["-ww", "-p", pid, "-o", "command="]).pipe(
          Effect.map(({ stdout, code }) => [pid, code === 0 ? stdout : ""] as const),
          Effect.orElseSucceed(() => [pid, ""] as const),
        ),
      { concurrency: 4 },
    );
    return {
      instances,
      targets: matchEmulatorTargets(
        instances,
        realEmulator,
        connected,
        listeners,
        new Map(commands),
      ),
    };
  });

  const seenTvs = new Map<DeviceId, HarmonyDevice>();
  let tvGeneration = 0;
  const stored = rememberedTvsPath
    ? yield* fs.readFileString(rememberedTvsPath).pipe(Effect.orElseSucceed(() => ""))
    : "";
  const rememberedTvs = decodeRememberedTvs(stored);
  if (rememberedTvs._tag === "Some") {
    for (const tv of rememberedTvs.value.slice(-MAX_REMEMBERED_TVS)) {
      const [, serial, model, identity] = tv.id.split("/");
      if (
        tv.physical &&
        tv.deviceType === "tv" &&
        serial &&
        model &&
        isLanTarget(serial) &&
        tv.id === `physical/${serial}/${model}/${identity}` &&
        /^[A-Za-z0-9_.-]{1,64}$/.test(model) &&
        identity !== undefined &&
        /^[a-f0-9]{64}$/.test(identity)
      ) {
        seenTvs.set(tv.id, { ...tv, reconnectable: true, status: "offline" });
      }
    }
  }
  let savedTvs = stored;
  const cacheLock = yield* Semaphore.make(1);
  const persistTvs =
    rememberedTvsPath === undefined
      ? Effect.void
      : cacheLock.withPermits(1)(
          Effect.gen(function* () {
            const contents = yield* encodeRememberedTvs(
              [...seenTvs.values()]
                .filter((tv) => tv.reconnectable)
                .slice(-MAX_REMEMBERED_TVS)
                .map((tv) => ({ ...tv, status: "offline" })),
            );
            if (savedTvs === contents) return;
            yield* writeFileStringAtomically({ filePath: rememberedTvsPath, contents });
            savedTvs = contents;
          }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
            Effect.mapError(() => error("Could not save the remembered HarmonyOS TVs.")),
          ),
        );
  const rememberTv = (tv: HarmonyDevice) => {
    if (tv.reconnectable) {
      const serial = tv.id.split("/")[1];
      for (const known of seenTvs.keys()) {
        if (known !== tv.id && known.split("/")[1] === serial) seenTvs.delete(known);
      }
    }
    seenTvs.set(tv.id, tv);
  };
  const connectTv = Effect.fnUntraced(function* (
    hdc: string,
    serial: string,
    afterRestart = false,
  ) {
    const unavailable = Symbol();
    let retryList = afterRestart;
    const readState = Effect.gen(function* () {
      let targets = yield* listHdc(hdc);
      if (targets === undefined && retryList) {
        retryList = false;
        yield* Effect.sleep("1 second");
        targets = yield* listHdc(hdc);
      }
      if (targets === undefined) return unavailable;
      const rows = targets
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/))
        .filter(([target]) => target === serial);
      if (rows.length > 1)
        return yield* error(
          "HDC reported multiple targets at this address. Refresh devices and try again.",
        );
      if (connectedPhysicalTargets(targets).has(serial)) return "Connected";
      return rows[0]?.[1] === "TCP" && rows[0].at(-1) === "hdc" ? rows[0][2] : undefined;
    });
    const verifyTv = Effect.gen(function* () {
      const tv = yield* inspectTv(hdc, serial);
      if (!tv)
        return yield* error(
          "HDC connected, but could not verify this HarmonyOS TV or its hardware identity. Check the address and debugging authorization.",
        );
      return tv;
    });
    let state: string | typeof unavailable | undefined;
    const attempts = afterRestart ? 2 : 1;
    for (let attemptIndex = 0; attemptIndex < attempts; attemptIndex++) {
      if (attemptIndex > 0) yield* Effect.sleep("1 second");
      state = yield* readState;
      if (state === "Connected") return yield* verifyTv;
      if (state === unavailable) continue;

      // HDC can return “already connected” for a stale Offline or Unknown TCP entry.
      if (state === "Offline" || state === "Unknown") {
        yield* run(hdc, ["tconn", serial, "-remove"], "3 seconds").pipe(Effect.ignore);
      }
      const attempt = yield* run(hdc, ["tconn", serial], "10 seconds").pipe(Effect.option);
      state = yield* readState;
      const reportedSuccess =
        attempt._tag === "Some" && attempt.value.code === 0 && !hdcFailed(attempt.value.stdout);
      if (reportedSuccess) {
        for (let retry = 0; state !== "Connected" && state !== unavailable && retry < 4; retry++) {
          yield* Effect.sleep("500 millis");
          state = yield* readState;
        }
      }
      if (state === "Connected") return yield* verifyTv;
    }
    if (state === unavailable)
      return yield* error("Could not read HDC targets. Refresh devices and try again.");
    return yield* error(
      `HDC did not finish connecting to the TV (${state ?? "target not listed"}). On the TV, turn wireless debugging off and back on, confirm any authorization prompt, and retry with the address and port now shown.`,
    );
  });
  const recoverySlot = yield* Semaphore.make(1);

  const recover = Effect.fn("HarmonyDeviceBackend.recover")(function* (
    restart: boolean,
    deviceId: DeviceId | undefined,
  ) {
    const configured = yield* hdcTool;
    if (configured._tag === "None") return yield* error("HarmonyOS SDK tool HDC not found.");
    const hdc = configured.value;
    const remembered = [...seenTvs.values()].filter((tv) => tv.reconnectable);
    const known =
      deviceId === undefined
        ? restart && remembered.length === 1
          ? remembered[0]
          : undefined
        : seenTvs.get(deviceId);
    const serial = known?.id.split("/")[1];
    if (deviceId !== undefined && (!known?.reconnectable || !serial || !isLanTarget(serial))) {
      return yield* error(
        "Only a previously identified HarmonyOS TV connected over LAN can be reconnected.",
      );
    }
    if (restart) {
      const result = yield* run(hdc, ["start", "-r"], "10 seconds").pipe(Effect.option);
      if (result._tag === "None" || result.value.code !== 0 || hdcFailed(result.value.stdout)) {
        return yield* error("Could not restart local HDC. Check DevEco Studio and try again.");
      }
    }
    if (!known || !serial) return { type: "restart-hdc" } as const;
    const reconnect = Effect.gen(function* () {
      const tv = yield* connectTv(hdc, serial, restart);
      if (tv.id !== known.id)
        return yield* error(
          "A different TV is using the saved address. Use Connect TV to verify it again.",
        );
      tvGeneration++;
      rememberTv(tv);
      yield* persistTvs;
    });
    if (restart) {
      const result = yield* reconnect.pipe(Effect.option);
      return { type: "restart-hdc", reconnected: result._tag === "Some" } as const;
    }
    yield* reconnect;
    return { type: "reconnect" } as const;
  });
  const list = Effect.gen(function* () {
    const generation = ++tvGeneration;
    const hdc = yield* hdcTool;
    const output = hdc._tag === "Some" ? yield* listHdc(hdc.value) : undefined;
    const connected = output === undefined ? new Set<string>() : connectedPhysicalTargets(output);
    const remembered = [...seenTvs.keys()].flatMap((id) => {
      const target = id.split("/")[1];
      return target && connected.has(target) ? [target] : [];
    });
    const probed = [...new Set([...remembered, ...connected])].slice(0, 16);
    const [emulators, televisions] = yield* Effect.all(
      [
        discoverEmulators(output ?? ""),
        hdc._tag === "Some" && output !== undefined
          ? Effect.forEach(probed, (target) => inspectTv(hdc.value, target), { concurrency: 4 })
          : Effect.succeed([]),
      ],
      { concurrency: 2 },
    );
    if (generation === tvGeneration && output !== undefined) {
      for (const [id, television] of seenTvs) {
        const serial = id.split("/")[1];
        if (!serial || !connected.has(serial) || probed.includes(serial))
          seenTvs.set(id, { ...television, status: "offline" });
      }
      for (const tv of televisions) if (tv) rememberTv(tv);
      yield* persistTvs.pipe(Effect.ignore);
    }
    const hdcDetail =
      hdc._tag === "None"
        ? "HarmonyOS SDK tool HDC not found. Install the SDK or set T3_DEVECO_HDC to its absolute path."
        : output === undefined
          ? "Could not read HDC targets. Check DevEco Studio and refresh devices."
          : undefined;
    const detail = [emulators.detail, hdcDetail].filter(Boolean).join("\n");
    const livePreview = yield* video.available;
    return {
      devices: [
        ...emulators.instances.map((instance): HarmonyDevice => ({
          id: instance.uuid,
          platform: "harmonyos",
          physical: false,
          name: instance.name,
          version: instance["os.osVersion"],
          deviceType: instance.deviceType,
          status:
            instance.isRunning === "false"
              ? "stopped"
              : emulators.targets.has(instance.uuid)
                ? "ready"
                : "offline",
        })),
        ...Array.from(seenTvs.values(), (tv) => (livePreview ? { ...tv, livePreview: true } : tv)),
      ],
      canConnectLan: hdc._tag === "Some",
      ...(detail ? { detail } : {}),
    };
  });

  const resolve = Effect.fn("HarmonyDeviceBackend.resolve")(function* (id: DeviceId) {
    const hdc = yield* hdcTool;
    if (hdc._tag === "None") return yield* error("HarmonyOS SDK tool HDC not found.");
    const output = yield* listHdc(hdc.value);
    if (output === undefined)
      return yield* error("Could not read HDC targets. Check DevEco Studio and refresh devices.");
    const offline = () =>
      error(
        "This HarmonyOS device is stopped, offline, or has no unambiguous HDC target. Check its connection and refresh devices.",
      );
    if (id.startsWith("physical/")) {
      const serial = id.split("/")[1];
      if (!serial || !connectedPhysicalTargets(output).has(serial)) return yield* offline();
      const tv = yield* inspectTv(hdc.value, serial);
      if (tv?.id !== id) return yield* offline();
      return {
        hdc: hdc.value,
        target: serial,
        deviceType: tv.deviceType,
        size: { width: 960, height: 540 },
      };
    }
    const { instances, targets, detail } = yield* discoverEmulators(output);
    const instance = instances.find(({ uuid }) => uuid === id);
    const target = targets.get(id);
    if (!instance || !target) return yield* detail ? error(detail) : offline();
    return {
      hdc: hdc.value,
      target,
      deviceType: instance.deviceType,
      size: previewSize(
        Number(instance["hw.lcd.single.width"]),
        Number(instance["hw.lcd.single.height"]),
      ),
    };
  });

  const emulatorSlot = yield* Semaphore.make(1);
  const emulatorAction = Effect.fn("HarmonyDeviceBackend.emulatorAction")(function* (
    deviceId: DeviceId,
    start: boolean,
  ) {
    const emulator = yield* emulatorTool;
    if (emulator._tag === "None")
      return yield* error("DevEco Emulator not found. Install it in DevEco Studio.");
    const { instances, detail } = yield* discoverEmulators("");
    const instance = instances.find((entry) => entry.uuid === deviceId);
    if (
      !instance ||
      instance.name.startsWith("-") ||
      ["\r", "\n", "\0"].some((character) => instance.name.includes(character)) ||
      instance.name.includes(" -") ||
      instances.filter((entry) => entry.name === instance.name).length !== 1
    ) {
      return yield* error(
        detail ?? "This DevEco emulator no longer has an unambiguous local instance.",
      );
    }
    if (!start) {
      if (instance.isRunning === "false") return { type: "stop-emulator" } as const;
      const result = yield* run(emulator.value, ["-stop", instance.name], "15 seconds").pipe(
        Effect.option,
      );
      if (result._tag === "None" || result.value.code !== 0)
        return yield* error("Could not stop this DevEco emulator.");
      return { type: "stop-emulator" } as const;
    }
    const hdc = yield* hdcTool;
    if (hdc._tag === "None") return yield* error("HarmonyOS SDK tool HDC not found.");
    const ready = Effect.gen(function* () {
      const targets = yield* listHdc(hdc.value);
      if (targets === undefined) return false;
      return (yield* discoverEmulators(targets)).targets.has(deviceId);
    });
    const waitUntilReady = Effect.gen(function* () {
      while (!(yield* ready)) {
        yield* Effect.sleep("1 second");
      }
      return { type: "start-emulator" } as const;
    }).pipe(
      Effect.timeoutOrElse({
        duration: "60 seconds",
        orElse: () =>
          Effect.fail(
            error("The emulator did not connect to HDC in time. Try refreshing devices."),
          ),
      }),
    );
    if (instance.isRunning === "true") return yield* waitUntilReady;
    if (!emulatorScope) return yield* error("DevEco emulator startup is unavailable on this host.");
    const child = yield* spawner
      .spawn(
        ChildProcess.make(
          emulator.value,
          ["-start", instance.name, "-bootMode", "coldboot", "-noWindow"],
          {
            stdin: "ignore",
            stdout: "ignore",
            stderr: "ignore",
            forceKillAfter: "2 seconds",
          },
        ),
      )
      .pipe(
        Effect.provideService(Scope.Scope, emulatorScope),
        Effect.mapError(() => error("Could not launch the DevEco emulator.")),
      );
    const failedExit = child.exitCode.pipe(
      Effect.mapError(() => error("Could not read the DevEco emulator startup result.")),
      Effect.flatMap((code) =>
        code === 0
          ? Effect.never
          : Effect.fail(
              error(
                "The DevEco emulator exited during startup. Check the image and license in DevEco Studio.",
              ),
            ),
      ),
    );
    return yield* Effect.raceFirst(waitUntilReady, failedExit);
  });

  const act = Effect.fn("HarmonyDeviceBackend.act")(function* (
    input: HarmonyDeviceAction,
  ): Effect.fn.Return<HarmonyDeviceActionResult, HarmonyDeviceError> {
    if (input.type === "start-emulator" || input.type === "stop-emulator") {
      const result = yield* emulatorSlot.withPermitsIfAvailable(1)(
        emulatorAction(input.deviceId, input.type === "start-emulator"),
      );
      if (result._tag === "None")
        return yield* error("A DevEco emulator is already starting or stopping.");
      return result.value;
    }
    if (input.type === "forget-lan") {
      const known = seenTvs.get(input.deviceId);
      if (!known?.reconnectable || known.status !== "offline")
        return yield* error("Only a remembered offline LAN TV can be forgotten.");
      tvGeneration++;
      seenTvs.delete(input.deviceId);
      yield* persistTvs;
      return { type: "forget-lan" };
    }
    if (input.type === "connect-lan") {
      const address = input.address;
      if (!isLanTarget(address))
        return yield* error(
          "Enter a private IPv4 address and a valid debugging port, such as 192.168.1.20:5555.",
        );
      const result = yield* recoverySlot.withPermitsIfAvailable(1)(
        Effect.gen(function* () {
          const configured = yield* hdcTool;
          if (configured._tag === "None") return yield* error("HarmonyOS SDK tool HDC not found.");
          const tv = yield* connectTv(configured.value, address);
          tvGeneration++;
          rememberTv(tv);
          yield* persistTvs;
          return { type: "connect-lan" } as const;
        }),
      );
      if (result._tag === "None") return yield* error("HDC recovery is already running.");
      return result.value;
    }
    if (input.type === "reconnect" || input.type === "restart-hdc") {
      const result = yield* recoverySlot.withPermitsIfAvailable(1)(
        recover(input.type === "restart-hdc", input.deviceId),
      );
      if (result._tag === "None") return yield* error("HDC recovery is already running.");
      return result.value;
    }
    if (input.type === "pointer") {
      yield* video.pointer(input);
      return { type: "pointer" };
    }
    const { hdc, target, deviceType, size } = yield* resolve(input.deviceId);
    const invoke = (
      args: readonly string[],
      success?: RegExp,
      timeout: Duration.Input = "10 seconds",
    ) =>
      run(hdc, ["-t", target, ...args], timeout).pipe(
        Effect.mapError(() =>
          error(`HDC ${input.type} could not complete. Check the device connection.`),
        ),
        Effect.flatMap(({ code, stdout }) =>
          code === 0 && !hdcFailed(stdout) && (!success || success.test(stdout))
            ? Effect.succeed(stdout)
            : Effect.fail(error(`HDC ${input.type} failed on this device.`)),
        ),
      );

    switch (input.type) {
      case "install": {
        if (!path.isAbsolute(input.hapPath) || !/\.hap$/i.test(input.hapPath)) {
          return yield* error("Select a local .hap file.");
        }
        const stat = yield* fs.stat(input.hapPath).pipe(Effect.option);
        if (stat._tag === "None" || stat.value.type !== "File") {
          return yield* error("The selected HAP is not a readable file.");
        }
        yield* invoke(
          ["install", "-r", input.hapPath],
          /\binstall bundle successfully\b/i,
          "120 seconds",
        );
        return { type: "install" };
      }
      case "launch": {
        yield* invoke(
          ["shell", "aa", "start", "-b", input.bundle, "-a", input.ability],
          /\bstart ability successfully\b/i,
        );
        return { type: "launch" };
      }
      case "logs": {
        const processes = yield* invoke(["shell", "ps", "-A", "-o", "PID,NAME"]);
        const pids = processes
          .split(/\r?\n/)
          .flatMap((line) => {
            const [pid = "", name] = line.trim().split(/\s+/);
            return /^[1-9][0-9]*$/.test(pid) &&
              (name === input.bundle || name?.startsWith(`${input.bundle}:`))
              ? [pid]
              : [];
          })
          .slice(0, 5);
        if (pids.length === 0)
          return yield* error(
            "No running process for this bundle. Launch the app before reading logs.",
          );
        const text = yield* invoke(["shell", "hilog", "-z", "200", "-P", pids.join(",")]);
        if (/\[CODE:\s*-\d+\]/.test(text)) {
          return yield* error("Could not read app logs on this device.");
        }
        return { type: "logs", text: text.trim() };
      }
      case "wake": {
        yield* invoke(["shell", "power-shell", "wakeup"], /\bWakeupDevice is called\b/i);
        return { type: "wake" };
      }
      case "key": {
        if (deviceType !== "tv") return yield* error("TV remote keys require a HarmonyOS TV.");
        yield* invoke(
          ["shell", "uitest", "uiInput", "keyEvent", TV_KEYS[input.key]],
          /^\s*No Error\s*$/m,
        );
        return { type: "key" };
      }
      case "screen-gesture": {
        const display = yield* invoke(["shell", "hidumper", "-s", "RenderService", "-a", "screen"]);
        const match = /^\s*screen\[\d+\]: id=0,.*?render resolution=(\d+)x(\d+),/m.exec(display);
        const width = Number(match?.[1]);
        const height = Number(match?.[2]);
        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width < 2 ||
          height < 2 ||
          width > 16384 ||
          height > 16384
        )
          return yield* error("Could not identify the device's screen resolution.");
        // DevEco's uitest rejects zero on either axis, including swipe endpoints.
        const pixels = (point: { x: number; y: number }) => [
          String(Math.max(1, Math.round(point.x * (width - 1)))),
          String(Math.max(1, Math.round(point.y * (height - 1)))),
        ];
        yield* invoke(
          [
            "shell",
            "uitest",
            "uiInput",
            ...(input.to
              ? ["swipe", ...pixels(input.from), ...pixels(input.to), "2400"]
              : ["click", ...pixels(input.from)]),
          ],
          /^\s*No Error\s*$/m,
        );
        return { type: "screen-gesture" };
      }
      case "preview":
      case "screenshot": {
        const preview = input.type === "preview";
        const extension = preview ? "jpeg" : "png";
        const frame = yield* Effect.scoped(
          Effect.gen(function* () {
            const dir = yield* fs.makeTempDirectoryScoped({ prefix: "y3-harmony-" });
            const local = path.join(dir, `capture.${extension}`);
            const remote = `/data/local/tmp/${path.basename(dir)}.${extension}`;
            yield* Effect.addFinalizer(() =>
              invoke(["shell", "rm", "-f", remote], undefined, "3 seconds").pipe(Effect.ignore),
            );
            yield* invoke(
              [
                "shell",
                "snapshot_display",
                "-t",
                extension,
                ...(preview && size ? ["-w", String(size.width), "-h", String(size.height)] : []),
                "-f",
                remote,
              ],
              /\bsuccess: snapshot display\b/i,
            );
            yield* invoke(["file", "recv", remote, local], /\bFileTransfer finish\b/i);
            const stat = yield* fs.stat(local);
            if (
              stat.type !== "File" ||
              stat.size > (preview ? MAX_PREVIEW_BYTES : MAX_SCREENSHOT_BYTES)
            )
              return undefined;
            const bytes = yield* fs.readFile(local);
            if (!preview) return extractPng(bytes);
            return bytes.length > 4 &&
              bytes[0] === 0xff &&
              bytes[1] === 0xd8 &&
              bytes.at(-2) === 0xff &&
              bytes.at(-1) === 0xd9
              ? bytes
              : undefined;
          }),
        ).pipe(
          Effect.mapError((cause) =>
            cause._tag === "HarmonyDeviceError"
              ? cause
              : error("Could not read the HarmonyOS screenshot."),
          ),
        );
        if (!frame) return yield* error("HDC returned an incomplete or oversized image.");
        const base64 = Buffer.from(frame).toString("base64");
        return preview
          ? { type: "preview", jpegBase64: base64 }
          : { type: "screenshot", pngBase64: base64 };
      }
    }
  });
  const openVideo = Effect.fn("HarmonyDeviceBackend.openVideo")(function* (
    id: DeviceId,
    fps: HarmonyPreviewFrameRate,
    viewId?: string,
  ) {
    if (!id.startsWith("physical/") || !(yield* video.available)) {
      return yield* error("HOScrcpy live preview is not configured for this device.");
    }
    const { hdc, target } = yield* resolve(id);
    return video.open(hdc, target, fps, { deviceId: id, viewId });
  });

  return { list, act, openVideo };
});
export type HarmonyDeviceBackend = NonNullable<Effect.Success<ReturnType<typeof make>>>;
