#!/bin/zsh
# U0b (macOS 27.3): System & App Protection Override can only list apps with a bundle id, so the fixture runs as
# Fixture.app (app.piopio.fixture), ad-hoc signed. Builds it, wraps it in apps/mac/.build/Fixture.app and opens it.
set -euo pipefail
cd "${0:A:h}/../../../apps/mac"
swift build --product ComputerUseFixture >/dev/null
app=.build/Fixture.app
rm -rf "${app:?}"
mkdir -p "$app/Contents/MacOS"
cp .build/debug/ComputerUseFixture "$app/Contents/MacOS/ComputerUseFixture"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>app.piopio.fixture</string>
  <key>CFBundleName</key><string>ComputerUseFixture</string>
  <key>CFBundleExecutable</key><string>ComputerUseFixture</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
</dict></plist>
PLIST
codesign --force -s - "$app" >/dev/null 2>&1
pkill -x ComputerUseFixture || true
open -n "$app"
echo "Fixture.app (app.piopio.fixture) is open: $PWD/$app"
