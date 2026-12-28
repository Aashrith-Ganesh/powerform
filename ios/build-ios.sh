#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
WEB_SRC="$ROOT_DIR/web"
WEB_DST="$SCRIPT_DIR/web"
BUILD_DIR="$SCRIPT_DIR/build"
DERIVED_DATA="$BUILD_DIR/DerivedData"
OUT_APP="$BUILD_DIR/PowerformIOS.app"

echo "==> Syncing web assets into $WEB_DST"
rm -rf "$WEB_DST"
mkdir -p "$WEB_DST"
cp -R "$WEB_SRC/." "$WEB_DST/"

if ! command -v xcodebuild >/dev/null 2>&1; then
  echo "xcodebuild not found. Install Xcode.app from the App Store to build for iOS."
  exit 1
fi

DEVELOPER_DIR_PATH="$(xcode-select -p 2>/dev/null || true)"
if [[ "$DEVELOPER_DIR_PATH" == *"CommandLineTools"* ]] || ! xcrun --sdk iphonesimulator --show-sdk-path >/dev/null 2>&1; then
  echo "Xcode.app / iPhoneSimulator SDK is not active (current developer dir: ${DEVELOPER_DIR_PATH:-unknown})."
  echo "Install Xcode.app and run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer"
  exit 1
fi

if command -v xcodegen >/dev/null 2>&1; then
  echo "==> Generating Xcode project with xcodegen"
  (cd "$SCRIPT_DIR" && xcodegen generate)
elif [[ ! -d "$SCRIPT_DIR/PowerformIOS.xcodeproj" ]]; then
  echo "xcodegen is not installed and $SCRIPT_DIR/PowerformIOS.xcodeproj does not exist."
  echo "Install XcodeGen with: brew install xcodegen"
  exit 1
fi

echo "==> Building PowerformIOS for iOS Simulator"
rm -rf "$OUT_APP"
mkdir -p "$BUILD_DIR"
xcodebuild \
  -project "$SCRIPT_DIR/PowerformIOS.xcodeproj" \
  -scheme PowerformIOS \
  -configuration Debug \
  -destination "generic/platform=iOS Simulator" \
  -derivedDataPath "$DERIVED_DATA" \
  CODE_SIGNING_ALLOWED=NO \
  build

BUILT_APP="$(find "$DERIVED_DATA/Build/Products" -maxdepth 3 -name "*.app" -type d | head -n 1)"
if [[ -z "$BUILT_APP" || ! -d "$BUILT_APP" ]]; then
  echo "Build succeeded but .app bundle was not found under $DERIVED_DATA/Build/Products"
  exit 1
fi

cp -R "$BUILT_APP" "$OUT_APP"
echo "==> Built: $OUT_APP"
