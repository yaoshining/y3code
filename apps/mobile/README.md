# Y3 Code Mobile

> [!NOTE]
> Y3 Code Mobile is built from this repository. The upstream App Store and Google Play listings are for T3 Code, not Y3 Code.

## Quickstart

> [!NOTE]
> Uses native modules so using Expo Go is not supported. You need to use the Expo Dev Client.

This app has three variants:

- `development`: Expo dev client, installable side-by-side as `Y3 Code Dev`
- `preview`: persistent internal preview build, installable side-by-side as `Y3 Code Preview`
- `production`: store/release build as `Y3 Code`

Run commands from `apps/mobile`.

For remote access, pair directly over LAN or Tailscale, or use your own [Y3 Connect gateway](../../infra/y3-connect/README.md). No upstream cloud account or Expo project is required. When building with an independent hosted origin or EAS project, put public configuration in the repository-root `.env` or `.env.local`; see [`.env.example`](../../.env.example).

## Development

For simulator, emulator, or Android phone development, boot or connect a device, then install the
native client that matches this checkout before starting Metro:

```bash
vp run mobile:install ios [simulator-udid]
# Or: vp run mobile:install android [emulator-or-phone-serial]
vp run dev:client
```

The device argument can be omitted when exactly one device is booted or connected. The helper
compares this checkout's Expo fingerprint and the installed binary with its last install record,
and reuses a matching client. Otherwise it installs the build for that fingerprint from
`~/.cache/t3code/native-clients/artifacts`, then the shared task cache, and builds only when
neither has it. A build runs in the `Mobile Dev Client` workflow (Blacksmith runners with warm
Gradle and ccache state, and a macOS runner for iOS) when `gh` may dispatch workflows on
`pingdotgg/t3code` and HEAD is pushed; the helper waits for the client in the shared cache.
Otherwise, or when HEAD lacks your native edits or `T3_NATIVE_CLIENT_BUILD=local` is set, it builds
on this machine. Main's client is built there on every native change, so most checkouts hit. One
iOS simulator build serves every iPhone and iPad simulator, and one APK per ABI (x86_64 or
arm64-v8a) serves every emulator and phone of that ABI. Build output goes to the log file it prints
(`T3_NATIVE_CLIENT_VERBOSE=1` streams it instead). Builds are shared back when your task-cache login
(`bash infra/task-cache/install.sh`) can write. `T3_NATIVE_CLIENT_CACHE=read` skips the upload and
`off` skips the shared cache. Physical iPhones still use `vp run ios:dev`.

A machine that must never build native clients (one short on memory, or shared with other work)
can make this helper remote-only: create an empty `~/.config/t3-task-cache/remote-only` file, or set
`T3_NATIVE_CLIENT_BUILD=remote`. The file wins over `T3_NATIVE_CLIENT_BUILD=local`, and a file the
helper cannot check counts as present. It still uses installed clients, local and shared cache hits,
and Blacksmith builds (which need the task-cache login and a `gh` that may dispatch the workflow).
When those miss, it fails with the next steps instead of building here or on EAS. Running
`vp run android:dev`, `expo run`, or `./gradlew` directly is not affected.

`--session <name>` installs into an agent-device session opened elsewhere, such as a device pool
or a cloud simulator, instead of a local device: `vp run mobile:install android --session pool-1
--metro http://<this-machine>:8081`. Android defaults to x86_64. Use `--abi arm64-v8a` for ARM.
With a `ci-reader` login, the session host can download the client directly from the shared cache.
If that login is missing or the download fails, the helper resolves the client as for a local
install and sends it to the device. The writer token stays on the caller's machine.
Use `--prepare` to resolve the client before starting a device lease.

For a read-only decision, run `node ../../scripts/mobile-native-client.ts check <ios|android>
[device]`: exit 0 means compatible, 2 means an install is needed, and 1 means an operational error.
An externally installed client is unverified until the helper installs it once.

Start Metro for an already verified dev client:

```bash
vp run dev:client
```

Metro keeps its transform cache between ordinary starts. If the cache itself is causing stale or
invalid output, clear it for one development-client start:

```bash
vp run dev:client:reset
```

Run that reset once after installing or changing the Uniwind dependency patch. Cached transforms
can otherwise reference its previous pnpm package path. Ordinary Metro starts still keep the cache.

Component edits use Fast Refresh. See [mobile development lifecycle](../../docs/internals/13_mobile-development.md)
before changing runtime ownership or refresh behavior.

Build and run the local iOS dev client:

```bash
vp run ios:dev
```

After changing a native dependency patch, rerun CocoaPods before rebuilding an existing iOS
project. pnpm gives each patch hash a new package path; Pods can otherwise keep compiling the
previous directory.

For a project with its own configured signing identity and bundle identifier, build and install a
self-contained Release app without Metro:

```bash
vp run ios:release
```

### Personal Team (local signing, no App Store account)

Personal Team builds use a unique reverse-DNS bundle identifier you control. They omit widget and
share extensions, push notifications, native Sign in with Apple, associated domains, and explicit
upstream Keychain access groups. Select your own Personal Team inside Xcode; do not reuse the T3
Code application identifier, development team or provisioning profile.

For a self-contained Release build (does not require Metro), install the pinned workspace dependencies
and generate the native project from a clean checkout, then sign and run it in Xcode. From
`apps/mobile`:

```bash
EXPO_NO_DOTENV=1 EXPO_NO_GIT_STATUS=1 \
  APP_VARIANT=production \
  T3CODE_IOS_PERSONAL_TEAM=1 \
  T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.custom.y3code \
  T3CODE_MOBILE_UPDATES_ENABLED=0 \
  pnpm exec expo prebuild --clean --platform ios
open ios/Y3Code.xcworkspace
```

Replace the example identifier with a unique identifier you control. The generated native project
in `ios/` must be yours (the `--clean` option regenerates it). In Xcode, select the `Y3Code` target’s
Signing & Capabilities settings, enable automatic signing with your own Personal Team, select a
paired iPhone or iPad, and build/run the Release configuration. Enable
[Developer Mode](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device/)
on the device when requested. The personal provisioning profile must match the bundle ID,
certificate, capabilities and target device. LAN/Tailscale pairing remains available without an
upstream hosted account. Apple's
[Personal Team limits](https://developer.apple.com/help/account/basics/about-your-developer-account/)
include provisioning profiles expiring after seven days; rebuild and reinstall when required.

A device-architecture developer build can be compiled without signing to inspect its binary or
prepare it for later developer signing:

```bash
cd ios
xcodebuild -workspace Y3Code.xcworkspace -scheme Y3Code -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY= \
  DEVELOPMENT_TEAM= PROVISIONING_PROFILE_SPECIFIER= build
```

An unsigned `.app` or `.ipa` is **not directly installable**. Every required executable and nested
framework must be signed for the identifier and device using the developer's own provisioning
profile. The source/Xcode signing path above is recommended over arbitrary IPA re-signing. This
does not constitute App Store or TestFlight distribution, and real-device validation is still
required. The build tested with Xcode 27.3 targets iOS 18.0 or later.

When preparing an unsigned developer archive for sharing, do not build from a personal checkout.
Swift's file-path literals, native dependency metadata and Hermes bytecode may retain absolute
source paths even when debug symbols are stripped. Use a new, owner-only, predictable path derived
from the exact source commit (not a user's home directory or per-user temporary path). For example:

```bash
REV=replace-with-full-commit-sha # Substitute the exact revision.
ROOT="/private/tmp/y3code-ios-developer-$REV"
umask 077
mkdir "$ROOT" # Refuse to reuse any pre-existing directory.
mkdir "$ROOT/home" "$ROOT/tmp"
git clone https://github.com/yaoshining/y3code.git "$ROOT/repo"
git -C "$ROOT/repo" checkout --detach "$REV"
```

Install the pinned dependencies in that isolated checkout, then generate the Personal Team project
using only public build settings and no account credentials. For the native build, use the
commit-specific root for the temporary directory, isolated HOME, DerivedData and Swift Package
Manager clones (set `TMPDIR` and `HOME` to the directories above, and add
`-derivedDataPath "$ROOT/derived" -clonedSourcePackagesDirPath "$ROOT/spm"` to the Xcode command).
A non-personal, commit-specific path may still appear in compiled diagnostics; it is not a device
or account identifier. Public prebuilt dependencies can contain their own build paths.

Before sharing an archive, verify its exact source revision, bundle identifier, version, iOS-device
arm64 platform, JavaScript bundle, and absence of application code signature/provisioning profile.
Inspect the actual archive bytes for personal paths, private network endpoints and credentials;
do not publish if unexpected private content remains. Keep a SHA-256 checksum and provenance
alongside the file. Do not rewrite compiled binaries to conceal paths.

Build and run the local iOS preview app:

```bash
vp run ios:preview
```

Inspect the resolved Expo config for a variant:

```bash
vp run config:dev
vp run config:preview
```

Run static checks for mobile native code:

```bash
node ../../scripts/mobile-native-static-check.ts
```

The native lint task runs SwiftLint for Swift plus ktlint and detekt for Kotlin. Missing native tools are reported as warnings and skipped locally. CI installs the default toolset from `apps/mobile/Brewfile` before running the native checks.

## EAS Builds

Preview and production variants use Expo fingerprinting so OTA updates only reach binaries with matching native dependencies, config plugins, and patches. CI uses the `preview:dev` profile to reuse a compatible native build when possible.

The development variant uses `appVersion` to avoid recalculating the native fingerprint for each Metro launch manifest. `MOBILE_VERSION_POLICY` can override either default. If you distribute a custom Release build with the development identity and publish OTA updates to it, set `MOBILE_VERSION_POLICY=fingerprint` for both its build and updates. Changing the runtime policy requires a native rebuild for OTA matching; an existing dev client can still load local Metro bundles.

For preview or production EAS environments, set `T3CODE_CLERK_PUBLISHABLE_KEY`,
`T3CODE_CLERK_JWT_TEMPLATE`, and `T3CODE_RELAY_URL`
as EAS environment variables. Expo config maps the canonical values into the mobile build.

Create a PR preview dev-client build manually:

```bash
vp run eas:ios:preview:dev
```

Create a cloud dev-client build:

```bash
vp run eas:ios:dev
```

Create a persistent preview build:

```bash
vp run eas:ios:preview
```

Android equivalents:

```bash
vp run eas:android:dev
vp run eas:android:preview:dev
vp run eas:android:preview
```
