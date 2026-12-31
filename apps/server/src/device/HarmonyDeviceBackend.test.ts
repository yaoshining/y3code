import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { DeviceId } from "@t3tools/contracts/device";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { ProcessRunner } from "../processRunner.ts";
import {
  connectedPhysicalTargets,
  connectedTargets,
  make,
  matchEmulatorTargets,
  readPhysicalTv,
} from "./HarmonyDeviceBackend.ts";

const instance = (name: string, running = true) => ({
  uuid: DeviceId.make(name),
  name,
  deviceType: "tv",
  "os.osVersion": "HarmonyOS 5.1.1(19)",
  isRunning: running ? ("true" as const) : ("false" as const),
});
const output = (stdout: string) => ({
  code: ChildProcessSpawner.ExitCode(0),
  stdout,
  stderr: "",
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const fixture = Effect.fnUntraced(function* (options: {
  emulator?: string;
  hdc?: () => string;
  hdcCall?: (args: readonly string[]) => string | undefined;
  rememberedTvsPath?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs
    .makeTempDirectoryScoped({ prefix: "y3-harmony-test-" })
    .pipe(Effect.flatMap(fs.realPath));
  const emulator = path.join(dir, "Emulator");
  const hdc = path.join(dir, "hdc");
  if (options.emulator !== undefined) yield* fs.writeFileString(emulator, "");
  if (options.hdc) yield* fs.writeFileString(hdc, "");
  const backend = yield* make(options.rememberedTvsPath).pipe(
    Effect.provideService(HostProcess.Platform, "darwin"),
    Effect.provideService(HostProcess.HomeDirectory, dir),
    Effect.provideService(HostProcess.Environment, {
      T3_DEVECO_EMULATOR: emulator,
      T3_DEVECO_HDC: hdc,
    }),
    Effect.provideService(ProcessRunner, {
      run: ({ command, args }) => {
        if (command === emulator && args[0] === "-list")
          return Effect.succeed(output(options.emulator ?? ""));
        if (command === hdc && args[0] === "list")
          return Effect.succeed(output(options.hdc?.() ?? ""));
        if (command === hdc && args.join(" ") === "-t 127.0.0.1:5555 shell power-shell wakeup")
          return Effect.succeed(output("WakeupDevice is called"));
        const response = command === hdc ? options.hdcCall?.(args) : undefined;
        if (response !== undefined) return Effect.succeed(output(response));
        if (command === "/usr/sbin/lsof") return Effect.succeed(output("p19\nn127.0.0.1:5555\n"));
        if (command === "/bin/ps")
          return Effect.succeed(output(`${emulator} -start TV 1 -bootmode coldboot`));
        return Effect.die(`Unexpected command: ${command} ${args.join(" ")}`);
      },
    }),
  );
  return backend!;
});

const liveTarget = "127.0.0.1:5555\t\tTCP\tConnected\tlocalhost\thdc";
const tvMetadata = (type = "tv", mac = "00:21:aa:ab:cd:ef") =>
  `${type}\nEDIS-790A\nMateTV Pro\nHarmonyOS\n__y3_tv_network__\neth0 Link encap:Ethernet HWaddr ${mac}`;

describe("HarmonyOS device discovery", () => {
  it.effect(
    "isolates missing or malformed DevEco tools and retains instances when HDC is missing",
    () =>
      Effect.gen(function* () {
        const missing = yield* fixture({});
        expect(yield* missing.list).toMatchObject({
          devices: [],
          detail: expect.stringContaining("Emulator not found"),
        });
        const malformed = yield* fixture({ emulator: '[{"name":"TV"}]' });
        expect(yield* malformed.list).toMatchObject({
          devices: [],
          detail: expect.stringContaining("Could not read"),
        });
        const noHdc = yield* fixture({
          emulator: JSON.stringify([instance("TV 1"), instance("TV 2", false)]),
        });
        expect(yield* noHdc.list).toMatchObject({
          devices: [{ status: "offline" }, { status: "stopped" }],
          detail: expect.stringContaining("HDC not found"),
        });
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("uses exact launch identities and rejects offline, unrelated, malformed and ambiguous targets", () => {
    const emulator = "/Applications/DevEco Studio.app/Emulator";
    const a = instance("TV 1");
    const b = instance("TV 10");
    const instances = [a, b, instance("Stopped", false)];
    const connected = connectedTargets(
      [
        liveTarget,
        "127.0.0.1:10000 TCP Connected localhost hdc",
        "127.0.0.1:10001 TCP Connected localhost hdc",
        "127.0.0.1:10002 TCP Offline localhost hdc",
        "127.0.0.1:10003 UART Connected unknown hdc",
        "127.0.0.1:10004 Connected",
        "127.0.0.1:10005 TCP Connected localhost hdc",
        "127.0.0.1:10005 TCP Offline localhost hdc",
        "127.0.0.1:10006 TCP Connected localhost hdc",
        "192.168.0.2:5555 TCP Connected localhost hdc",
      ].join("\n"),
    );
    const listeners = [
      ["1", "5555"],
      ["2", "10000"],
      ["2", "10001"],
      ["1", "10002"],
      ["1", "10003"],
      ["1", "10004"],
      ["1", "10005"],
      ["3", "10006"],
    ].map(([pid, port]) => ({ pid: pid!, target: `127.0.0.1:${port}` }));
    const commands = new Map([
      ["1", `${emulator} -start TV 1 -bootMode snapshot`],
      ["2", `${emulator} -start TV 10`],
      ["3", `/unrelated/Emulator -start TV 1`],
    ]);
    expect([...matchEmulatorTargets(instances, emulator, connected, listeners, commands)]).toEqual([
      [a.uuid, "127.0.0.1:5555"],
    ]);
    expect([
      ...matchEmulatorTargets(
        instances,
        emulator,
        connected,
        listeners.filter(({ target }) => !target.endsWith(":10001")),
        commands,
      ),
    ]).toEqual([
      [a.uuid, "127.0.0.1:5555"],
      [b.uuid, "127.0.0.1:10000"],
    ]);
  });

  it("only considers connected USB and LAN targets reporting a physical TV model", () => {
    const serial = "192.168.3.85:5555";
    expect([
      ...connectedPhysicalTargets(
        [
          liveTarget,
          `${serial} TCP Connected localhost hdc`,
          "192.168.3.86:5555 TCP Offline localhost hdc",
          "192.168.3.999:5555 TCP Connected localhost hdc",
          "USB123 USB Connected device hdc",
          "/dev/cu.serial UART Connected unknown hdc",
        ].join("\n"),
      ),
    ]).toEqual([serial, "USB123"]);
    expect(readPhysicalTv(serial, tvMetadata())).toMatchObject({
      id: expect.stringMatching(/^physical\/192\.168\.3\.85:5555\/EDIS-790A\/[a-f0-9]{64}$/),
      physical: true,
      status: "ready",
    });
    expect(readPhysicalTv(serial, "tv\nemulator\nemulator")).toBeUndefined();
    expect(readPhysicalTv(serial, "phone\nPHONE\nPhone")).toBeUndefined();
  });

  it.effect(
    "connects only the entered local TV and restores it offline after restarting Y3 Code",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "y3-harmony-cache-test-" });
        const rememberedTvsPath = path.join(dir, "tvs.json");
        const serial = "192.168.3.85:5555";
        const deviceId = readPhysicalTv(serial, tvMetadata())!.id;
        let online = false;
        let mac = "00:21:aa:ab:cd:ef";
        const connections: string[] = [];
        const options = {
          rememberedTvsPath,
          hdc: () => (online ? `${serial} TCP Connected localhost hdc` : ""),
          hdcCall: (args: readonly string[]) => {
            if (args[0] === "-t" && args[1] === serial) return tvMetadata("tv", mac);
            if (args[0] === "tconn" && args[1] === serial) {
              connections.push(serial);
              online = true;
              return "Connect OK";
            }
            return undefined;
          },
        };
        const first = yield* fixture(options);
        expect((yield* first.list).devices).toEqual([]);
        yield* Effect.flip(first.act({ type: "connect-lan", address: "8.8.8.8:5555" }));
        expect(connections).toEqual([]);
        expect(yield* first.act({ type: "connect-lan", address: serial })).toEqual({
          type: "connect-lan",
        });
        online = false;
        const restarted = yield* fixture(options);
        expect((yield* restarted.list).devices).toMatchObject([
          { id: deviceId, status: "offline" },
        ]);
        expect(connections).toEqual([serial]);
        expect(yield* restarted.act({ type: "reconnect", deviceId })).toEqual({
          type: "reconnect",
        });
        expect((yield* restarted.list).devices).toMatchObject([{ id: deviceId, status: "ready" }]);
        mac = "00:21:aa:ab:cd:f0";
        yield* Effect.flip(restarted.act({ type: "reconnect", deviceId }));
        yield* Effect.flip(restarted.act({ type: "wake", deviceId }));
        mac = "00:21:aa:ab:cd:ef";
        online = false;
        yield* restarted.list;
        expect(yield* restarted.act({ type: "forget-lan", deviceId })).toEqual({
          type: "forget-lan",
        });
        const afterForget = yield* fixture(options);
        expect((yield* afterForget.list).devices).toEqual([]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("clears only the entered stale HDC target and rejects a non-TV", () =>
    Effect.gen(function* () {
      const serial = "192.168.3.85:5555";
      let state = "Unknown";
      let model = "phone";
      const changes: string[] = [];
      const backend = yield* fixture({
        hdc: () => `${serial} TCP ${state} localhost hdc`,
        hdcCall: (args) => {
          if (args[0] === "-t" && args[1] === serial) return tvMetadata(model);
          changes.push(args.join(" "));
          if (args[0] !== "tconn" || args[1] !== serial) return undefined;
          if (args[2] === "-remove") state = "Offline";
          else if (state === "Unknown") return "[Info]Target is connected, repeat operation";
          else state = "Connected";
          return "Connect OK";
        },
      });
      const action = backend.act({ type: "connect-lan", address: serial });
      expect((yield* Effect.flip(action)).message).toContain("could not verify");
      expect((yield* backend.list).devices).toEqual([]);
      expect(changes).toEqual([`tconn ${serial} -remove`, `tconn ${serial}`]);
      model = "tv";
      expect(yield* action).toEqual({ type: "connect-lan" });
      expect(changes).toHaveLength(2);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "only restarts HDC on explicit request and retries the remembered TV after restart",
    () =>
      Effect.gen(function* () {
        const serial = "192.168.3.85:5555";
        const deviceId = readPhysicalTv(serial, tvMetadata())!.id;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "y3-hdc-restart-test-" });
        let state = "Connected";
        let postRestartAttempts: number | undefined;
        let listUnavailable = false;
        const sawUnavailableList = yield* Deferred.make<void>();
        const sawFirstReconnectUnknown = yield* Deferred.make<void>();
        const changes: string[] = [];
        const options = {
          rememberedTvsPath: path.join(dir, "tvs.json"),
          hdc: () => {
            if (listUnavailable) {
              listUnavailable = false;
              Deferred.doneUnsafe(sawUnavailableList, Effect.void);
              return "[Fail] HDC server is starting";
            }
            if (postRestartAttempts === 1 && state === "Unknown") {
              Deferred.doneUnsafe(sawFirstReconnectUnknown, Effect.void);
            }
            return state === "" ? "" : `${serial} TCP ${state} localhost hdc`;
          },
          hdcCall: (args: readonly string[]) => {
            if (args[0] === "-t" && args[1] === serial) return tvMetadata();
            const command = args.join(" ");
            changes.push(command);
            if (command === "start -r") {
              postRestartAttempts = 0;
              state = "";
              listUnavailable = true;
            }
            if (command === `tconn ${serial}`) {
              if (postRestartAttempts === undefined) return "[Fail] Connect failed";
              state = ++postRestartAttempts === 1 ? "Unknown" : "Connected";
              return state === "Connected" ? "Connect OK" : "[Fail] Connect failed";
            }
            return "";
          },
        };
        const first = yield* fixture(options);
        expect((yield* first.list).devices).toMatchObject([{ id: deviceId, status: "ready" }]);
        state = "Offline";
        const backend = yield* fixture(options);
        expect((yield* backend.list).devices).toMatchObject([{ id: deviceId, status: "offline" }]);
        yield* Effect.flip(
          backend.act({ type: "restart-hdc", deviceId: DeviceId.make("not-a-known-tv") }),
        );
        yield* Effect.flip(backend.act({ type: "reconnect", deviceId }));
        expect(changes).toEqual([`tconn ${serial} -remove`, `tconn ${serial}`]);
        const restart = yield* backend
          .act({ type: "restart-hdc" })
          .pipe(Effect.forkChild({ startImmediately: true }));
        // Tool discovery uses real filesystem IO. Advance virtual time only after the mock
        // observes each state that starts a retry delay.
        yield* Deferred.await(sawUnavailableList);
        yield* TestClock.adjust("1 second");
        yield* Deferred.await(sawFirstReconnectUnknown);
        yield* TestClock.adjust("1 second");
        expect(yield* Fiber.join(restart)).toEqual({ type: "restart-hdc", reconnected: true });
        expect(changes).toEqual([
          `tconn ${serial} -remove`,
          `tconn ${serial}`,
          "start -r",
          `tconn ${serial}`,
          `tconn ${serial} -remove`,
          `tconn ${serial}`,
        ]);
        expect((yield* backend.list).devices).toMatchObject([{ id: deviceId, status: "ready" }]);
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, TestClock.layer()))),
  );

  it.effect("maps emulator preview gestures to full-resolution input on the selected target", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      let response = "No Error";
      const serial = "127.0.0.1:5555";
      const backend = yield* fixture({
        emulator: JSON.stringify([instance("TV 1")]),
        hdc: () => liveTarget,
        hdcCall: (args) => {
          if (args[0] !== "-t" || args[1] !== serial) return undefined;
          if (args[3] === "hidumper")
            return "screen[0]: id=0, render resolution=3840x2160, physical resolution=3840x2160";
          calls.push(args.slice(2).join(" "));
          return response;
        },
      });
      const input = {
        type: "screen-gesture",
        deviceId: DeviceId.make("TV 1"),
        from: { x: 0.5, y: 0.5 },
      } as const;
      expect(yield* backend.act(input)).toEqual({ type: "screen-gesture" });
      yield* backend.act({ ...input, to: { x: 1, y: 0 } });
      yield* backend.act({ ...input, from: { x: 0, y: 0 } });
      yield* Effect.flip(
        backend.act({ ...input, deviceId: DeviceId.make("physical/192.168.3.85:5555/EDIS-790A") }),
      );
      expect(calls).toEqual([
        "shell uitest uiInput click 1920 1080",
        "shell uitest uiInput swipe 1920 1080 3839 1 2400",
        "shell uitest uiInput click 1 1",
      ]);
      response = "Please confirm that the coordinate values are correct.\nUSAGE: uitest uiInput";
      expect((yield* Effect.flip(backend.act(input))).message).toBe(
        "HDC screen-gesture failed on this device.",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "preserves instance identity across HDC changes and rechecks readiness before sending an action",
    () =>
      Effect.gen(function* () {
        let hdc = liveTarget;
        const backend = yield* fixture({
          emulator: JSON.stringify([instance("TV 1")]),
          hdc: () => hdc,
        });
        const before = yield* backend.list;
        expect(before.devices).toMatchObject([{ id: "TV 1", status: "ready" }]);
        expect(yield* backend.act({ deviceId: DeviceId.make("TV 1"), type: "wake" })).toEqual({
          type: "wake",
        });
        hdc = liveTarget.replace("Connected", "Offline");
        const refused = yield* Effect.flip(
          backend.act({ deviceId: DeviceId.make("TV 1"), type: "screenshot" }),
        );
        expect(refused.message).toContain("offline");
        expect((yield* backend.list).devices).toMatchObject([{ id: "TV 1", status: "offline" }]);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});
