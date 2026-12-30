#!/usr/bin/env bash
set -euo pipefail

[[ "$(git rev-parse HEAD)" == "$RELEASE_REVISION" ]]
remote="$(gh api "repos/$GITHUB_REPOSITORY/commits/$RELEASE_TAG" --jq '.sha')"
[[ "$remote" == "$RELEASE_REVISION" ]] || { echo "::error::Release tag moved during the build."; exit 1; }
(cd release-assets && sha256sum --strict --check SHA256SUMS)
expected="$(find release-assets -maxdepth 1 -type f -exec basename {} \; | sort)"

verify_release_assets() {
  local require_draft="$1" metadata_dir="$2" api_url release_json actual name source local_digest remote_digest
  api_url="$(gh release view "$RELEASE_TAG" --json apiUrl --jq .apiUrl)"
  release_json="$(gh api "$api_url")"
  jq -e --arg tag "$RELEASE_TAG" --argjson draft "$require_draft" \
    '.tag_name == $tag and .draft == $draft and (.prerelease | not) and all(.assets[]; .state == "uploaded")' \
    <<<"$release_json" >/dev/null
  actual="$(jq -r '.assets[].name' <<<"$release_json" | sort)"
  [[ "$actual" == "$expected" ]] || { echo "::error::Release does not have exactly the verified assets."; exit 1; }
  while IFS= read -r name; do
    source="release-assets/$name"
    # The two metadata files can contain the original staging timestamp on a
    # retry. Verify their actual downloaded bytes as well (never rewrite them).
    if [[ "$name" == version.json || "$name" == SHA256SUMS ]]; then
      source="$metadata_dir/$name"
    fi
    local_digest="sha256:$(sha256sum "$source" | cut -d ' ' -f1)"
    remote_digest="$(jq -r --arg name "$name" '.assets[] | select(.name == $name) | .digest' <<<"$release_json")"
    [[ "$local_digest" == "$remote_digest" ]] || { echo "::error::GitHub release asset digest mismatch: $name"; exit 1; }
  done <<<"$expected"
}

recover_public_release() {
  # Keep the recovery directory variable in scope for the EXIT trap.
  work="$(mktemp -d "$RUNNER_TEMP/y3-recovery.XXXXXX")"
  trap 'rm -rf "$work"' EXIT
  gh release download "$RELEASE_TAG" --pattern version.json --pattern SHA256SUMS --dir "$work"
  # A publish retry restages metadata with a new publishedAt. Compare all
  # other metadata (source revision, tag, assets, hashes, notes) byte-for-value.
  jq -e '.publishedAt | type == "string"' "$work/version.json" >/dev/null
  diff -u <(jq -cS 'del(.publishedAt)' release-assets/version.json) <(jq -cS 'del(.publishedAt)' "$work/version.json")
  {
    grep -v '  version\.json$' release-assets/SHA256SUMS
    (cd "$work" && sha256sum version.json)
  } | sort > "$work/expected-sums"
  diff -u "$work/expected-sums" <(sort "$work/SHA256SUMS")
  verify_release_assets false "$work"
  echo "Verified already-public latest release without replacing any assets."
}

# Refuse to move the official update feed backward. If the exact tag already
# became public on an earlier attempt, allow only read-only recovery.
if latest="$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq '.tag_name' 2>"$RUNNER_TEMP/latest-release.err")"; then
  if [[ "$latest" == "$RELEASE_TAG" ]]; then
    recover_public_release
    exit 0
  fi
  [[ "$latest" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::Unexpected latest release tag: $latest"; exit 1; }
  [[ "$(printf '%s\n' "$latest" "$RELEASE_TAG" | sort -V | tail -1)" == "$RELEASE_TAG" ]] || {
    echo "::error::Formal releases must advance monotonically."; exit 1;
  }
elif ! grep -Fq 'HTTP 404' "$RUNNER_TEMP/latest-release.err"; then
  cat "$RUNNER_TEMP/latest-release.err" >&2
  exit 1
fi

# Keep all assets out of the public updater feed until GitHub has accepted them.
# An existing public release is immutable from the point of view of this job.
if state="$(gh release view "$RELEASE_TAG" --json isDraft --jq .isDraft 2>/dev/null)"; then
  [[ "$state" == true ]] || { echo "::error::Release already published; do not replace its assets."; exit 1; }
else
  gh release create "$RELEASE_TAG" --verify-tag --draft --title "Y3 Code ${RELEASE_TAG#v}" --notes-file release-notes.md
fi
gh release upload "$RELEASE_TAG" release-assets/* --clobber
verify_release_assets true release-assets
gh release edit "$RELEASE_TAG" --draft=false --latest
gh release view "$RELEASE_TAG" --json isDraft,isPrerelease --jq '(.isDraft | not) and (.isPrerelease | not)' | grep -Fx true

