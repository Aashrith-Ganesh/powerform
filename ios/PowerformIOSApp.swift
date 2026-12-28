import SwiftUI
import UIKit
import WebKit

@main
struct PowerformIOSApp: App {
    var body: some Scene {
        WindowGroup {
            PowerformRootView()
                .preferredColorScheme(.dark)
        }
    }
}

private struct PowerformRootView: View {
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    private var initialPageName: String {
        if UIDevice.current.userInterfaceIdiom == .phone || horizontalSizeClass == .compact {
            return "pad"
        }
        return "index"
    }

    var body: some View {
        ZStack {
            Color(red: 0x1E / 255.0, green: 0x1E / 255.0, blue: 0x20 / 255.0)
                .ignoresSafeArea()

            PowerformWebViewRepresentable(initialPageName: initialPageName)
        }
    }
}

private struct PowerformWebViewRepresentable: UIViewControllerRepresentable {
    let initialPageName: String

    func makeUIViewController(context: Context) -> PowerformWebViewController {
        PowerformWebViewController(initialPageName: initialPageName)
    }

    func updateUIViewController(_ uiViewController: PowerformWebViewController, context: Context) {
        // Keep the user's active mode unless the controller has not loaded yet.
    }
}

private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
    weak var delegate: WKScriptMessageHandler?

    init(delegate: WKScriptMessageHandler) {
        self.delegate = delegate
    }

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        delegate?.userContentController(userContentController, didReceive: message)
    }
}

final class PowerformWebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private static let darkBackground = UIColor(
        red: 0x1E / 255.0,
        green: 0x1E / 255.0,
        blue: 0x20 / 255.0,
        alpha: 1.0
    )

    private var webView: WKWebView!
    private var currentPageName: String

    init(initialPageName: String) {
        self.currentPageName = initialPageName
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        .lightContent
    }

    override var prefersHomeIndicatorAutoHidden: Bool {
        true
    }

    override var canBecomeFirstResponder: Bool {
        true
    }

    override var keyCommands: [UIKeyCommand]? {
        [
            UIKeyCommand(
                title: "Export Board as PDF",
                action: #selector(exportBoardAsPDF),
                input: "e",
                modifierFlags: [.command]
            ),
            UIKeyCommand(
                title: "Switch Pad / Full Board Mode",
                action: #selector(toggleBoardMode),
                input: "m",
                modifierFlags: [.command, .shift]
            ),
        ]
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.darkBackground

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")

        let weakHandler = WeakScriptMessageHandler(delegate: self)
        config.userContentController.add(weakHandler, name: "saveFile")
        config.userContentController.add(weakHandler, name: "exportPDF")

        webView = WKWebView(frame: view.bounds, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = Self.darkBackground
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false

        // Prevent UIScrollView from hijacking touch & Apple Pencil drawing/panning.
        webView.scrollView.backgroundColor = Self.darkBackground
        webView.scrollView.bounces = false
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false

        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }

        view.addSubview(webView)
        loadPage(named: currentPageName)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if webView.frame != view.bounds {
            webView.frame = view.bounds
        }
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        becomeFirstResponder()
    }

    override func motionEnded(_ motion: UIEvent.EventSubtype, with event: UIEvent?) {
        super.motionEnded(motion, with: event)
        if motion == .motionShake {
            presentQuickActions()
        }
    }

    // MARK: - Navigation & Mode Switching

    private func loadPage(named pageName: String) {
        currentPageName = pageName
        if let webDir = Bundle.main.url(forResource: "web", withExtension: nil),
           let pageURL = Bundle.main.url(forResource: pageName, withExtension: "html", subdirectory: "web") {
            webView.loadFileURL(pageURL, allowingReadAccessTo: webDir)
        } else if let pageURL = Bundle.main.url(forResource: pageName, withExtension: "html") {
            webView.loadFileURL(pageURL, allowingReadAccessTo: pageURL.deletingLastPathComponent())
        }
    }

    @objc private func toggleBoardMode() {
        let nextPage = currentPageName == "pad" ? "index" : "pad"
        loadPage(named: nextPage)
    }

    private func presentQuickActions() {
        let nextTitle = currentPageName == "pad" ? "Switch to Full Board (index.html)" : "Switch to Pad Mode (pad.html)"
        let sheet = UIAlertController(title: "Powerform", message: nil, preferredStyle: .actionSheet)
        sheet.addAction(UIAlertAction(title: nextTitle, style: .default) { [weak self] _ in
            self?.toggleBoardMode()
        })
        sheet.addAction(UIAlertAction(title: "Export Board as PDF", style: .default) { [weak self] _ in
            self?.exportBoardAsPDF()
        })
        sheet.addAction(UIAlertAction(title: "Reload", style: .default) { [weak self] _ in
            self?.webView.reload()
        })
        sheet.addAction(UIAlertAction(title: "Cancel", style: .cancel))

        configurePopover(sheet.popoverPresentationController)
        present(sheet, animated: true)
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let fileName = webView.url?.deletingPathExtension().lastPathComponent,
           fileName == "pad" || fileName == "index" {
            currentPageName = fileName
        }
        webView.evaluateJavaScript("JSON.stringify({w: innerWidth, h: innerHeight, gv: document.getElementById('galleryView')?.getBoundingClientRect(), avHidden: document.getElementById('appView')?.classList.contains('hidden'), err: window.__pfLastErr || null})") { res, err in
            NSLog("PowerformIOS didFinish: %@ err=%@", String(describing: res), String(describing: err))
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        NSLog("PowerformIOS didFail: %@", error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        NSLog("PowerformIOS didFailProvisional: %@", error.localizedDescription)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if navigationAction.targetFrame == nil {
            webView.load(navigationAction.request)
        }
        return nil
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        if message.name == "exportPDF" {
            DispatchQueue.main.async { [weak self] in
                self?.exportBoardAsPDF()
            }
            return
        }

        guard message.name == "saveFile",
              let body = message.body as? [String: Any],
              let rawFilename = body["filename"] as? String,
              let content = body["content"] as? String else {
            return
        }

        let isBase64 = (body["isBase64"] as? Bool) ?? false
        let data: Data?
        if isBase64 {
            let cleaned = content.components(separatedBy: ",").last ?? content
            data = Data(base64Encoded: cleaned)
        } else {
            data = content.data(using: .utf8)
        }
        guard let fileData = data else { return }

        let filename = (rawFilename as NSString).lastPathComponent
        let safeFilename = filename.isEmpty ? "PowerformExport" : filename

        DispatchQueue.main.async { [weak self] in
            self?.shareData(fileData, filename: safeFilename)
        }
    }

    // MARK: - Export & Share

    @objc func exportBoardAsPDF() {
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
                    'body.exporting-pdf .ribbon-wrap,',
                    'body.exporting-pdf .mode-switcher,',
                    'body.exporting-pdf .devices-popover,',
                    'body.exporting-pdf #zenExitPill,',
                    'body.exporting-pdf .sticky-palette,',
                    'body.exporting-pdf .selection-bar,',
                    'body.exporting-pdf .toast {',
                    '  display: none !important;',
                    '}',
                    'html:has(body.exporting-pdf),',
                    'body.exporting-pdf,',
                    'body.exporting-pdf .app-view,',
                    'body.exporting-pdf .pad-shell,',
                    'body.exporting-pdf .main-col,',
                    'body.exporting-pdf .stage,',
                    'body.exporting-pdf .canvas-wrap {',
                    '  width: 100% !important;',
                    '  height: 100% !important;',
                    '  margin: 0 !important;',
                    '  padding: 0 !important;',
                    '  overflow: visible !important;',
                    '}',
                    'body.exporting-pdf #boardCanvas,',
                    'body.exporting-pdf #padCanvas {',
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
                        self.shareData(data, filename: "Powerform Board.pdf")
                    case .failure(let error):
                        let alert = UIAlertController(
                            title: "PDF Export Failed",
                            message: error.localizedDescription,
                            preferredStyle: .alert
                        )
                        alert.addAction(UIAlertAction(title: "OK", style: .default))
                        self.present(alert, animated: true)
                    }
                }
            }
        }
    }

    private func shareData(_ data: Data, filename: String) {
        let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
        do {
            try data.write(to: tempURL, options: .atomic)
        } catch {
            let alert = UIAlertController(
                title: "Save Failed",
                message: error.localizedDescription,
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            present(alert, animated: true)
            return
        }

        let activityVC = UIActivityViewController(activityItems: [tempURL], applicationActivities: nil)
        configurePopover(activityVC.popoverPresentationController)
        present(activityVC, animated: true)
    }

    private func configurePopover(_ popover: UIPopoverPresentationController?) {
        guard let popover else { return }
        popover.sourceView = view
        popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        popover.permittedArrowDirections = []
    }

    // MARK: - WKUIDelegate (JS Dialogs)

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
            completionHandler()
        })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
            completionHandler(false)
        })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
            completionHandler(true)
        })
        present(alert, animated: true)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { textField in
            textField.text = defaultText
        }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
            completionHandler(nil)
        })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
            completionHandler(alert.textFields?.first?.text)
        })
        present(alert, animated: true)
    }
}
