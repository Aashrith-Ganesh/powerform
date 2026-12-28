# Powerform for iOS & iPadOS

Native SwiftUI + `WKWebView` shell for Powerform targeting iPhone and iPad (including Apple Pencil).

## Prerequisites

- macOS with **Xcode.app** installed (Command Line Tools alone do not include the `iPhoneOS` / `iPhoneSimulator` SDKs)
- **XcodeGen** (`brew install xcodegen`) to generate `PowerformIOS.xcodeproj` from `project.yml`

## Build & Run (iOS Simulator)

1. Sync web assets, generate the Xcode project, and build for iOS Simulator:
   ```bash
   ./ios/build-ios.sh
   ```
   Output bundle: `ios/build/PowerformIOS.app`.

2. Or open in Xcode directly after generating the project:
   ```bash
   cd ios && xcodegen generate && open PowerformIOS.xcodeproj
   ```
   Select an iPhone or iPad Simulator target and press **Cmd+R**.

## Behavior & Controls

- **Entry page**:
  - **iPhone** (compact width): loads `web/pad.html` (Trackpad + Full Board modes).
  - **iPad** (regular width): loads `web/index.html` (full canvas).
- **Quick actions**: Shake the device (or **Device > Shake** / `Ctrl+Cmd+Z` in Simulator) to switch between `pad.html` and `index.html`, export the board as PDF, or reload.
- **Keyboard shortcuts** (iPad / Simulator):
  - `Cmd+E`: Export board as PDF (`WKWebView.createPDF` + iOS Share Sheet).
  - `Cmd+Shift+M`: Toggle between Pad Mode (`pad.html`) and Full Board (`index.html`).
- **File exports**: `window.webkit.messageHandlers.saveFile` writes exported JSON/Markdown/PNG files to a temporary file and opens `UIActivityViewController`.

## iPad & Apple Pencil Testing

1. Connect an iPad with Xcode selected (`sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`).
2. Select your Apple Developer Team under **Signing & Capabilities** in `PowerformIOS.xcodeproj`.
3. Run on the iPad. `UIScrollView` bouncing, scrolling, and pinch gestures are disabled so touch and Apple Pencil strokes go directly to the canvas.
4. For LAN sync with the macOS app or browser, start `node server/powerform-sync.mjs` and connect from the board's sync menu (local networking is enabled via `NSLocalNetworkUsageDescription` and `NSAllowsLocalNetworking`).
