#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

SDK_ROOT="/opt/homebrew/share/android-commandlinetools"
ANDROID_JAR="$SDK_ROOT/platforms/android-34/android.jar"
BUILD_TOOLS="$SDK_ROOT/build-tools/34.0.0"

AAPT2="$BUILD_TOOLS/aapt2"
D8="$BUILD_TOOLS/d8"
ZIPALIGN="$BUILD_TOOLS/zipalign"
APKSIGNER="$BUILD_TOOLS/apksigner"

ASSETS_DIR="$SCRIPT_DIR/assets"
BUILD_DIR="$SCRIPT_DIR/build"
GEN_DIR="$BUILD_DIR/gen"
RES_COMPILED_DIR="$BUILD_DIR/res_compiled"
CLASSES_DIR="$BUILD_DIR/classes"
DEX_DIR="$BUILD_DIR/dex"
KEYSTORE="$SCRIPT_DIR/debug.keystore"
OUT_APK="$ROOT_DIR/Powerform.apk"

echo "==> Syncing web assets into $ASSETS_DIR"
rm -rf "$ASSETS_DIR"
mkdir -p "$ASSETS_DIR"
cp "$ROOT_DIR/web/index.html" "$ASSETS_DIR/index.html"
cp "$ROOT_DIR/web/pad.html" "$ASSETS_DIR/pad.html"
cp "$ROOT_DIR/web/app.css" "$ASSETS_DIR/app.css"
cp "$ROOT_DIR/web/app.js" "$ASSETS_DIR/app.js"
cp "$ROOT_DIR/web/sync.js" "$ASSETS_DIR/sync.js"
cp -R "$ROOT_DIR/web/js" "$ASSETS_DIR/js"
cp -R "$ROOT_DIR/web/assets" "$ASSETS_DIR/assets"

echo "==> Cleaning build directory"
rm -rf "$BUILD_DIR"
mkdir -p "$GEN_DIR" "$RES_COMPILED_DIR" "$CLASSES_DIR" "$DEX_DIR"

echo "==> Compiling Android resources with aapt2"
"$AAPT2" compile --dir "$SCRIPT_DIR/res" -o "$RES_COMPILED_DIR/res.zip"

echo "==> Linking resources and assets with aapt2"
"$AAPT2" link \
  -I "$ANDROID_JAR" \
  --manifest "$SCRIPT_DIR/AndroidManifest.xml" \
  -A "$ASSETS_DIR" \
  --java "$GEN_DIR" \
  -o "$BUILD_DIR/unsigned.apk" \
  "$RES_COMPILED_DIR/res.zip"

echo "==> Compiling Java sources"
JAVA_FILES=()
while IFS= read -r -d '' file; do
  JAVA_FILES+=("$file")
done < <(find "$SCRIPT_DIR/src" "$GEN_DIR" -name '*.java' -print0)

javac -source 11 -target 11 \
  -classpath "$ANDROID_JAR" \
  -d "$CLASSES_DIR" \
  "${JAVA_FILES[@]}"

echo "==> Converting bytecode to DEX with d8"
CLASS_FILES=()
while IFS= read -r -d '' file; do
  CLASS_FILES+=("$file")
done < <(find "$CLASSES_DIR" -name '*.class' -print0)

"$D8" --min-api 26 --lib "$ANDROID_JAR" --output "$DEX_DIR" "${CLASS_FILES[@]}"

echo "==> Packaging classes.dex into APK"
(cd "$DEX_DIR" && zip -u "$BUILD_DIR/unsigned.apk" classes*.dex)

echo "==> Aligning APK with zipalign"
"$ZIPALIGN" -f -p 4 "$BUILD_DIR/unsigned.apk" "$BUILD_DIR/aligned.apk"

if [[ ! -f "$KEYSTORE" ]]; then
  echo "==> Generating debug keystore at $KEYSTORE"
  keytool -genkeypair -v \
    -keystore "$KEYSTORE" \
    -storepass android \
    -alias androiddebugkey \
    -keypass android \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US"
fi

echo "==> Signing APK with apksigner"
"$APKSIGNER" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --ks-key-alias androiddebugkey \
  --out "$OUT_APK" \
  "$BUILD_DIR/aligned.apk"

echo "==> Verifying APK signature"
"$APKSIGNER" verify --verbose "$OUT_APK"

echo "==> Built: $OUT_APK"
ls -lh "$OUT_APK"
