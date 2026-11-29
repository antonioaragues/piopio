#!/usr/bin/env bash
# Builds a distributable Piopio: Release app with the bundled engine → signed → DMG → notarized → appcast entry.
# See docs/releasing.md for the one-time setup.
#
#   scripts/release.sh <version>            e.g. scripts/release.sh 0.1.0
#
# Env (all optional; without them you get an ad-hoc signed DMG for local testing):
#   PIOPIO_SIGN_IDENTITY        "Developer ID Application: Name (TEAMID)"   (default "-": ad hoc)
#   PIOPIO_PROVISIONING_PROFILE Developer ID provisioning profile for app.piopio.Piopio (required with an identity)
#   PIOPIO_SECRETS_PROVISIONING_PROFILE  … for app.piopio.Piopio.secrets, the background engine's secrets helper
#   PIOPIO_NOTARY_PROFILE       notarytool keychain profile (xcrun notarytool store-credentials)
#   PIOPIO_BUILD                CFBundleVersion (default: commit count, so it always grows)
#   PIOPIO_FEED_URL             overrides SPARKLE_FEED_URL from project.yml
#   PIOPIO_SPARKLE_PUBLIC_KEY   overrides SPARKLE_PUBLIC_KEY from project.yml
#   PIOPIO_SPARKLE_KEY_FILE     EdDSA private key file (default: the key generate_keys put in the login keychain)
#   PIOPIO_DOWNLOAD_URL_PREFIX  where the DMGs are served, for the appcast (e.g. a GitHub release download URL)
#
# Output in apps/mac/App/build/release/: Piopio.app, Piopio-<version>.dmg, and updates/ (every DMG + appcast.xml).
set -euo pipefail
version="${1:?usage: scripts/release.sh <version>}"
root="$(cd "$(dirname "$0")/.." && pwd)"
app_dir="$root/apps/mac/App"
out="$app_dir/build/release"
identity="${PIOPIO_SIGN_IDENTITY:--}"
build="${PIOPIO_BUILD:-$(git -C "$root" rev-list --count HEAD)}"
if [[ -z "${DEVELOPER_DIR:-}" && "$(xcode-select -p)" == /Library/Developer/CommandLineTools && -d /Applications/Xcode.app ]]; then
	export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi
step() { printf '› %s\n' "$*"; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

step "building Piopio $version ($build)"
overrides=(MARKETING_VERSION="$version" CURRENT_PROJECT_VERSION="$build")
[[ -n "${PIOPIO_FEED_URL:-}" ]] && overrides+=(SPARKLE_FEED_URL="$PIOPIO_FEED_URL")
[[ -n "${PIOPIO_SPARKLE_PUBLIC_KEY:-}" ]] && overrides+=(SPARKLE_PUBLIC_KEY="$PIOPIO_SPARKLE_PUBLIC_KEY")
[[ -f "$app_dir/Signing.local.xcconfig" ]] && overrides+=(-allowProvisioningUpdates)
(cd "$app_dir" && xcodegen generate --quiet)
xcodebuild -project "$app_dir/Piopio.xcodeproj" -scheme Piopio -configuration Release -derivedDataPath "$app_dir/build" \
	-destination "generic/platform=macOS" -quiet -skipPackagePluginValidation build "${overrides[@]}" 2>&1 | { grep -v -e DVTPlugIn -e CoreSimulator -e CoreDevice -e '^Details:' || true; }
# pipefail: a failed build stops here rather than packaging whatever an earlier build left behind.
built="$app_dir/build/Build/Products/Release/Piopio.app"
[[ -x "$built/Contents/Helpers/node" ]] || { echo "release: the build has no bundled engine" >&2; exit 1; }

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
codesign --force --sign "$identity" ${PIOPIO_SIGN_IDENTITY:+--timestamp} "$dmg"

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
	cp "$dmg" "$out/updates/"
	appcast=("$app_dir/build/SourcePackages/artifacts/sparkle/Sparkle/bin/generate_appcast")
	[[ -n "${PIOPIO_SPARKLE_KEY_FILE:-}" ]] && appcast+=(--ed-key-file "$PIOPIO_SPARKLE_KEY_FILE")
	[[ -n "${PIOPIO_DOWNLOAD_URL_PREFIX:-}" ]] && appcast+=(--download-url-prefix "$PIOPIO_DOWNLOAD_URL_PREFIX")
	"${appcast[@]}" "$out/updates"
	echo "$out/updates/appcast.xml"
else
	step "skipping the appcast (no SUPublicEDKey in this build)"
fi
echo "$dmg"
