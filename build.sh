#!/bin/zsh
# Build Powerform as a native macOS .app bundle.
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
APP="$ROOT/Powerform.app"
BIN="$ROOT/build/Powerform"

mkdir -p "$ROOT/build"
echo "==> Compiling Swift shell"
swiftc -O -o "$BIN" "$ROOT"/mac/*.swift

echo "==> Assembling bundle"
rm -rf "$ROOT/Freeform.app" "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web"
cp "$BIN" "$APP/Contents/MacOS/Powerform"
cp -R "$ROOT/web/." "$APP/Contents/Resources/web/"
cp "$ROOT/web/assets/AppIcon.icns" "$APP/Contents/Resources/AppIcon.icns"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key>
    <string>Powerform</string>
    <key>CFBundleDisplayName</key>
    <string>Powerform</string>
    <key>CFBundleExecutable</key>
    <string>Powerform</string>
    <key>CFBundleIdentifier</key>
    <string>com.aashrith.powerform</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>1.0.0</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>LSMinimumSystemVersion</key>
    <string>14.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSPrincipalClass</key>
    <string>NSApplication</string>
    <key>NSHumanReadableCopyright</key>
    <string>1:1 replica of Apple Freeform 5.1 (656.40.9.0.2).</string>
</dict>
</plist>
PLIST

echo "APPL????" > "$APP/Contents/PkgInfo"

echo "==> Ad-hoc codesign"
codesign --force --deep --sign - "$APP"

echo "==> Built $APP"