# Devices

Stream and interact with live iOS Simulators, Android Emulators, and physical Android devices right beside a thread, and let agents inspect and drive them via `device_*` tools and the `agent-device` CLI.

## Open a device

Open the right panel in a project thread and choose **Device** (first-time setup starts the device hub, checks iOS/Android tools, and asks whether agents may control devices).

- Start a stopped device or attach to a running one; open additional devices via **+ → Device**.
- Click, drag, and type directly on the live screen; use the toolbar for Home, Back, Recents, rotate, power off, **3D view** (and fold/unfold on foldables), **Tools**, or **Float device over chat**.
- **Tools drawer**: Inspect the foreground app, toggle dark mode, text size, accessibility overlays, mock location, app permissions, iOS VoiceOver / test push notifications, and Android orientation / network toggles.
- Closing a tab stops streaming without powering off the device. Turn off **Settings → Devices → Use devices** to stop helper processes.

## Host prerequisites

Devices run on the environment's server machine (or an SSH/Simlock device host):

- **iOS Simulators**: macOS with Xcode.
- **Android Emulators**: Android SDK Platform-Tools, Android Emulator, Command-line Tools (latest), an AVD created in Android Studio, and `ffmpeg` with `libx264` on `PATH` (or `SERVE_EMU_FFMPEG`). Set `ANDROID_HOME` for custom SDK paths.
- **Physical Android devices**: SDK Platform-Tools only (no `ffmpeg`). Enable **USB debugging** (and **USB debugging (Security settings)** on Xiaomi devices), or pair wirelessly via `adb pair <addr>:<pairing-port>` then `adb connect <addr>:<port>`.

Restart the environment server after installing SDK tools or changing `PATH` / `SERVE_EMU_FFMPEG`.

On macOS and Windows, Y3 Code requests the host GPU for smoother Android emulator graphics. If the emulator fails to start or shows a black screen, set `EXPO_DEVICE_HUB_EMULATOR_EXTRA_ARGS="-gpu auto"` on the host to restore automatic selection. Restart the environment server (for SSH devices, turn device support off and on), then power off and restart any running emulator.

## Test a HarmonyOS app on macOS

Install DevEco Studio with the HarmonyOS SDK. In the local Y3 Code desktop app, enable **Settings → Devices → Use devices** and open **Device** beside a project thread. HarmonyOS support does not require agent access or the iOS/Android streaming tools.

- **DevEco emulator**: Create a TV or another emulator in DevEco Studio's Device Manager. It appears as **Stopped** before boot. Choose **Start** in Y3 Code to boot it without opening a DevEco window. The device tab opens once its local HDC connection is ready. Use **Stop emulator** in the device list to shut it down.
- **Physical TV (including Huawei MateTV Pro)**: Authorize the TV for debugging and connect it to HDC in DevEco Studio over USB or the local network. Refresh devices in Y3 Code. The row shows the TV's name and is marked **Physical**. Y3 Code does not search the network for TVs or pair them for you.

Open **App controls** to install a signed, compatible `.hap` and start the app with its bundle and Ability names (for VidAll, `com.yao.vidall` and `EntryAbility`). You can read logs while the app is running and take a full-resolution screenshot.

Select **Open** beside a HarmonyOS device to connect in a device tab. On TVs, use **Wake screen** if the picture is dark or the TV is asleep. Use the remote buttons or focus the preview and use the arrow keys, Enter, and Backspace. If the app has not activated keyboard focus yet, use **Move keyboard focus** once. Switch between **Flat view** and **3D view** without reconnecting. Click or drag directly on the picture in either view. In screenshot preview, gestures are sent when you release the mouse, and the picture updates from a new screenshot. In 3D view, drag the frame, side, or back to rotate the shell. Hold **Option** to rotate by dragging on the screen instead, or use **Option** plus the arrow keys while the preview is focused. The shells are approximations, not exact device models. If **Auto-show floating preview** is enabled, closing the device tab moves the preview into the interactive mini player. Close the mini player to stop the preview.

Compatible physical TVs can optionally stream live video using the [HOScrcpy SDK](https://gitcode.com/OpenHarmonyToolkitsPlaza/HOScrcpy). Y3 Code does not include the SDK. Install Java 17 or later, obtain the SDK JAR separately, and save it as `~/Library/Application Support/Y3 Code/HOScrcpy/hosscrcpy-1.0.15-beta.jar`, or set `T3_HOSCRCPY_JAR` to the JAR’s absolute path. Restart the desktop app. In the device tab, choose 15, 30, or 60 fps. The default is 60 fps, but the actual rate depends on the device. Starting live preview may wake the TV if it is still connected to HDC. Unconfigured or unsupported targets, including DevEco emulators, use periodic screenshots instead.

Y3 Code looks for Emulator and HDC bundled with DevEco Studio in `/Applications` and `~/Applications`. For a different installation, set `T3_DEVECO_EMULATOR` and/or `T3_DEVECO_HDC` to the absolute paths of their executables before launching Y3 Code.

Y3 Code automatically lists TVs that are already connected to HDC. If the TV is missing, select **Connect TV** and enter the IPv4 address and port shown in its wireless debugging settings (for example, `192.168.1.20:5555`). Y3 Code remembers identified LAN TVs across restarts without connecting to them automatically. If a previously identified LAN TV goes offline, try **Reconnect** beside it. If that does not work, choose **Restart local HDC** and confirm. This briefly disconnects all local HarmonyOS devices and emulators, including active DevEco Studio debugging sessions. After restarting the shared service, Y3 Code reconnects the selected or only remembered LAN TV and retries once if it does not connect on the first attempt.

HarmonyOS support is local to the macOS desktop app. Y3 Code does not start emulators automatically. Agent control and control from another Y3 Code client are not supported.

## Agents and devices

Enable **Settings → Devices → Agents can use devices** so agents can drive devices through `agent-device` (restart existing agent sessions after enabling). First iOS tap builds a small test runner once per server (~2 minutes).

When an agent opens a device, it floats over chat by default (disable **Settings → Browser → Auto-show floating preview** to open in the right panel instead). On mobile, tap the device button above the composer to watch and interact.

## Remote connections

Device video streams through the environment server (works over LAN, Tailscale, and T3 Connect). Live video requires HTTPS or `localhost`—plain HTTP remote origins fall back to still images on iOS and disable video on Android (except Expo Simulators).

## SSH device hosts

Use simulators/emulators on another macOS or Linux machine (e.g., a Mac build host from Linux/Windows):

1. Open **Settings → Devices → Add source → Machine over SSH** and enter an SSH alias or `user@host` (uses the environment server's SSH config/keys; no password prompts).
2. Run **Test connection** to verify SSH, Node.js 22.12+, npm, and SDK tools (Android on SSH hosts requires full SDK tools + `ffmpeg` for emulators).
3. First listing installs pinned device helpers on the SSH host.

> Note: Remote simulators cannot reach `localhost` dev servers (like Metro) on your main host without port forwarding or a reachable network address.

## Simlock hosts

Connect to a [Simlock](https://incubator.callstack.com/simlock/) device pool (requires Simlock 0.9.0 or later with `capabilities.stream.enabled` and `capabilities.input.enabled`):

1. Enable **Settings → Devices → Use devices**.
2. Choose **Add source → Simlock pool** with an agent token (`simlock --gateway token create --role agent`) and an HTTPS gateway URL, such as one from Tailscale Serve (give each T3 server its own token; treat it like worker shell access). Agents' `agent-device` commands refuse to send the token over plain HTTP to another machine.
3. Closing a device with **Return device to the pool** releases the lease; simulators and emulators are wiped. Toolbar tools/rotation/screenshots are unavailable in the UI (agents can still invoke them via `device_open`).

### Enrolled phones and tablets

The enrolled phones and tablets that are ready on a connected, undrained worker appear in the list next to its simulators and emulators, marked **Physical**, one entry per model and OS version. Worker setup is covered in Simlock's [Use a real phone](https://incubator.callstack.com/simlock/docs/using-devices/agent-device#use-a-real-phone).

- A phone is not wiped when its lease ends. Simlock removes apps that weren't on the phone when it was enrolled, except App Store and TestFlight apps on an iPhone; settings, files, accounts, keychain items, and the data of every other app stay for whoever leases it next.
- A leased phone has no stop button in the device list. Open it and choose **Return device to the pool**.
- An iPhone's screen needs iOS 27 or later and a worker on Xcode 27 or later, and it takes no clicks or typing from the panel. Agents can still drive it.

## Device tool updates

The T3 server manages device hub and `agent-device` versions automatically on itself and SSH hosts. Check versions in **Settings → Devices → Check versions**; update the remote T3 server to receive newer device tools.
