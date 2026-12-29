#!/usr/bin/env bash
set -euo pipefail

[[ "$(git rev-parse HEAD)" == "$RELEASE_REVISION" ]]
remote="$(gh api "repos/$GITHUB_REPOSITORY/commits/$RELEASE_TAG" --jq '.sha')"
[[ "$remote" == "$RELEASE_REVISION" ]] || { echo "::error::Release tag moved during the build."; exit 1; }
(cd release-assets && sha256sum --strict --check SHA256SUMS)

# Refuse to move the official update feed backward. GitHub can report 404
# before the first release, but all other API failures must stop publishing.
if latest="$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq '.tag_name' 2>"$RUNNER_TEMP/latest-release.err")"; then
  [[ "$latest" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::Unexpected latest release tag: $latest"; exit 1; }
  [[ "$latest" != "$RELEASE_TAG" && "$(printf '%s\n' "$latest" "$RELEASE_TAG" | sort -V | tail -1)" == "$RELEASE_TAG" ]] || {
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
expected="$(find release-assets -maxdepth 1 -type f -printf '%f\n' | sort)"
draft_url="$(gh release view "$RELEASE_TAG" --json apiUrl --jq .apiUrl)"
release_json="$(gh api "$draft_url")"
jq -e '.draft and (.prerelease | not) and all(.assets[]; .state == "uploaded")' <<<"$release_json" >/dev/null
actual="$(jq -r '.assets[].name' <<<"$release_json" | sort)"
[[ "$actual" == "$expected" ]] || { echo "::error::Draft does not have exactly the verified assets."; exit 1; }
while IFS= read -r name; do
  local_digest="sha256:$(sha256sum "release-assets/$name" | cut -d ' ' -f1)"
  remote_digest="$(jq -r --arg name "$name" '.assets[] | select(.name == $name) | .digest' <<<"$release_json")"
  [[ "$local_digest" == "$remote_digest" ]] || { echo "::error::GitHub release asset digest mismatch: $name"; exit 1; }
done <<<"$expected"
gh release edit "$RELEASE_TAG" --draft=false --latest
gh release view "$RELEASE_TAG" --json isDraft,isPrerelease --jq '(.isDraft | not) and (.isPrerelease | not)' | grep -Fx true

