#!/usr/bin/env bash
# Builds Piopio.app (Debug by default): the TypeScript engine, the Xcode project (XcodeGen), and the app.
#   scripts/build-app.sh [Debug|Release]     → apps/mac/App/build/Build/Products/<config>/Piopio.app
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
config="${1:-Debug}"
# Use Xcode even when xcode-select still points at the Command Line Tools.
if [[ -z "${DEVELOPER_DIR:-}" && "$(xcode-select -p)" == /Library/Developer/CommandLineTools && -d /Applications/Xcode.app ]]; then
	export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer
fi
(cd "$root" && corepack pnpm -r build >/dev/null)
"$root/scripts/generate-project.sh"
cd "$root/apps/mac/App"
# A team (scripts/setup-signing.sh) lets Xcode make the certificate and provisioning profile it needs, and register
# this Mac in the developer account (a development profile lists the Macs it runs on).
signing=()
[[ -f Signing.local.xcconfig ]] && signing+=(-allowProvisioningUpdates -allowProvisioningDeviceRegistration)
# Packages come only from the committed pins (scripts/generate-project.sh), and their plugins and macros stay
# validated: none of the packages Piopio links runs a build plugin.
# A local build answers the test hooks (PIOPIO_DEMO_*, PIOPIO_FAUX…) even in Release, for scripts/app-smoke.sh; a
# Developer ID release (scripts/release.sh) never does (apps/mac/App/Piopio/DebugAutomation.swift `enabled`).
xcodebuild -project Piopio.xcodeproj -scheme Piopio -configuration "$config" -derivedDataPath build -quiet -onlyUsePackageVersionsFromResolvedFile -packageFingerprintPolicy strict ${signing[@]+"${signing[@]}"} build 'SWIFT_ACTIVE_COMPILATION_CONDITIONS=$(inherited) PIOPIO_AUTOMATION'
echo "$root/apps/mac/App/build/Build/Products/$config/Piopio.app"
