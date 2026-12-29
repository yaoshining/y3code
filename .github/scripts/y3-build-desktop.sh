#!/usr/bin/env bash
set -euo pipefail

require() {
  local key
  for key in "$@"; do
    if [[ -z "${!key:-}" ]]; then
      printf '::error::Missing release credential %s for %s.\n' "$key" "$TARGET"
      exit 1
    fi
  done
}

tmp="$RUNNER_TEMP"
if [[ "$PLATFORM" == win ]]; then
  tmp="$(cygpath -u "$RUNNER_TEMP")"
  export T3CODE_DESKTOP_KEEP_STAGE=true Y3CODE_WINDOWS_SKIP_PREPARED_CACHE=true
  export PATH="$HOME/.vite-plus/bin:$PWD/node_modules/.bin:$PATH"
  # Python used by native Windows node-gyp must be an actual Windows path,
  # not Git Bash's /c/... representation or a Microsoft Store alias.
  : "${PYTHON:?Resolve native Windows Python in the preceding PowerShell step}"
  export npm_config_python="$PYTHON"
fi
output="$tmp/y3-desktop-package"
dest="$tmp/y3-desktop-artifact"
args=(--platform "$PLATFORM" --target "$PACKAGE_FORMAT" --arch "$ARCH" --build-version "$VERSION" --output-dir "$output")
export T3CODE_DESKTOP_UPDATE_REPOSITORY=yaoshining/y3code

umask 077
cleanup() { rm -f "$tmp/y3-notary-key.p8" "$tmp/y3-macos.provisionprofile"; }
trap cleanup EXIT
case "$PLATFORM" in
  mac)
    require CSC_LINK CSC_KEY_PASSWORD APPLE_API_KEY_CONTENT APPLE_API_KEY_ID APPLE_API_ISSUER T3CODE_APPLE_TEAM_ID MACOS_PROVISIONING_PROFILE T3CODE_CLERK_PASSKEY_RP_DOMAINS
    printf '%s' "$APPLE_API_KEY_CONTENT" > "$tmp/y3-notary-key.p8"
    export APPLE_API_KEY="$tmp/y3-notary-key.p8"
    printf '%s' "$MACOS_PROVISIONING_PROFILE" | base64 -D > "$tmp/y3-macos.provisionprofile"
    export T3CODE_MACOS_PROVISIONING_PROFILE="$tmp/y3-macos.provisionprofile"
    security cms -D -i "$T3CODE_MACOS_PROVISIONING_PROFILE" >/dev/null
    unset APPLE_API_KEY_CONTENT MACOS_PROVISIONING_PROFILE
    args+=(--signed)
    ;;
  win)
    require AZURE_TENANT_ID AZURE_CLIENT_ID AZURE_CLIENT_SECRET AZURE_TRUSTED_SIGNING_ENDPOINT AZURE_TRUSTED_SIGNING_ACCOUNT_NAME AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME AZURE_TRUSTED_SIGNING_PUBLISHER_NAME
    args+=(--signed)
    ;;
  linux) ;;
  *) exit 1 ;;
esac

vp run dist:desktop:artifact "${args[@]}"

mkdir -p "$dest"
shopt -s nullglob
case "$PLATFORM" in
  mac) installers=("$output"/*.dmg);;
  win) installers=("$output"/*.exe);;
  linux) installers=("$output"/*.AppImage);;
esac
[[ "${#installers[@]}" == 1 && -s "${installers[0]}" ]] || { echo "::error::Missing or duplicate installer for $TARGET"; exit 1; }
for asset in "$output"/*.{dmg,zip,AppImage,deb,exe,blockmap} "$output"/latest*.yml; do
  name="${asset##*/}"
  case "$PLATFORM/$ARCH/$name" in
    mac/x64/latest-mac.yml) name=latest-mac-x64.yml ;;
    win/*/latest.yml) name="latest-win-$ARCH.yml" ;;
  esac
  cp "$asset" "$dest/$name"
done
revision="$(git rev-parse HEAD)"
printf '{"target":"%s","version":"%s","revision":"%s"}\n' "$TARGET" "$VERSION" "$revision" > "$dest/BUILD.json"

