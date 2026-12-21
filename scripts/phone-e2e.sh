#!/usr/bin/env bash
# The iPhone app's client against a real Piopio Server and Mac engine on this machine (docs/spec/57), with a model
# that echoes. Extra arguments go to `swift test`.
set -euo pipefail
cd "$(dirname "$0")/.."
# Built first: the stage lasts a minute, and a first build takes longer.
scripts/swift-test.sh --filter "^$" "$@" >/dev/null
stage=$(mktemp -d)
(cd "${PIOPIO_ENGINE_DIR:-packages/engine}" && PIOPIO_PHONE_STAGE="$stage" npx vitest run test/phone-stage.test.ts >"$stage/log" 2>&1) &
trap 'echo stop >"$stage/do"; wait; rm -rf "$stage"' EXIT
for _ in $(seq 200); do [[ -f "$stage/ready.json" ]] && break; sleep 0.1; done
[[ -f "$stage/ready.json" ]] || { cat "$stage/log"; exit 1; }
PIOPIO_PHONE_STAGE="$stage" scripts/swift-test.sh --filter PiopioPhoneKitTests "$@"
