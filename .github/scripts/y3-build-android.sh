#!/usr/bin/env bash
set -euo pipefail

: "${T3CODE_ANDROID_PACKAGE:?Set the already released Y3 Android application ID}"
: "${Y3_ANDROID_VERSION_CODE_BASE:?Set a fixed baseline above existing Y3 builds}"
: "${Y3_ANDROID_CERT_SHA256:?Specify the verified certificate fingerprint of the Y3 APK}"
: "${Y3_ANDROID_KEYSTORE_BASE64:?Configure the existing Y3 Android signing key}"
: "${Y3_ANDROID_KEYSTORE_PASSWORD:?Missing Y3 Android keystore password}"
: "${Y3_ANDROID_KEY_ALIAS:?Missing Y3 Android signing alias}"
: "${Y3_ANDROID_KEY_PASSWORD:?Missing Y3 Android signing key password}"
[[ "$T3CODE_ANDROID_PACKAGE" =~ ^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$ ]]
[[ "$T3CODE_ANDROID_PACKAGE" != com.t3tools.* ]] || { echo "::error::Do not distribute under the upstream T3 application ID."; exit 1; }
[[ "$Y3_ANDROID_CERT_SHA256" =~ ^[a-fA-F0-9]{64}$ ]]
export Y3_ANDROID_VERSION_CODE
Y3_ANDROID_VERSION_CODE="$(node .github/scripts/y3-release.mjs android-version-code "$T3CODE_MOBILE_VERSION" "$Y3_ANDROID_VERSION_CODE_BASE")"

umask 077
work="$(mktemp -d "$RUNNER_TEMP/y3-android.XXXXXX")"
trap 'rm -rf "$work"' EXIT
printf '%s' "$Y3_ANDROID_KEYSTORE_BASE64" | base64 --decode > "$work/release.jks"
unset Y3_ANDROID_KEYSTORE_BASE64
(
  # Keep signing passwords out of Expo/Gradle and their dependency hooks.
  unset Y3_ANDROID_KEYSTORE_PASSWORD Y3_ANDROID_KEY_ALIAS Y3_ANDROID_KEY_PASSWORD
  cd apps/mobile
  vp exec expo prebuild --clean --platform android --no-install
  cd android
  ./gradlew :app:assembleRelease --no-daemon
)
apk_dir=apps/mobile/android/app/build/outputs/apk/release
[[ -s "$apk_dir/app-release.apk" ]]
build_tools="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d -print | sort -V | tail -1)"
[[ -x "$build_tools/apksigner" && -x "$build_tools/aapt" ]]
dest="$RUNNER_TEMP/y3-android-artifact"
mkdir -p "$dest"
apk="$dest/Y3-Code-$T3CODE_MOBILE_VERSION-android.apk"
"$build_tools/apksigner" sign --ks "$work/release.jks" --ks-key-alias "$Y3_ANDROID_KEY_ALIAS" \
  --ks-pass env:Y3_ANDROID_KEYSTORE_PASSWORD --key-pass env:Y3_ANDROID_KEY_PASSWORD \
  --out "$apk" "$apk_dir/app-release.apk"
found="$("$build_tools/apksigner" verify --print-certs "$apk" | sed -n 's/^Signer #1 certificate SHA-256 digest: //p')"
[[ "${found,,}" == "${Y3_ANDROID_CERT_SHA256,,}" ]] || { echo "::error::Android signing certificate mismatch."; exit 1; }
package="$("$build_tools/aapt" dump badging "$apk" | sed -n '/^package: /p')"
[[ "$package" == *"name='$T3CODE_ANDROID_PACKAGE'"* && "$package" == *"versionCode='$Y3_ANDROID_VERSION_CODE'"* && "$package" == *"versionName='$T3CODE_MOBILE_VERSION'"* ]]
printf '{"target":"android","version":"%s","revision":"%s"}\n' "$T3CODE_MOBILE_VERSION" "$(git rev-parse HEAD)" > "$dest/BUILD.json"

