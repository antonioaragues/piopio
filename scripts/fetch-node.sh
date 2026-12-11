#!/usr/bin/env bash
# Downloads the pinned Node runtime the app ships (arm64 only) and prints the path of its `node` binary.
# The checksums are pinned here: the archive's (nodejs.org's SHASUMS256.txt) when it's downloaded, and the extracted
# binary's and license's on every run, so neither a changed download nor a changed cache gets bundled.
#   scripts/fetch-node.sh   → .cache/node/node-v<version>-darwin-arm64/bin/node
set -euo pipefail
version=24.22.0
archive_sha256=75ddfb875bbd868ebe57536f4442225f54dd10f6d2178dd439de869a5c648dc3
node_sha256=b468fb9c67427c9d3aec07ee1105e63020923a631a9a2a00beb71a7ba3768bfd
license_sha256=5888dbb9a1d2b18f2c3e6c5f6af1b39de658372b402a0577b002777f14c62ace
root="$(cd "$(dirname "$0")/.." && pwd)"
name="node-v$version-darwin-arm64"
cache="$root/.cache/node"
dir="$cache/$name"
node="$dir/bin/node"

# verified <dir>: the extracted binary and license are the pinned ones.
verified() {
	[[ -x "$1/bin/node" && -f "$1/LICENSE" ]] &&
		printf '%s  %s\n%s  %s\n' "$node_sha256" "$1/bin/node" "$license_sha256" "$1/LICENSE" | shasum -a 256 -c --quiet - >/dev/null 2>&1
}

if ! verified "$dir"; then
	[[ -e "$dir" ]] && echo "fetch-node: $dir doesn't match the pinned checksums; fetching it again" >&2
	mkdir -p "$cache"
	# Everything goes to temporary names in the cache folder (same volume), then moves into place in one step.
	work="$(mktemp -d "$cache/.fetch.XXXXXX")"
	trap 'rm -rf "$work"' EXIT
	curl --proto '=https' --tlsv1.2 -fsSL "https://nodejs.org/dist/v$version/$name.tar.xz" -o "$work/$name.tar.xz"
	echo "$archive_sha256  $work/$name.tar.xz" | shasum -a 256 -c --quiet - ||
		{ echo "fetch-node: checksum mismatch for $name.tar.xz" >&2; exit 1; }
	tar -xJf "$work/$name.tar.xz" -C "$work" "$name/bin/node" "$name/LICENSE"
	verified "$work/$name" || { echo "fetch-node: checksum mismatch for $name/bin/node" >&2; exit 1; }
	rm -rf "$dir"
	mv "$work/$name" "$dir"
fi
echo "$node"
