#!/usr/bin/env bash
# The coordinator's replay (docs/spec/61 §8) against a real model: asks for an OpenRouter key without echoing it (or uses
# OPENROUTER_API_KEY if it's set) and runs packages/engine/test/coordinator-replay.test.ts, which prints the summary.
#   scripts/coordinator-replay.sh [model,model…]   default: the default chat model
set -euo pipefail
cd "$(dirname "$0")/../packages/engine"
[ -f test/replay/coordinator.json ] || { echo "No set: write test/replay/coordinator.json first (its shape is in the test)."; exit 1; }
if [ -z "${OPENROUTER_API_KEY:-}" ]; then
	read -rsp "OpenRouter key: " OPENROUTER_API_KEY
	echo
fi
[ -n "$OPENROUTER_API_KEY" ] || { echo "No key: nothing ran."; exit 1; }
export OPENROUTER_API_KEY PIOPIO_REPLAY=coordinator
[ -n "${1:-}" ] && export PIOPIO_REPLAY_MODELS="$1"
npx vitest run test/coordinator-replay.test.ts
