#!/usr/bin/env bash
# Builds a distributable Piopio: Release app with the bundled engine → signed → DMG → notarized → appcast entry, and
# with --publish, a GitHub release that installed copies update from. See docs/releasing.md.
#
#   scripts/release.sh <version>             e.g. scripts/release.sh 0.1.0
#   scripts/release.sh --publish <version>   the same, then the GitHub release v<version> (the update feed)
#
# Settings come from the environment, or from scripts/release.env (not committed) if it exists. Without them you get
# an ad hoc signed DMG for local testing, with no updates.
#   PIOPIO_SIGN_IDENTITY        "Developer ID Application: Name (TEAMID)"   (default "-": ad hoc)
#   PIOPIO_PROVISIONING_PROFILE Developer ID provisioning profile for app.piopio.Piopio (required with an identity)
#   PIOPIO_SECRETS_PROVISIONING_PROFILE  … for app.piopio.Piopio.secrets, the background engine's secrets helper
#   PIOPIO_NOTARY_PROFILE       notarytool keychain profile (xcrun notarytool store-credentials)
#   PIOPIO_BUILD                CFBundleVersion (default: commit count, so it always grows)
#   PIOPIO_FEED_URL             the appcast the app reads (default for a Developer ID build: the GitHub feed below)
#   PIOPIO_SPARKLE_PUBLIC_KEY   the EdDSA public key (default for a Developer ID build: Piopio's, below)
#   PIOPIO_SPARKLE_KEY_FILE     EdDSA private key file (default: the key generate_keys put in the login keychain)
#   PIOPIO_DOWNLOAD_URL_PREFIX  where the DMGs are served, for the appcast (default with --publish: the GitHub release)
#
# The release notes are the version's section of CHANGELOG.md ("## <version>"): an update needs one.
# Output in apps/mac/App/build/release/: Piopio.app, Piopio-<version>.dmg, and updates/ (every published DMG, the
# notes, deltas and appcast.xml: the feed's history). Without --publish it goes to build/release-local/ instead, so a
# test build never ends up in the feed.
set -euo pipefail
publish=0
[[ "${1:-}" == "--publish" ]] && { publish=1; shift; }
version="${1:?usage: scripts/release.sh [--publish] <version>}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "release: the version is three numbers, like 0.1.0" >&2; exit 1; }
root="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=/dev/null
[[ -f "$root/scripts/release.env" ]] && source "$root/scripts/release.env"
app_dir="$root/apps/mac/App"
out="$app_dir/build/release"
((publish)) || out="$app_dir/build/release-local"
identity="${PIOPIO_SIGN_IDENTITY:--}"
build="${PIOPIO_BUILD:-$(git -C "$root" rev-list --count HEAD)}"
if [[ -z "${DEVELOPER_DIR:-}" && "$(xcode-select -p)" == /Library/Developer/CommandLineTools && -d /Applications/Xcode.app ]]; then
	export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi
step() { printf '› %s\n' "$*"; }
fail() { echo "release: $*" >&2; exit 1; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Where installed copies look for updates: the newest GitHub release's appcast.xml (each release carries the whole
# feed). Only Developer ID builds get these by default, so an ad hoc test build never points at the real feed.
repo="antonioaragues/piopio"
if [[ "$identity" != "-" ]]; then
	: "${PIOPIO_FEED_URL:=https://github.com/$repo/releases/latest/download/appcast.xml}"
	: "${PIOPIO_SPARKLE_PUBLIC_KEY:=TktR8zzqKCRPt+w/kRxRM21amNxnKamgY8lL7UYs90Q=}"
fi

# The version's notes: its section of CHANGELOG.md, from "## <version>" to the next "## ".
notes="$work/notes.md"
awk -v v="$version" '
	/^## / { inside = ($2 == v); next }
	inside { print }
' "$root/CHANGELOG.md" | sed -e '/./,$!d' >"$notes"
[[ -s "$notes" ]] || [[ -z "${PIOPIO_SPARKLE_PUBLIC_KEY:-}" ]] || fail "CHANGELOG.md has no section \"## $version\": write what's new first"
# The appcast carries the section as written: the app reads its symbols, highlights and links for the Update chip's
# preview (docs/design/updates). GitHub's release page gets it for a browser: pictures from the tag, without the SF
# Symbol names and the piopio: links that only the app can open.
github_notes="$work/notes-github.md"
sed -E \
	-e "s#!\[([^]]*)\]\((docs/whats-new/[^)]*)\)#![\1](https://raw.githubusercontent.com/$repo/v$version/\2)#g" \
	-e 's/ ?\[[^]]*\]\(piopio:[^)]*\)//g' \
	-e 's/^- [A-Za-z0-9.]+ · \*\*/- **/' \
	"$notes" >"$github_notes"

if ((publish)); then
	[[ "$identity" != "-" ]] || fail "--publish needs a Developer ID (PIOPIO_SIGN_IDENTITY, scripts/release.env)"
	[[ -n "${PIOPIO_NOTARY_PROFILE:-}" ]] || fail "--publish needs notarization (PIOPIO_NOTARY_PROFILE)"
	security find-generic-password -s "Piopio release" -a google-agent-client-secret >/dev/null 2>&1 || [[ -n "${PIOPIO_GOOGLE_AGENT_CLIENT_SECRET:-}" ]] ||
		fail "no Google agent client secret in the keychain (docs/releasing.md §4)"
	gh auth status >/dev/null 2>&1 || fail "gh isn't signed in (gh auth login)"
	! gh release view "v$version" --repo "$repo" >/dev/null 2>&1 || fail "v$version is already released"
	# What's published is what's committed and pushed: the build is the working tree, the tag is HEAD.
	[[ -z "$(git -C "$root" status --porcelain -- apps packages scripts CHANGELOG.md ':!scripts/release.env')" ]] ||
		fail "uncommitted changes in apps, packages, scripts or CHANGELOG.md: commit them, or release from a clean checkout"
	git -C "$root" fetch --quiet origin main
	git -C "$root" merge-base --is-ancestor HEAD origin/main || fail "HEAD isn't on origin/main yet: push first"
	: "${PIOPIO_DOWNLOAD_URL_PREFIX:=https://github.com/$repo/releases/download/v$version/}"
fi

step "building Piopio $version ($build)"
overrides=(MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build")
[[ -n "${PIOPIO_FEED_URL:-}" ]] && overrides+=(SPARKLE_FEED_URL="$PIOPIO_FEED_URL")
[[ -n "${PIOPIO_SPARKLE_PUBLIC_KEY:-}" ]] && overrides+=(SPARKLE_PUBLIC_KEY="$PIOPIO_SPARKLE_PUBLIC_KEY")
[[ -f "$app_dir/Signing.local.xcconfig" ]] && overrides+=(-allowProvisioningUpdates)
# An ad hoc build is for testing updates on this Mac (docs/releasing.md): it answers the test hooks. A Developer ID
# build never does (apps/mac/App/Piopio/DebugAutomation.swift `enabled`).
[[ "$identity" == "-" ]] && overrides+=('SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) PIOPIO_AUTOMATION')
# Packages come only from the committed pins, checked against their tags upstream (scripts/generate-project.sh), and
# their plugins stay validated.
"$root/scripts/generate-project.sh" --verify
xcodebuild -project "$app_dir/Piopio.xcodeproj" -scheme Piopio -configuration Release -derivedDataPath "$app_dir/build" \
	-destination "generic/platform=macOS" -quiet -onlyUsePackageVersionsFromResolvedFile -packageFingerprintPolicy strict build "${overrides[@]}" 2>&1 | { grep -v -e DVTPlugIn -e CoreSimulator -e CoreDevice -e '^Details:' || true; }
# pipefail: a failed build stops here rather than packaging whatever an earlier build left behind.
built="$app_dir/build/Build/Products/Release/Piopio.app"
[[ -x "$built/Contents/Helpers/node" ]] || { echo "release: the build has no bundled engine" >&2; exit 1; }
# A Developer ID build must not answer the test hooks that approve requests and send prompts (DebugAutomation.swift
# `enabled`): they'd let any program that starts Piopio drive it. Their names would be in the binary if they were.
if [[ "$identity" != "-" ]] && strings "$built/Contents/MacOS/Piopio" | grep -qE 'PIOPIO_DEMO_(ALLOW|RESPOND|PROMPT)|PIOPIO_RECOVERY_REPORT'; then
	fail "the Release app has the test hooks in it (PIOPIO_AUTOMATION must not be set for a Developer ID build)"
fi

rm -rf "$out/Piopio.app"
mkdir -p "$out/updates"
ditto "$built" "$out/Piopio.app"
app="$out/Piopio.app"

# Inside out: nested code first, the app last. A Developer ID build gets the hardened runtime everywhere
# (notarization requires it). Ad hoc, only Node gets it: library validation would refuse to load the ad hoc
# Sparkle.framework (no Team ID), but Node's JIT entitlements still get exercised.
# A Developer ID build keeps secrets in the data protection keychain (no password prompts): the app gets its own
# keychain access group, which macOS honors only with a Developer ID provisioning profile for the app's bundle ID.
# Contents/Helpers/piopio-secrets.app, which reads secrets for a background engine with the app closed, gets the same
# group under its own bundle ID and profile; without that profile it gets no group, and such an engine waits for the app.
entitlements="$work/Piopio.entitlements"
cp "$app_dir/Piopio.entitlements" "$entitlements"
helper="$app/Contents/Helpers/piopio-secrets.app"
helper_entitlements="$work/piopio-secrets.entitlements"
plutil -create xml1 "$helper_entitlements"
rm -f "$app/Contents/embedded.provisionprofile" "$helper/Contents/embedded.provisionprofile"
# provision <bundle> <profile> <entitlements>: checks the profile is this team's for the bundle's ID, embeds it, and
# gives the bundle the app's keychain access group.
provision() {
	local id profile_app_id
	id="$team.$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist")"
	security cms -D -i "$2" >"$work/profile.plist"
	profile_app_id="$(/usr/libexec/PlistBuddy -c 'Print :Entitlements:com.apple.application-identifier' "$work/profile.plist")"
	[[ "$profile_app_id" == "$id" ]] || { echo "release: the profile $2 is for $profile_app_id, not $id" >&2; exit 1; }
	/usr/libexec/PlistBuddy -c "Add :com.apple.application-identifier string $id" \
		-c "Add :com.apple.developer.team-identifier string $team" \
		-c "Add :keychain-access-groups array" -c "Add :keychain-access-groups:0 string $group" "$3"
	cp "$2" "$1/Contents/embedded.provisionprofile"
}
if [[ "$identity" != "-" ]]; then
	profile="${PIOPIO_PROVISIONING_PROFILE:?release: a Developer ID build needs PIOPIO_PROVISIONING_PROFILE (docs/releasing.md)}"
	team="$(sed -nE 's/.*\(([A-Z0-9]{10})\)$/\1/p' <<<"$identity")"
	[[ -n "$team" ]] || { echo "release: PIOPIO_SIGN_IDENTITY should end in (TEAMID)" >&2; exit 1; }
	# The group is the app's (apps/mac/App/Keychain.entitlements for development builds).
	group="$team.$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")"
	provision "$app" "$profile" "$entitlements"
	if [[ -n "${PIOPIO_SECRETS_PROVISIONING_PROFILE:-}" ]]; then
		provision "$helper" "$PIOPIO_SECRETS_PROVISIONING_PROFILE" "$helper_entitlements"
	else
		echo "warning: no PIOPIO_SECRETS_PROVISIONING_PROFILE: with the app closed, the background engine can't read its secrets (docs/releasing.md)" >&2
	fi
fi

step "signing with ${identity/#-/ad hoc}"
flags=(--force --sign "$identity")
[[ "$identity" != "-" ]] && flags+=(--timestamp --options runtime)
sign() { codesign "${flags[@]}" "$@"; }
sign --options runtime --entitlements "$app_dir/Node.entitlements" "$app/Contents/Helpers/node"
sign "$app/Contents/MacOS/piopio-engine"
sign "$app/Contents/MacOS/piopio-fm"
sign --entitlements "$helper_entitlements" "$helper"
sparkle="$app/Contents/Frameworks/Sparkle.framework"
sign "$sparkle/Versions/B/XPCServices/Installer.xpc"
sign --preserve-metadata=entitlements "$sparkle/Versions/B/XPCServices/Downloader.xpc"
sign "$sparkle/Versions/B/Autoupdate"
sign "$sparkle/Versions/B/Updater.app"
sign "$sparkle"
sign --entitlements "$entitlements" "$app"
codesign --verify --deep --strict "$app"

step "making the DMG"
dmg="$out/Piopio-$version.dmg"
stage="$work/dmg"
mkdir "$stage"
ditto "$app" "$stage/Piopio.app"
ln -s /Applications "$stage/Applications"
rm -f "$dmg"
hdiutil create -quiet -volname "Piopio $version" -srcfolder "$stage" -fs HFS+ -format ULFO "$dmg"
# A secure timestamp only with a Developer ID: ad hoc (PIOPIO_SIGN_IDENTITY="-") has no certificate to stamp.
dmg_flags=(--force --sign "$identity")
[[ "$identity" != "-" ]] && dmg_flags+=(--timestamp)
codesign "${dmg_flags[@]}" "$dmg"

if [[ -n "${PIOPIO_NOTARY_PROFILE:-}" ]]; then
	[[ "$identity" != "-" ]] || { echo "release: notarization needs PIOPIO_SIGN_IDENTITY (a Developer ID)" >&2; exit 1; }
	step "notarizing (this takes a few minutes)"
	xcrun notarytool submit "$dmg" --keychain-profile "$PIOPIO_NOTARY_PROFILE" --wait
	xcrun stapler staple "$dmg"
	spctl --assess --type open --context context:primary-signature --verbose "$dmg"
else
	step "skipping notarization (PIOPIO_NOTARY_PROFILE not set)"
fi

public_key="$(/usr/libexec/PlistBuddy -c 'Print :SUPublicEDKey' "$app/Contents/Info.plist" 2>/dev/null || true)"
if [[ -n "$public_key" ]]; then
	step "updating the appcast"
	# The feed keeps its history: without a local appcast (another Mac, a cleaned build folder), start from the live one.
	if ((publish)) && [[ ! -f "$out/updates/appcast.xml" ]]; then
		curl -fsSL "$PIOPIO_FEED_URL" -o "$out/updates/appcast.xml" 2>/dev/null || rm -f "$out/updates/appcast.xml"
	fi
	cp "$dmg" "$out/updates/"
	cp "$notes" "$out/updates/Piopio-$version.md"
	touch "$work/before-appcast"
	appcast=("$app_dir/build/SourcePackages/artifacts/sparkle/Sparkle/bin/generate_appcast" --embed-release-notes)
	[[ -n "${PIOPIO_SPARKLE_KEY_FILE:-}" ]] && appcast+=(--ed-key-file "$PIOPIO_SPARKLE_KEY_FILE")
	[[ -n "${PIOPIO_DOWNLOAD_URL_PREFIX:-}" ]] && appcast+=(--download-url-prefix "$PIOPIO_DOWNLOAD_URL_PREFIX")
	"${appcast[@]}" "$out/updates"
	# generate_appcast puts every version's download under this run's prefix, but each DMG and each delta to it was
	# uploaded with its own version's release: point every item's downloads at that release's tag.
	perl -0pi -e 's{(<item>.*?</item>)}{my $i = $1; my ($v) = $i =~ m{<sparkle:shortVersionString>([^<]+)<}; $i =~ s{(/releases/download/)v[^/"]+/}{$1v$v/}g if defined $v; $i}gse' "$out/updates/appcast.xml"
	if ((publish)); then
		# Everything the public feed lists must be downloadable from GitHub (not a test build's localhost URL).
		strays="$(grep -o 'url="[^"]*"' "$out/updates/appcast.xml" | grep -v "url=\"https://github.com/$repo/" || true)"
		[[ -z "$strays" ]] || fail "the appcast lists downloads outside GitHub ($strays): clean $out/updates"
	fi
	echo "$out/updates/appcast.xml"
else
	step "skipping the appcast (no SUPublicEDKey in this build)"
fi

if ((publish)); then
	step "publishing v$version on GitHub"
	assets=("$dmg" "$out/updates/appcast.xml")
	# The deltas this run made, from earlier versions to this one.
	while IFS= read -r delta; do assets+=("$delta"); done < <(find "$out/updates" -maxdepth 1 -name '*.delta' -newer "$work/before-appcast")
	gh release create "v$version" "${assets[@]}" --repo "$repo" --target "$(git -C "$root" rev-parse HEAD)" \
		--title "Piopio $version" --notes-file "$github_notes"
	# The feed is live once GitHub serves this release's appcast as the latest.
	served="$(curl -fsSL "$PIOPIO_FEED_URL" | grep -c "<sparkle:shortVersionString>$version<" || true)"
	((served > 0)) || echo "warning: $PIOPIO_FEED_URL doesn't list $version yet; check that v$version is the latest release" >&2
fi
echo "$dmg"
