#!/usr/bin/env bash
# Checks that a release tag (v1.2.3) matches the version of the crates and of the desktop app.
# Usage: scripts/check-version.sh v1.2.3
set -euo pipefail
cd "$(dirname "$0")/.."
tag=${1:?usage: $0 <tag>}
want=${tag#v}
version_of() { awk -F'"' '/^version = "/ { print $2; exit }' "$1"; }
status=0
for manifest in Cargo.toml desktop/src-tauri/Cargo.toml; do
  have=$(version_of "$manifest")
  if [ "$have" != "$want" ]; then
    echo "$manifest has version $have, the tag $tag wants $want" >&2
    status=1
  fi
done
exit $status
