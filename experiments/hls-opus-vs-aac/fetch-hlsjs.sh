#!/usr/bin/env bash
# Download the pinned hls.js build into ./vendor (not committed).
# Version 1.7.4 = "latest" dist-tag on https://registry.npmjs.org/hls.js (checked 2026-11-25).
set -euo pipefail
VERSION=1.7.4
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

curl -sSfL "https://registry.npmjs.org/hls.js/-/hls.js-${VERSION}.tgz" -o "$WORK/hls.tgz"
tar -xzf "$WORK/hls.tgz" -C "$WORK"
mkdir -p "$HERE/vendor"
cp "$WORK/package/dist/hls.min.js" "$HERE/vendor/hls.min.js"
echo "hls.js ${VERSION} -> $HERE/vendor/hls.min.js"
