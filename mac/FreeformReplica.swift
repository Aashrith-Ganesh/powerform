import Cocoa
import UniformTypeIdentifiers
import WebKit

// Native macOS shell for Powerform.
// Provides the real app chrome: NSWindow + WKWebView + native menu bar.
// Menu actions are forwarded to the web UI through window.ReplicaApp.run(action).

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var fullScreenMenuItem: NSMenuItem?

    // MARK: - Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenuBar()
        buildWindow()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    // MARK: - Window + WebView

    private func buildWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1280, height: 800)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Powerform"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.backgroundColor = NSColor(srgbRed: 0x1e / 255.0, green: 0x1e / 255.0, blue: 0x20 / 255.0, alpha: 1)
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 720, height: 480)

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        config.userContentController.add(self, name: "saveFile")

        webView = WKWebView(frame: rect, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.underPageBackgroundColor = NSColor(
            srgbRed: 0x1e / 255.0, green: 0x1e / 255.0, blue: 0x20 / 255.0, alpha: 1
        )
        window.contentView?.addSubview(webView)

        if let webDir = Bundle.main.url(forResource: "web", withExtension: nil),
           let indexURL = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "web") {
            webView.loadFileURL(indexURL, allowingReadAccessTo: webDir)
        } else if let indexURL = Bundle.main.url(forResource: "index", withExtension: "html") {
            webView.loadFileURL(indexURL, allowingReadAccessTo: indexURL.deletingLastPathComponent())
        }

        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    // MARK: - Menu bar (real Freeform menu titles)

    private func buildMenuBar() {
        let mainMenu = NSMenu()

        // App menu
        let appMenuItem = NSMenuItem(title: "Powerform", action: nil, keyEquivalent: "")
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu(title: "Powerform")
        appMenuItem.submenu = appMenu
        appMenu.addItem(withTitle: "About Powerform", action: #selector(showAbout(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Powerform", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit Powerform", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        // File
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(menuItem("New Board", action: "newBoard", key: "n"))
        fileMenu.addItem(menuItem("New Window", action: nil, key: ""))
        fileMenu.addItem(menuItem("Duplicate", action: "duplicateBoard", key: "d"))
        fileMenu.addItem(menuItem("Rename…", action: "renameBoard", key: ""))
        fileMenu.addItem(menuItem("Move Objects to Board…", action: nil, key: ""))
        fileMenu.addItem(.separator())
        fileMenu.addItem(menuItem("Export Board as JSON…", action: "exportJson", key: ""))
        fileMenu.addItem(menuItem("Export Board as Markdown…", action: "exportMarkdown", key: ""))
        let exportItem = NSMenuItem(title: "Export Board as PDF…", action: #selector(exportBoardAsPDF(_:)), keyEquivalent: "e")
        exportItem.target = self
        fileMenu.addItem(exportItem)
        let printItem = NSMenuItem(title: "Print Board…", action: #selector(printBoard(_:)), keyEquivalent: "p")
        printItem.target = self
        fileMenu.addItem(printItem)
        fileMenu.addItem(menuItem("Close", action: "closeBoard", key: "w"))
        appendTopMenu(mainMenu, fileMenu, "File")

        // Edit
        addMenu(mainMenu, "Edit", [
            ("Undo", "undo", "z"),
            ("Redo", "redo", "Z"),
            ("Cut", nil, "x"),
            ("Copy", nil, "c"),
            ("Paste", nil, "v"),
            ("Paste and Match Style", nil, ""),
            ("Delete", "deleteSelected", ""),
            ("Duplicate Selection", "duplicateSelected", ""),
            ("Select All", "selectAll", "a"),
            ("Deselect All", "deselectAll", ""),
            ("Find…", nil, "f"),
            ("Find Next", nil, "g"),
            ("Find Previous", nil, ""),
            ("Use Selection for Find", nil, ""),
        ])

        // Insert
        addMenu(mainMenu, "Insert", [
            ("Sticky Note", "addStickyNote", ""),
            ("Text Box", "addTextBox", ""),
            ("Shape", "openShapeLibrary", ""),
            ("Molecule…", "insertMolecule", ""),
            ("Drawing", "toggleDrawing", ""),
            ("Calibrate Scribble…", "openCalibration", ""),
            ("Table", nil, ""),
            ("Date", nil, ""),
            ("Link", nil, ""),
        ])

        // Format
        let formatMenu = NSMenu(title: "Format")
        addSubmenu(formatMenu, "Font", [
            ("Show Fonts", nil, ""),
            ("Bigger", nil, "+"),
            ("Smaller", nil, "-"),
            ("Bold", nil, "b"),
            ("Italic", nil, "i"),
            ("Underline", nil, "u"),
            ("Strikethrough", nil, ""),
        ])
        addSubmenu(formatMenu, "Text", [
            ("Align Left", nil, ""),
            ("Align Centre", nil, ""),
            ("Align Right", nil, ""),
            ("Justify", nil, ""),
        ])
        addSubmenu(formatMenu, "Writing Direction", [
            ("Capitalise", nil, ""),
            ("Make Lowercase", nil, ""),
            ("Make Uppercase", nil, ""),
            ("Left to Right", nil, ""),
            ("Right to Left", nil, ""),
            ("Vertically", nil, ""),
        ])
        appendTopMenu(mainMenu, formatMenu, "Format")

        // Arrange
        addMenu(mainMenu, "Arrange", [
            ("Bring to Front", nil, ""),
            ("Bring Forward", nil, ""),
            ("Send Backward", nil, ""),
            ("Send to Back", nil, ""),
            ("Lock", nil, ""),
            ("Unlock", nil, ""),
            ("Group", nil, "g"),
            ("Ungroup", nil, ""),
            ("Break Apart", nil, ""),
            ("Merge", nil, ""),
        ])

        // View
        addMenu(mainMenu, "View", [
            ("Show Grid", "toggleGrid", "g"),
            ("Snap to Grid", nil, ""),
            ("Show Sidebar", "toggleSidebar", ""),
            ("Show Tab Bar", nil, ""),
            ("Show All Tabs", nil, ""),
            ("Enter Full Screen", "__fullscreen__", "f"),
            ("Zoom In", "zoomIn", "+"),
            ("Zoom Out", "zoomOut", "-"),
            ("Actual Size", "zoomActual", "0"),
            ("Zoom to Fit Content", "zoomFit", ""),
            ("Zoom to Selection", nil, ""),
            ("Show with Light Background", "toggleLightBackground", ""),
            ("Show Colours", nil, ""),
            ("Show Connectors", nil, ""),
        ])

        // Shapes and Lines
        let shapesMenu = NSMenu(title: "Shapes and Lines")
        for title in ["Rectangle", "Rounded Rectangle", "Oval", "Polygon", "Triangle", "Right Triangle", "Diamond", "Arrow", "Double Arrow", "Line", "Line with Arrowhead", "Callout", "Quote Bubble", "Star"] {
            shapesMenu.addItem(shapeItem(title))
        }
        shapesMenu.addItem(.separator())
        addSubmenu(shapesMenu, "Table", [
            ("Table", nil, ""),
            ("Column", nil, ""),
            ("Row", nil, ""),
            ("Add Column Before", nil, ""),
            ("Add Column After", nil, ""),
            ("Add Row Above", nil, ""),
            ("Add Row Below", nil, ""),
            ("Delete Column", nil, ""),
            ("Delete Row", nil, ""),
        ])
        shapesMenu.addItem(shapeItem("Connection Line"))
        for title in ["Toggle Line Type", "Make Editable", "Edit Mask", "Mask with Shape", "Reset Mask", "Round Corners", "Make Bézier Point", "Make Smooth Point", "Make Sharp Point"] {
            shapesMenu.addItem(menuItem(title, action: nil, key: ""))
        }
        appendTopMenu(mainMenu, shapesMenu, "Shapes and Lines")

        // Transformations
        addMenu(mainMenu, "Transformations", [
            ("Translate", nil, ""),
            ("Resize", nil, ""),
            ("Relative Sizing", nil, ""),
            ("Relative Spacing", nil, ""),
            ("Autosize Text", nil, ""),
            ("Constrain Proportions", nil, ""),
        ])

        // Window
        let windowMenu = NSMenu(title: "Window")
        let mini = windowMenu.addItem(withTitle: "Minimise", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        mini.target = nil
        let zoom = windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        zoom.target = nil
        let front = windowMenu.addItem(withTitle: "Bring All to Front", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
        front.target = nil
        appendTopMenu(mainMenu, windowMenu, "Window")

        // Help
        addMenu(mainMenu, "Help", [
            ("Powerform Help", nil, ""),
            ("What's New in Powerform", nil, ""),
        ])

        NSApp.mainMenu = mainMenu
    }

    private func addMenu(_ mainMenu: NSMenu, _ title: String, _ items: [(String, String?, String)]) {
        let menu = NSMenu(title: title)
        for (itemTitle, action, key) in items {
            menu.addItem(menuItem(itemTitle, action: action, key: key))
        }
        appendTopMenu(mainMenu, menu, title)
    }

    private func addSubmenu(_ parent: NSMenu, _ title: String, _ items: [(String, String?, String)]) {
        let submenu = NSMenu(title: title)
        for (itemTitle, action, key) in items {
            submenu.addItem(menuItem(itemTitle, action: action, key: key))
        }
        let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        holder.submenu = submenu
        parent.addItem(holder)
    }

    private func appendTopMenu(_ mainMenu: NSMenu, _ menu: NSMenu, _ title: String) {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        item.submenu = menu
        mainMenu.addItem(item)
    }

    private func menuItem(_ title: String, action: String?, key: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: nil, keyEquivalent: key)
        if action == "__fullscreen__" {
            item.action = #selector(toggleFullScreen(_:))
            item.target = nil
            fullScreenMenuItem = item
            NotificationCenter.default.addObserver(forName: NSWindow.didEnterFullScreenNotification, object: nil, queue: .main) { [weak self] _ in
                self?.fullScreenMenuItem?.title = "Exit Full Screen"
            }
            NotificationCenter.default.addObserver(forName: NSWindow.didExitFullScreenNotification, object: nil, queue: .main) { [weak self] _ in
                self?.fullScreenMenuItem?.title = "Enter Full Screen"
            }
            return item
        }
        if let action {
            item.action = #selector(runWebAction(_:))
            item.target = self
            item.representedObject = action
        }
        return item
    }

    private func shapeItem(_ title: String) -> NSMenuItem {
        let item = NSMenuItem(title: title, action: #selector(insertShape(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = title
        return item
    }

    // MARK: - Actions

    @objc private func runWebAction(_ sender: NSMenuItem) {
        guard let action = sender.representedObject as? String else { return }
        runJS("window.ReplicaApp && window.ReplicaApp.run('\(action)')")
    }

    @objc private func insertShape(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        runJS("window.ReplicaApp && window.ReplicaApp.run('insertShapeByName', '\(name)')")
    }

    @objc private func exportBoardAsPDF(_ sender: Any?) {
        let prepareScript = """
        (function() {
            if (!document.getElementById('__powerform-pdf-export-style')) {
                var style = document.createElement('style');
                style.id = '__powerform-pdf-export-style';
                style.textContent = [
                    'body.exporting-pdf .sidebar,',
                    'body.exporting-pdf #topbar,',
                    'body.exporting-pdf .topbar,',
                    'body.exporting-pdf #zoomPill,',
                    'body.exporting-pdf #framesPill,',
                    'body.exporting-pdf .frames-pill,',
                    'body.exporting-pdf #gridPill,',
                    'body.exporting-pdf #drawingRibbon,',
                    'body.exporting-pdf .drawing-ribbon,',
                    'body.exporting-pdf #zenExitPill,',
                    'body.exporting-pdf .sticky-palette,',
                    'body.exporting-pdf .selection-bar,',
                    'body.exporting-pdf .toast {',
                    '  display: none !important;',
                    '}',
                    'html:has(body.exporting-pdf),',
                    'body.exporting-pdf,',
                    'body.exporting-pdf .app-view,',
                    'body.exporting-pdf .main-col,',
                    'body.exporting-pdf .canvas-wrap {',
                    '  width: 100% !important;',
                    '  height: 100% !important;',
                    '  margin: 0 !important;',
                    '  padding: 0 !important;',
                    '  overflow: visible !important;',
                    '}',
                    'body.exporting-pdf #boardCanvas {',
                    '  width: 100% !important;',
                    '  height: auto !important;',
                    '}'
                ].join('\\n');
                (document.head || document.documentElement).appendChild(style);
            }
            if (document.body) {
                document.body.classList.add('exporting-pdf');
            }
            if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') {
                window.ReplicaApp.run('render');
            }
        })();
        """
        let restoreScript = "document.body && document.body.classList.remove('exporting-pdf'); if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') window.ReplicaApp.run('render');"

        webView.evaluateJavaScript(prepareScript) { [weak self] _, _ in
            guard let self else { return }
            let pdfConfig = WKPDFConfiguration()
            self.webView.createPDF(configuration: pdfConfig) { [weak self] result in
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.webView.evaluateJavaScript(restoreScript, completionHandler: nil)
                    switch result {
                    case .success(let data):
                        let panel = NSSavePanel()
                        panel.allowedContentTypes = [.pdf]
                        panel.nameFieldStringValue = "Powerform Board.pdf"
                        panel.beginSheetModal(for: self.window) { response in
                            if response == .OK, let url = panel.url {
                                try? data.write(to: url)
                            }
                        }
                    case .failure(let error):
                        let alert = NSAlert(error: error)
                        alert.beginSheetModal(for: self.window, completionHandler: nil)
                    }
                }
            }
        }
    }

    @objc private func printBoard(_ sender: Any?) {
        let printInfo = NSPrintInfo.shared.copy() as! NSPrintInfo
        let op = webView.printOperation(with: printInfo)
        op.showsPrintPanel = true
        op.showsProgressPanel = true
        op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    }

    @objc private func toggleFullScreen(_ sender: Any?) {
        window.toggleFullScreen(sender)
    }

    @objc private func showAbout(_ sender: Any?) {
        NSApp.orderFrontStandardAboutPanel(options: [
            NSApplication.AboutPanelOptionKey.applicationName: "Powerform",
            NSApplication.AboutPanelOptionKey.applicationVersion: "1.0",
        ])
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "saveFile",
              let body = message.body as? [String: Any],
              let filename = body["filename"] as? String,
              let content = body["content"] as? String else { return }
        let isBase64 = (body["isBase64"] as? Bool) ?? false
        let data: Data?
        if isBase64 {
            let cleaned = content.components(separatedBy: ",").last ?? content
            data = Data(base64Encoded: cleaned)
        } else {
            data = content.data(using: .utf8)
        }
        guard let fileData = data else { return }

        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let panel = NSSavePanel()
            panel.nameFieldStringValue = filename
            let ext = (filename as NSString).pathExtension.lowercased()
            if ext == "json" {
                panel.allowedContentTypes = [.json]
            } else if ext == "png" {
                panel.allowedContentTypes = [.png]
            } else if ext == "md", let mdType = UTType(filenameExtension: "md") {
                panel.allowedContentTypes = [mdType]
            }
            panel.beginSheetModal(for: self.window) { response in
                if response == .OK, let url = panel.url {
                    try? fileData.write(to: url)
                }
            }
        }
    }

    private func runJS(_ script: String) {
        webView.evaluateJavaScript(script, completionHandler: nil)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()