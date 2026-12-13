#!/usr/bin/env bash
# Builds piopio-server's image (docs/spec/33): the engine bundled (scripts/bundle.mjs, without the Worker, which a
# server doesn't deploy), then packages/engine/server/Dockerfile around it, for both architectures.
#
#   scripts/server-image.sh [version] [tag...]     needs Docker with buildx
#
# Pushes nothing, unless PIOPIO_IMAGE_PUSH=1 (the publishing workflow, .github/workflows/server-image.yml): then every
# tag is pushed, both architectures in one manifest. Without a tag: piopio-server:<version>.
set -euo pipefail
version="${1:-dev}"
shift || true
tags=("$@")
((${#tags[@]})) || tags=("piopio-server:$version")
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$root"
corepack pnpm --filter @piopio/protocol --filter @piopio/runtime --filter @piopio/pi-extensions --filter @piopio/engine build
PIOPIO_BUNDLE_NO_WORKER=1 node packages/engine/scripts/bundle.mjs "$work/engine" "$version"
cp packages/engine/server/Dockerfile "$work/Dockerfile"
args=(--platform linux/amd64,linux/arm64)
for t in "${tags[@]}"; do args+=(-t "$t"); done
[[ "${PIOPIO_IMAGE_PUSH:-}" == 1 ]] && args+=(--push)
docker buildx build "${args[@]}" "$work"
printf '%s\n' "${tags[@]}"
