import {
  HarmonyDeviceError,
  type HarmonyDeviceAction,
  type HarmonyPreviewFrameRate,
} from "@t3tools/contracts/device";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { ProcessRunner } from "../processRunner.ts";

const hdcTracker = String.raw`#!/bin/sh
forward_target=
for arg in "$@"; do
    if [ "$forward_target" = next ]; then forward_target=$arg; break; fi
    if [ "$arg" = -t ]; then forward_target=next; fi
done
if [ "$forward_target" = "$Y3_HARMONY_TARGET" ]; then
    command_seen=
    local_port=
    for arg in "$@"; do
        if [ "$command_seen" = local ]; then
            case "$arg" in tcp:*) local_port=$arg;; *) break;; esac
            command_seen=remote
        elif [ "$command_seen" = remote ]; then
            case "$arg" in localabstract:scrcpy_grpc_socket|localabstract:uitest_socket)
                printf '%s %s\n' "$local_port" "$arg" >> "$Y3_HARMONY_FORWARDS";;
            esac
            break
        elif [ "$arg" = fport ]; then
            command_seen=local
        fi
    done
fi
exec "$Y3_HARMONY_HDC" "$@"
`;

const javaSource = String.raw`
import com.huawei.hosscrcpy.api.*;
import java.io.*;
import java.net.*;
import java.nio.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.security.*;
import java.util.jar.*;

class HarmonyVideo {
    static final String[] REMOTE_FILES = { "/data/local/tmp/libscreen_casting.z.so", "/data/local/tmp/agent.so" };
    static final int MAX_FRAME = 2 * 1024 * 1024;

    static String runHdc(String hdc, String target, String subcommand, String argument) throws Exception {
        var p = new ProcessBuilder(hdc, "-t", target, subcommand, argument)
            .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        if (!p.waitFor(2, TimeUnit.SECONDS)) {
            p.destroyForcibly();
            return "";
        }
        return p.exitValue() == 0 ? new String(p.getInputStream().readNBytes(16 * 1024)).trim() : "";
    }

    static String shell(String hdc, String target, String command) throws Exception {
        return runHdc(hdc, target, "shell", command);
    }

    static Set<String> sdkDigests(String jar, String pattern) throws Exception {
        Set<String> hashes = new HashSet<>();
        try (var file = new JarFile(jar)) {
            for (var entry : Collections.list(file.entries())) {
                if (!entry.getName().matches(pattern)) continue;
                var digest = MessageDigest.getInstance("SHA-256");
                try (var input = new DigestInputStream(file.getInputStream(entry), digest)) {
                    input.transferTo(OutputStream.nullOutputStream());
                }
                hashes.add(HexFormat.of().formatHex(digest.digest()));
            }
        }
        return hashes;
    }

    static boolean removeOwnedFile(String hdc, String target, String file, Set<String> hashes) {
        if (hashes.isEmpty()) return false;
        try {
            String cases = String.join("|", hashes);
            return shell(hdc, target, "digest=$(sha256sum " + file + " 2>/dev/null); " +
                "set -- $digest; case $1 in " + cases + ") rm -f " + file + " && echo removed;; esac").equals("removed");
        } catch (Exception ignored) {
            return false;
        }
    }

    static class Pointer {
        private final HosRemoteDevice device;
        int x, y;
        boolean pressed;
        Pointer(HosRemoteDevice device) { this.device = device; }
        synchronized void release() {
            if (!pressed) return;
            pressed = false;
            device.onTouchUp(x, y);
        }
        void listen(String hdc, String target, AtomicBoolean stopped) {
            try {
                String screen = shell(hdc, target, "hidumper -s RenderService -a screen");
                var matcher = java.util.regex.Pattern.compile("render resolution=([1-9][0-9]{0,4})x([1-9][0-9]{0,4})").matcher(screen);
                if (!matcher.find()) return;
                int width = Integer.parseInt(matcher.group(1)), height = Integer.parseInt(matcher.group(2));
                var input = new BufferedReader(new InputStreamReader(System.in));
                for (String line; !stopped.get() && (line = input.readLine()) != null;) {
                    String[] parts = line.split(" ");
                    if (parts.length != 3) continue;
                    synchronized (this) {
                        if (stopped.get()) return;
                        if (parts[0].equals("down")) release();
                        x = scale(parts[1], width);
                        y = scale(parts[2], height);
                        switch (parts[0]) {
                            case "down" -> { pressed = true; device.onTouchDown(x, y); }
                            case "move" -> { if (pressed) device.onTouchMove(x, y); }
                            case "up" -> release();
                        }
                    }
                }
            } catch (Exception ignored) {
            } finally { release(); }
        }
        static int scale(String part, int limit) {
            return Math.max(0, Math.min(limit - 1, (int) Math.round(Integer.parseInt(part) * (limit - 1) / 10000.0)));
        }
    }

    public static void main(String[] args) throws Exception {
        var media = new DataOutputStream(new BufferedOutputStream(System.out));
        System.setOut(System.err);
        String hdc = args[0], target = args[1], jar = args[2];
        String forwards = runHdc(hdc, target, "fport", "ls");
        if (forwards.isEmpty() || forwards.lines().anyMatch(line -> {
            String[] parts = line.strip().split("\\s+");
            return parts.length >= 3 && parts[0].equals(target) &&
                (parts[2].equals("localabstract:scrcpy_grpc_socket") ||
                 parts[2].equals("localabstract:uitest_socket"));
        })) System.exit(0);
        shell(hdc, target, "power-shell wakeup");
        var config = new HosRemoteConfig(target);
        config.setHdcPath(args[3]);
        try (var port = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            config.setPort(port.getLocalPort());
        }
        config.setScale(3);
        config.setFrameRate(Integer.parseInt(args[4]));
        config.setBitRate(8);
        config.setIFrameInterval(1000);
        var device = new HosRemoteDevice(config);
        var pointer = new Pointer(device);
        var done = new CountDownLatch(1);
        var stopped = new AtomicBoolean();
        var firstFrame = new CountDownLatch(1);
        Map<String, Set<String>> cleanup = new LinkedHashMap<>();
        for (String file : REMOTE_FILES) {
            if (shell(hdc, target, "test -e " + file + " && echo present || echo absent").equals("absent")) {
                String pattern = file.endsWith("agent.so") ? "uitest_agent[^/]*\\.so" : "libscrcpy/[^/]+\\.so";
                cleanup.put(file, sdkDigests(jar, pattern));
            }
        }
        Runnable stop = () -> {
            if (!stopped.compareAndSet(false, true)) return;
            try {
                try { pointer.release(); } finally { device.stopCaptureScreen(); }
            } finally {
                synchronized (cleanup) {
                    cleanup.forEach((file, hashes) -> removeOwnedFile(hdc, target, file, hashes));
                }
            }
        };
        Runtime.getRuntime().addShutdownHook(new Thread(stop));
        try {
            device.startCaptureScreen(new ScreenCapCallback() {
                public void onData(ByteBuffer data) {
                    if (stopped.get()) return;
                    ByteBuffer packet = data.duplicate();
                    if (!packet.hasRemaining() || packet.remaining() > MAX_FRAME) return;
                    byte[] payload = new byte[packet.remaining()];
                    packet.get(payload);
                    try {
                        synchronized (media) {
                            media.writeInt(payload.length + 1);
                            media.writeByte(8);
                            media.write(payload);
                            media.flush();
                        }
                        firstFrame.countDown();
                    } catch (IOException closed) { done.countDown(); }
                }
                public void onReady() { device.requestIDRFrame(); }
                public void onException(Throwable error) {
                    System.err.println(error);
                    firstFrame.countDown();
                    done.countDown();
                }
            });
            if (firstFrame.await(13, TimeUnit.SECONDS) && done.getCount() != 0) {
                // The capture library is already mapped. Unlink it before a lost link can block cleanup.
                synchronized (cleanup) {
                    String extension = REMOTE_FILES[0];
                    var hashes = cleanup.get(extension);
                    if (!stopped.get() && hashes != null && removeOwnedFile(hdc, target, extension, hashes)) {
                        cleanup.remove(extension);
                    }
                }
                if (args.length > 5) {
                    var input = new Thread(() -> {
                        try { pointer.listen(hdc, target, stopped); }
                        finally { done.countDown(); }
                    });
                    input.setDaemon(true);
                    input.start();
                }
                done.await();
            }
        } finally {
            stop.run();
        }
        System.exit(0);
    }
}
`;

type LiveView = { readonly deviceId: string; readonly viewId?: string | undefined };
type PointerAction = Extract<HarmonyDeviceAction, { type: "pointer" }>;

export const make = Effect.fn("HarmonyVideoBackend.make")(function* (
  configuredJar: string | undefined,
  javaPath = "java",
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const runner = yield* ProcessRunner;
  const configured = configuredJar?.trim();
  const jar =
    configured && path.isAbsolute(configured) && configured.endsWith(".jar")
      ? configured
      : undefined;
  const available = jar
    ? fs.stat(jar).pipe(
        Effect.map((stat) => stat.type === "File"),
        Effect.orElseSucceed(() => false),
      )
    : Effect.succeed(false);
  const captureSlot = yield* Semaphore.make(1);
  let activeInput: { readonly view: LiveView; readonly queue: Queue.Queue<string> } | undefined;
  // Pointer moves are high-frequency; trace capture lifecycle and cleanup instead.
  const pointer = Effect.fnUntraced(function* (input: PointerAction) {
    if (
      !activeInput ||
      activeInput.view.viewId !== input.viewId ||
      activeInput.view.deviceId !== input.deviceId
    ) {
      return yield* new HarmonyDeviceError({
        message: "Open this HarmonyOS live preview to use pointer input.",
      });
    }
    const accepted = yield* Queue.offer(
      activeInput.queue,
      `${input.phase} ${Math.round(input.x * 10000)} ${Math.round(input.y * 10000)}\n`,
    );
    if (!accepted)
      return yield* new HarmonyDeviceError({ message: "HarmonyOS pointer input is busy." });
  });

  const pendingForwards = new Map<string, Set<string>>();
  const removeForwards = Effect.fn("HarmonyVideoBackend.removeForwards")(function* (
    hdc: string,
    target: string,
    journal?: string,
  ) {
    const key = `${hdc}\0${target}`;
    const owned = pendingForwards.get(key) ?? new Set<string>();
    if (journal) {
      const recorded = yield* fs.readFileString(journal).pipe(Effect.orElseSucceed(() => ""));
      for (const entry of recorded.trim().split("\n")) if (entry) owned.add(entry);
    }
    if (owned.size === 0) return;
    pendingForwards.set(key, owned);
    const result = yield* runner
      .run({ command: hdc, args: ["fport", "ls"], timeout: "2 seconds" })
      .pipe(Effect.option);
    if (
      result._tag === "None" ||
      result.value.code !== 0 ||
      /^\s*\[Fail\]/im.test(result.value.stdout)
    )
      return;
    const existing = new Set(
      result.value.stdout.split("\n").flatMap((line) => {
        const [serial, local, remote, direction] = line.trim().split(/\s+/);
        return serial === target &&
          direction === "[Forward]" &&
          local &&
          remote &&
          /^tcp:\d{1,5}$/.test(local)
          ? [`${local} ${remote}`]
          : [];
      }),
    );
    yield* Effect.forEach(
      [...owned],
      (entry) =>
        Effect.gen(function* () {
          if (existing.has(entry)) {
            const [local, remote] = entry.split(" ");
            if (!local || !remote) return;
            const removed = yield* runner
              .run({
                command: hdc,
                args: ["-t", target, "fport", "rm", local, remote],
                timeout: "2 seconds",
              })
              .pipe(Effect.option);
            if (
              removed._tag === "None" ||
              removed.value.code !== 0 ||
              /^\s*\[Fail\]/im.test(removed.value.stdout)
            )
              return;
          }
          owned.delete(entry);
        }),
      { concurrency: 4, discard: true },
    );
    if (owned.size === 0) pendingForwards.delete(key);
  });

  const capture = (
    hdc: string,
    target: string,
    jar: string,
    fps: HarmonyPreviewFrameRate,
    view: LiveView | undefined,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        yield* removeForwards(hdc, target);
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "y3-hoscrcpy-" });
        const source = path.join(dir, "HarmonyVideo.java");
        const tracker = path.join(dir, "hdc");
        const journal = path.join(dir, "forwards");
        yield* fs.writeFileString(source, javaSource);
        yield* fs.writeFileString(tracker, hdcTracker);
        yield* fs.chmod(tracker, 0o700);
        // The SDK can leave forwards behind if capture startup or its normal teardown fails.
        yield* Effect.addFinalizer(() => removeForwards(hdc, target, journal).pipe(Effect.ignore));
        const child = yield* spawner.spawn(
          ChildProcess.make(
            javaPath,
            // HOScrcpy derives its skip interval against 120 Hz; the TV mirror delivers 60 Hz.
            [
              `-Djava.io.tmpdir=${dir}`,
              "-cp",
              jar,
              source,
              hdc,
              target,
              jar,
              tracker,
              String(fps * 2),
              ...(view?.viewId ? ["pointer"] : []),
            ],
            {
              cwd: dir,
              extendEnv: true,
              env: { Y3_HARMONY_HDC: hdc, Y3_HARMONY_TARGET: target, Y3_HARMONY_FORWARDS: journal },
              stdin: view?.viewId ? "pipe" : "ignore",
              stdout: "pipe",
              stderr: "ignore",
              forceKillAfter: "12 seconds",
            },
          ),
        );
        if (view?.viewId) {
          const queue = yield* Queue.dropping<string>(16);
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              activeInput = { view, queue };
            }),
            () =>
              Effect.sync(() => {
                activeInput = undefined;
              }),
          );
          yield* Stream.run(Stream.encodeText(Stream.fromQueue(queue)), child.stdin).pipe(
            Effect.ignore,
            Effect.ensuring(
              Effect.sync(() => {
                if (activeInput?.queue === queue) activeInput = undefined;
              }),
            ),
            Effect.forkScoped,
          );
        }
        return child.stdout.pipe(Stream.timeout("16 seconds"));
      }),
    );

  const open = (hdc: string, target: string, fps: HarmonyPreviewFrameRate, view?: LiveView) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (!jar || !(yield* available))
          return yield* new HarmonyDeviceError({ message: "HOScrcpy SDK is not configured." });
        // A profile change cancels the old HTTP reader before opening the next one.
        yield* captureSlot.takeScoped(1).pipe(
          Effect.timeoutOrElse({
            duration: "8 seconds",
            orElse: () =>
              Effect.fail(
                new HarmonyDeviceError({ message: "A HarmonyOS live preview is already open." }),
              ),
          }),
        );
        const attempt = capture(hdc, target, jar, fps, view);
        // The SDK can exit without frames when its device-side service is still recovering from HDC reconnect.
        return attempt.pipe(
          Stream.orElseIfEmpty(() =>
            Stream.unwrap(Effect.sleep("1 second").pipe(Effect.as(attempt))),
          ),
          Stream.orElseIfEmpty(() =>
            Stream.fail(
              new HarmonyDeviceError({
                message: "The HarmonyOS live preview did not receive video frames.",
              }),
            ),
          ),
        );
      }),
    ).pipe(
      Stream.mapError((error) =>
        error._tag === "HarmonyDeviceError"
          ? error
          : new HarmonyDeviceError({
              message:
                "Could not start HOScrcpy. Check that Java 17 or later and the configured SDK are available.",
            }),
      ),
    );

  return { available, open, pointer };
});
