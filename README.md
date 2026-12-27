# Powerform (`v1.0.0`)

An infinite whiteboard & cross-device pen-pad studio for **macOS** (`Powerform.app`) and **Android** (`Powerform.apk`), featuring a native AppKit + `WKWebView` macOS shell, a zero-dependency LAN WebSocket sync bridge, a Wacom-style tablet Trackpad mode, an 814-shape library, 9 brush textures, aggressive scribble-to-erase with personal calibration, a 2D chemical molecule editor (SMILES/KET/SVG), and structured AI-readable exports.

## Screenshots

| All Boards Gallery | Infinite Canvas & 3D Drawing Ribbon | 814-Shape Library |
|---|---|---|
| ![All Boards Gallery](docs/screenshots/01-gallery.png) | ![Board & Drawing Ribbon](docs/screenshots/02-board-drawing.png) | ![Shape Library](docs/screenshots/03-shapes-library.png) |

## Features

- **Native macOS App (`Powerform.app`)**: AppKit `NSWindow` + `WKWebView` with native macOS menu bar (`File`, `Edit`, `Insert`, `Format`, `Arrange`, `View`, `Shapes and Lines`, `Transformations`, `Window`, `Help`), `NSSavePanel` PDF/JSON/Markdown export, and native Print.
- **Android Companion App (`Powerform.apk`)**: Dual-mode Android app (`com.aashrith.powerform`, `minSdk 26`, `targetSdk 34`) with **Trackpad** (Wacom-style Mac viewport mirror, live cursor, finger-pan palm rejection) and **Full Board** modes, plus **Saved Device Name** pairing (`Mac` -> `192.168.0.5`).
- **3D Drawing Ribbon & Lasso**: 3D Pen, Highlighter, Eraser, **Lasso** multi-selection, 9 brush textures, segmented dot width slider, checkerboard opacity slider, and **Grid | Hue Ring + SV Square** color picker.
- **Item Manipulation**: Drag, 8-handle resize, free `0°–359°` rotation (top handle + slider/input + `+45°`), duplicate, delete, and pen-matched recolorable shapes.
- **Aggressive Scribble-to-Erase + Calibration**: Detects dense self-crossing scribbles (`minReversals`, `minDensity`, `minSelfCrossings`) while ignoring cursive handwriting, plus an interactive 3-step **Calibrate** modal.
- **2D Molecule Editor**: Draw atoms (`C, N, O, S, P, F, Cl, Br`), single/double/triple bonds, rings, and presets (`Ethanol`, `Benzene`, `Aspirin`, `Caffeine`) with live **SMILES**, **KET**, and **SVG** rendering (double-tap to re-edit).
- **Structured Export**: Versioned JSON (`items`, `connections`, `groups`, `molecules`, `unreadable`), Markdown summary, PNG, and PDF.

## Quick Start

### 1. Build & Run on macOS
```bash
bash build.sh
open Powerform.app
```

### 2. Start LAN Sync Server (for Tablet Trackpad / Android APK)
```bash
node server/powerform-sync.mjs
```
- Tablet browser URL: `http://<your-mac-lan-ip>:3456/pad`
- Full Board browser URL: `http://<your-mac-lan-ip>:3456/board`

### 3. Build & Install Android APK
Requires Java 17/21 and Android SDK `android-34` + `build-tools/34.0.0`:
```bash
bash android/build-apk.sh
adb install -r Powerform.apk
```
In the Android app, tap **Pair Device** in the top bar, save a friendly name (e.g. `Mac`) with your Mac's LAN IP, and tap **Save & Connect**.

## License

Licensed under the [Apache License 2.0](LICENSE).
