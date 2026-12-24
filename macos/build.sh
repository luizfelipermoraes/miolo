#!/bin/sh
# Builds macos/build/Miolo.app: the web app bundled inside a native Swift window.
# Needs Node and the Xcode Command Line Tools. Usage: sh macos/build.sh
set -e
cd "$(dirname "$0")/.."

APP=macos/build/Miolo.app
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

BASE=/ npx vite build --outDir "$APP/Contents/Resources/web" --emptyOutDir
sed "s/__VERSION__/$(node -p "require('./package.json').version")/" macos/Info.plist > "$APP/Contents/Info.plist"
cp macos/AppIcon*.icns "$APP/Contents/Resources/"

# Keeps the icon chosen in Settings on the Dock while the app is closed
PLUGIN="$APP/Contents/PlugIns/MioloDockTile.docktileplugin"
mkdir -p "$PLUGIN/Contents/MacOS"
cp macos/DockTile-Info.plist "$PLUGIN/Contents/Info.plist"

# One binary for both Apple silicon and Intel Macs
for arch in arm64 x86_64; do
  # Recent Command Line Tools ship Swift's back-deployment libraries for arm64 only. Nothing here
  # needs them: macOS 12 already has the whole runtime the app uses.
  [ $arch = x86_64 ] && compat="-runtime-compatibility-version none" || compat=""
  swiftc -O -swift-version 5 -target "$arch-apple-macos12" $compat macos/Miolo.swift -o "macos/build/Miolo-$arch"
  swiftc -O -swift-version 5 -target "$arch-apple-macos12" $compat -module-name MioloDockTile -emit-library \
    macos/DockTile.swift -o "macos/build/DockTile-$arch"
done
lipo -create macos/build/Miolo-arm64 macos/build/Miolo-x86_64 -output "$APP/Contents/MacOS/Miolo"
lipo -create macos/build/DockTile-arm64 macos/build/DockTile-x86_64 -output "$PLUGIN/Contents/MacOS/MioloDockTile"
rm macos/build/Miolo-arm64 macos/build/Miolo-x86_64 macos/build/DockTile-arm64 macos/build/DockTile-x86_64

# Ad-hoc signature: runs on this Mac. Sharing it needs a Developer ID signature and notarization.
codesign --force --sign - "$PLUGIN"
codesign --force --sign - "$APP"
echo "Built $APP ($(du -sh "$APP" | cut -f1))"
