#!/usr/bin/env bash
set -euo pipefail

: "${T3CODE_ANDROID_PACKAGE:?Set the already released Y3 Android application ID}"
: "${Y3_ANDROID_VERSION_CODE_BASE:?Set a fixed baseline above existing Y3 builds}"
[[ "$T3CODE_ANDROID_PACKAGE" =~ ^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$ ]]
[[ "$Y3_ANDROID_VERSION_CODE_BASE" == 1000000000 ]] || { echo "::error::Unexpected fixed Y3 Android versionCode baseline."; exit 1; }
[[ "$T3CODE_ANDROID_PACKAGE" == io.github.yaoshining.y3code ]] || { echo "::error::Unexpected Y3 Android application ID."; exit 1; }
export Y3_ANDROID_VERSION_CODE
Y3_ANDROID_VERSION_CODE="$(node .github/scripts/y3-release.mjs android-version-code "$T3CODE_MOBILE_VERSION" "$Y3_ANDROID_VERSION_CODE_BASE")"

if [[ "${1:-}" == build ]]; then
  cd apps/mobile
  vp exec expo prebuild --clean --platform android --no-install
  cd android
  ./gradlew :app:assembleRelease --no-daemon
  exit
fi
[[ "${1:-}" == sign ]]
: "${Y3_ANDROID_CERT_SHA256:?Specify the verified certificate fingerprint of the Y3 APK}"
: "${Y3_ANDROID_KEYSTORE_BASE64:?Configure the existing Y3 Android signing key}"
: "${Y3_ANDROID_KEYSTORE_PASSWORD:?Missing Y3 Android keystore password}"
: "${Y3_ANDROID_KEY_ALIAS:?Missing Y3 Android signing alias}"
: "${Y3_ANDROID_KEY_PASSWORD:?Missing Y3 Android signing key password}"
[[ "$Y3_ANDROID_CERT_SHA256" =~ ^[a-fA-F0-9]{64}$ ]]
umask 077
work="$(mktemp -d "$RUNNER_TEMP/y3-android.XXXXXX")"
trap 'rm -rf "$work"' EXIT
printf '%s' "$Y3_ANDROID_KEYSTORE_BASE64" | base64 --decode > "$work/release.jks"
unset Y3_ANDROID_KEYSTORE_BASE64
apk_dir=apps/mobile/android/app/build/outputs/apk/release
[[ -s "$apk_dir/app-release.apk" ]]
build_tools="$(find "$ANDROID_HOME/build-tools" -mindepth 1 -maxdepth 1 -type d -print | sort -V | tail -1)"
[[ -x "$build_tools/apksigner" && -x "$build_tools/aapt" ]]
dest="$RUNNER_TEMP/y3-android-artifact"
mkdir -p "$dest"
apk="$work/Y3-Code-$T3CODE_MOBILE_VERSION-android.apk"
"$build_tools/apksigner" sign --ks "$work/release.jks" --ks-key-alias "$Y3_ANDROID_KEY_ALIAS" \
  --ks-pass env:Y3_ANDROID_KEYSTORE_PASSWORD --key-pass env:Y3_ANDROID_KEY_PASSWORD \
  --out "$apk" "$apk_dir/app-release.apk"
found="$("$build_tools/apksigner" verify --print-certs "$apk" | node .github/scripts/y3-release.mjs android-cert)"
[[ "${found,,}" == "${Y3_ANDROID_CERT_SHA256,,}" ]] || { echo "::error::Android signing certificate mismatch."; exit 1; }
package="$("$build_tools/aapt" dump badging "$apk" | sed -n '/^package: /p')"
[[ "$package" == *"name='$T3CODE_ANDROID_PACKAGE'"* && "$package" == *"versionCode='$Y3_ANDROID_VERSION_CODE'"* && "$package" == *"versionName='$T3CODE_MOBILE_VERSION'"* ]]
cp "$apk" "$dest/"
node -e 'const [version,revision,policy,fingerprint,code]=process.argv.slice(1); console.log(JSON.stringify({target:"android",version,revision,signingPolicy:policy,signing:{scheme:"android-release-keystore",osTrusted:false,certSha256:fingerprint,versionCode:Number(code)}}))' \
  "$T3CODE_MOBILE_VERSION" "$(git rev-parse HEAD)" "$RELEASE_SIGNING_POLICY" "$found" "$Y3_ANDROID_VERSION_CODE" > "$dest/BUILD.json"


