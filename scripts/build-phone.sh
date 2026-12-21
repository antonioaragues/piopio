#!/usr/bin/env bash
# Generates apps/ios/PiopioPhone.xcodeproj (XcodeGen) and builds Piopio for the iOS Simulator, signed only for this Mac (the Keychain needs a signature).
# The app is left in apps/ios/build/Build/Products/Debug-iphonesimulator/Piopio.app.
set -euo pipefail
cd "$(dirname "$0")/../apps/ios"
xcodegen generate --quiet
xcodebuild -project PiopioPhone.xcodeproj -scheme PiopioPhone -configuration Debug -destination 'generic/platform=iOS Simulator' \
	-derivedDataPath build ARCHS=arm64 CODE_SIGN_IDENTITY=- -quiet "$@" build
echo "$PWD/build/Build/Products/Debug-iphonesimulator/Piopio.app"
