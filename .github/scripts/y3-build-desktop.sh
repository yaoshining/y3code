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
case "$RELEASE_SIGNING_POLICY" in oss|trusted) ;; *) exit 1 ;; esac
verify_work=""
mount_path=""
cleanup() {
  if [[ -n "$mount_path" ]]; then hdiutil detach "$mount_path" -quiet || true; fi
  if [[ -n "$verify_work" ]]; then rm -rf "$verify_work"; fi
  rm -f "$tmp/y3-notary-key.p8" "$tmp/y3-macos.provisionprofile"
}
trap cleanup EXIT
case "$PLATFORM" in
  mac)
    if [[ "$RELEASE_SIGNING_POLICY" == oss ]]; then
      # The native afterPack hook ad-hoc signs and seals the complete app.
      export CSC_IDENTITY_AUTO_DISCOVERY=false
    else
      require CSC_LINK CSC_KEY_PASSWORD APPLE_API_KEY_CONTENT APPLE_API_KEY_ID APPLE_API_ISSUER T3CODE_APPLE_TEAM_ID MACOS_PROVISIONING_PROFILE T3CODE_CLERK_PASSKEY_RP_DOMAINS
      printf '%s' "$APPLE_API_KEY_CONTENT" > "$tmp/y3-notary-key.p8"
      export APPLE_API_KEY="$tmp/y3-notary-key.p8"
      printf '%s' "$MACOS_PROVISIONING_PROFILE" | base64 -D > "$tmp/y3-macos.provisionprofile"
      export T3CODE_MACOS_PROVISIONING_PROFILE="$tmp/y3-macos.provisionprofile"
      security cms -D -i "$T3CODE_MACOS_PROVISIONING_PROFILE" >/dev/null
      unset APPLE_API_KEY_CONTENT MACOS_PROVISIONING_PROFILE
      args+=(--signed)
    fi
    ;;
  win)
    if [[ "$RELEASE_SIGNING_POLICY" == oss ]]; then
      require Y3_WINDOWS_CERT_SHA256 Y3_WINDOWS_SIGNER_THUMBPRINT Y3_WINDOWS_SIGNTOOL
      export Y3CODE_WINDOWS_LOCAL_SIGNING=true
    else
      require AZURE_TENANT_ID AZURE_CLIENT_ID AZURE_CLIENT_SECRET AZURE_TRUSTED_SIGNING_ENDPOINT AZURE_TRUSTED_SIGNING_ACCOUNT_NAME AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME AZURE_TRUSTED_SIGNING_PUBLISHER_NAME
      args+=(--signed)
    fi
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
# Verify the actual installer and the matching macOS update ZIP before
# reporting a signing scheme; never infer trust from build options alone.
certificate=""
case "$PLATFORM" in
  mac)
    verify_work="$(mktemp -d "$tmp/y3-verify-mac.XXXXXX")"
    mount_path="$verify_work/mount"
    mkdir "$mount_path" "$verify_work/zip"
    hdiutil attach -readonly -nobrowse -quiet -mountpoint "$mount_path" "$output/"*.dmg
    verify_mac_app() {
      local app="$1" info
      [[ -d "$app" ]]
      /usr/bin/codesign --verify --deep --strict "$app"
      info="$(/usr/bin/codesign -d --verbose=4 "$app" 2>&1)"
      if [[ "$RELEASE_SIGNING_POLICY" == oss ]]; then
        grep -Fxq 'Signature=adhoc' <<<"$info"
        if grep -q '^Authority=Developer ID' <<<"$info"; then return 1; fi
      else
        grep -Fq 'Authority=Developer ID Application:' <<<"$info"
        grep -Fxq "TeamIdentifier=$T3CODE_APPLE_TEAM_ID" <<<"$info"
        xcrun stapler validate "$app"
      fi
    }
    verify_mac_app "$mount_path/Y3 Code.app"
    hdiutil detach "$mount_path" -quiet
    mount_path=""
    zips=("$output"/*.zip)
    [[ "${#zips[@]}" == 1 && -s "${zips[0]}" ]]
    ditto -x -k "${zips[0]}" "$verify_work/zip"
    verify_mac_app "$verify_work/zip/Y3 Code.app"
    if [[ "$RELEASE_SIGNING_POLICY" == oss ]]; then signing_scheme=macos-ad-hoc; trusted=false; notarized=false
    else signing_scheme=macos-developer-id; trusted=true; notarized=true; fi
    ;;
  win)
    native_installer="$(cygpath -w "${installers[0]}")"
    if [[ "$RELEASE_SIGNING_POLICY" == oss ]]; then
      certificate="$(MSYS2_ARG_CONV_EXCL='*' pwsh -NoProfile -NonInteractive -File "$(cygpath -w "$PWD/.github/scripts/y3-windows-local-sign.ps1")" -Action Verify -PePath "$native_installer" | tr -d '\r')"
      signing_scheme=windows-self-signed
      trusted=false
    else
      signing_scheme=windows-trusted-signing
      trusted=true
      # Trusted mode requires actual OS trust and configured publisher identity.
      export Y3_VERIFY_WINDOWS_EXE="$native_installer"
      certificate="$(pwsh -NoProfile -NonInteractive -Command '$sig=Get-AuthenticodeSignature -LiteralPath $env:Y3_VERIFY_WINDOWS_EXE; if ($sig.Status -ne "Valid") {throw "Invalid installer signature"}; if ($env:RELEASE_SIGNING_POLICY -eq "trusted" -and $sig.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName,$false) -ne $env:AZURE_TRUSTED_SIGNING_PUBLISHER_NAME) {throw "Unrecognized trusted publisher"}; $sig.SignerCertificate.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256).ToLowerInvariant()' | tr -d '\r')"
    fi
    [[ "$certificate" =~ ^[a-f0-9]{64}$ ]]
    if [[ "$RELEASE_SIGNING_POLICY" == oss ]]; then [[ "$certificate" == "$(tr '[:upper:]' '[:lower:]' <<<"$Y3_WINDOWS_CERT_SHA256")" ]]; fi
    notarized=false
    ;;
  linux)
    signing_scheme=linux-no-platform-signature
    trusted=false
    notarized=false
    ;;
esac
for asset in "$output"/*.{dmg,zip,AppImage,deb,exe,blockmap} "$output"/latest*.yml; do
  name="${asset##*/}"
  case "$PLATFORM/$ARCH/$name" in
    mac/x64/latest-mac.yml) name=latest-mac-x64.yml ;;
    win/*/latest.yml) name="latest-win-$ARCH.yml" ;;
  esac
  cp "$asset" "$dest/$name"
done
revision="$(git rev-parse HEAD)"
node -e 'const [target,version,revision,signingPolicy,scheme,trusted,notarized,certSha256]=process.argv.slice(1);console.log(JSON.stringify({target,version,revision,signingPolicy,signing:{scheme,osTrusted:trusted==="true",...(target.startsWith("mac-")?{notarized:notarized==="true"}:{}),...(certSha256?{certSha256}:{})}}))' \
  "$TARGET" "$VERSION" "$revision" "$RELEASE_SIGNING_POLICY" "$signing_scheme" "$trusted" "$notarized" "$certificate" > "$dest/BUILD.json"

