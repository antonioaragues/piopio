#!/usr/bin/env bash
# The two containers of docs/spec/56 FA-5, with Docker's own protections on. Needs Docker and the engine built.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; root="$(cd "$here/../../.." && pwd)"
image=node:22-bookworm; n="piopio-spike-$$"
clean() { docker rm -f "$n-workshop" >/dev/null 2>&1 || true; docker volume rm "$n-data" "$n-work" "$n-exec" "$n-proxy" >/dev/null 2>&1 || true; }
trap clean EXIT
docker run --rm -v "$n-data:/data" -v "$n-proxy:/run/proxy" "$image" sh -c 'chown 10001:10001 /data /run/proxy && chmod 700 /data'
# --init: something has to reap what commands leave behind.
# The workshop: no network, a read-only system, fewer capabilities than Docker's default. The filter's folder is read-only.
docker run -d --name "$n-workshop" --init --network none --read-only --tmpfs /tmp --security-opt no-new-privileges \
	--cap-drop ALL --cap-add CHOWN --cap-add SETUID --cap-add SETGID --cap-add KILL --cap-add DAC_OVERRIDE \
	--pids-limit 2048 -v "$n-work:/work" -v "$n-exec:/run/exec" -v "$n-proxy:/run/proxy:ro" \
	-v "$here/runner.mjs:/runner.mjs:ro" "$image" node /runner.mjs >/dev/null
docker run --rm --name "$n-engine" --user 10001:10001 -e ENGINE_KEY=s3cret-engine -e PIOPIO_HOME=/data -e HOME=/data \
	-v "$n-data:/data" -v "$n-exec:/run/exec" -v "$n-proxy:/run/proxy" -v "$root:/piopio:ro" -v "$here/engine.mjs:/engine.mjs:ro" "$image" node /engine.mjs \
	|| { docker logs "$n-workshop" 2>&1 | tail -20; exit 1; }
