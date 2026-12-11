#!/usr/bin/env bash
# Generates apps/mac/App/Piopio.xcodeproj from project.yml (XcodeGen) and puts the committed package pins in it.
#
# apps/mac/App/Package.resolved pins Sparkle, SwiftTerm and what they depend on to exact git revisions. The build
# scripts pass -onlyUsePackageVersionsFromResolvedFile, so the build checks out those revisions, whatever the tags
# say now, and a package changed in project.yml without new pins fails to resolve.
#
#   scripts/generate-project.sh            generate, with the committed pins
#   scripts/generate-project.sh --verify   the same, after checking that each pin's version tag upstream still
#                                          names the pinned revision (scripts/release.sh runs this: a tag that
#                                          moved stops the release)
#   scripts/generate-project.sh --update   after changing a package in project.yml: generate, resolve the packages
#                                          afresh and write the new pins to apps/mac/App/Package.resolved; then
#                                          run --verify, review the diff and commit it
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
app_dir="$root/apps/mac/App"
pins="$app_dir/Package.resolved"
placed="$app_dir/Piopio.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved"
if [[ -z "${DEVELOPER_DIR:-}" && "$(xcode-select -p)" == /Library/Developer/CommandLineTools && -d /Applications/Xcode.app ]]; then
	export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi

if [[ "${1:-}" == --verify ]]; then
	pin() { plutil -extract "pins.$1.$2" raw -o - "$pins" 2>/dev/null; }
	for ((i = 0; ; i++)); do
		location="$(pin $i location)" || break
		version="$(pin $i state.version)" || { echo "generate-project: $location is pinned without a version" >&2; exit 1; }
		revision="$(pin $i state.revision)"
		# The tag is <version> or v<version>; an annotated tag's commit is its peeled (^{}) line.
		tagged="$(git ls-remote "$location" "refs/tags/$version" "refs/tags/$version^{}" "refs/tags/v$version" "refs/tags/v$version^{}" |
			awk '{ peeled = ($2 ~ /\^\{\}$/) } peeled || !found { commit = $1; found = 1 } peeled { exit } END { print commit }')"
		[[ "$tagged" == "$revision" ]] ||
			{ echo "generate-project: $location $version is tagged ${tagged:-nowhere} upstream, but pinned at $revision" >&2; exit 1; }
	done
	((i > 0)) || { echo "generate-project: no pins in $pins" >&2; exit 1; }
fi

(cd "$app_dir" && xcodegen generate --quiet)
mkdir -p "$(dirname "$placed")"
if [[ "${1:-}" == --update ]]; then
	rm -f "$placed"
	xcodebuild -project "$app_dir/Piopio.xcodeproj" -scheme Piopio -clonedSourcePackagesDirPath "$app_dir/build/SourcePackages" \
		-resolvePackageDependencies -quiet
	cp "$placed" "$pins"
	echo "generate-project: new pins in $pins; review them (git diff) before committing" >&2
else
	cp "$pins" "$placed"
fi
