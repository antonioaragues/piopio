#!/usr/bin/env bash
# Builds piopio-server's image (docs/spec/33): the engine bundled (scripts/bundle.mjs, without the Worker, which a
# server doesn't deploy), then packages/engine/server/Dockerfile around it, for both architectures.
#
#   scripts/server-image.sh [version] [tag]     needs Docker with buildx; pushes nothing
set -euo pipefail
version="${1:-dev}"
tag="${2:-piopio-server:$version}"
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$root"
corepack pnpm --filter @piopio/protocol --filter @piopio/runtime --filter @piopio/pi-extensions --filter @piopio/engine build
PIOPIO_BUNDLE_NO_WORKER=1 node packages/engine/scripts/bundle.mjs "$work/engine" "$version"
cp packages/engine/server/Dockerfile "$work/Dockerfile"
docker buildx build --platform linux/amd64,linux/arm64 -t "$tag" "$work"
echo "$tag"
