using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Powerform;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        ApplicationConfiguration.Initialize();
        Application.Run(new MainForm());
    }
}

internal sealed class MainForm : Form
{
    private static readonly Color DarkBackground = Color.FromArgb(0x1e, 0x1e, 0x20);
    private static readonly Color DarkSurface = Color.FromArgb(0x28, 0x28, 0x2b);
    private static readonly Color DarkHover = Color.FromArgb(0x3a, 0x3a, 0x3f);
    private static readonly Color DarkBorder = Color.FromArgb(0x3c, 0x3c, 0x40);
    private static readonly Color LightText = Color.FromArgb(0xf2, 0xf2, 0xf7);

    private readonly WebView2 _webView;
    private readonly EmbeddedWebServer _server;
    private readonly ToolStripMenuItem _fullScreenItem;

    private bool _isFullScreen;
    private FormBorderStyle _prevBorderStyle;
    private FormWindowState _prevWindowState;
    private Rectangle _prevBounds;

    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    public MainForm()
    {
        Text = "Powerform";
        BackColor = DarkBackground;
        ForeColor = LightText;
        MinimumSize = new Size(736, 544);
        ClientSize = new Size(1280, 800);
        StartPosition = FormStartPosition.CenterScreen;

        _server = new EmbeddedWebServer(Assembly.GetExecutingAssembly());
        _server.Start();

        var menuStrip = BuildMenuStrip(out _fullScreenItem);
        MainMenuStrip = menuStrip;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = DarkBackground,
        };

        Controls.Add(_webView);
        Controls.Add(menuStrip);

        Load += async (_, _) => await InitializeWebViewAsync();
        FormClosing += (_, _) => _server.Dispose();
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        try
        {
            int useDark = 1;
            DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref useDark, sizeof(int));
        }
        catch
        {
            // Ignore on older Windows versions that do not support DWMWA_USE_IMMERSIVE_DARK_MODE.
        }
    }

    private MenuStrip BuildMenuStrip(out ToolStripMenuItem fullScreenItem)
    {
        var strip = new MenuStrip
        {
            BackColor = DarkBackground,
            ForeColor = LightText,
            Renderer = new DarkMenuRenderer(),
            Padding = new Padding(4, 2, 0, 2),
        };

        // File
        var fileMenu = new ToolStripMenuItem("File");
        fileMenu.DropDownItems.Add(MakeActionItem("New Board", "newBoard", Keys.Control | Keys.N));
        fileMenu.DropDownItems.Add(MakeActionItem("Duplicate", "duplicateBoard", Keys.Control | Keys.Shift | Keys.D));
        fileMenu.DropDownItems.Add(MakeActionItem("Rename...", "renameBoard", Keys.None));
        fileMenu.DropDownItems.Add(new ToolStripSeparator());

        var exportMenu = new ToolStripMenuItem("Export As");
        exportMenu.DropDownItems.Add(MakeActionItem("PNG...", "exportPng", Keys.None));
        exportMenu.DropDownItems.Add(MakeActionItem("SVG...", "exportSvg", Keys.None));
        exportMenu.DropDownItems.Add(MakeActionItem("JSON...", "exportJson", Keys.None));
        exportMenu.DropDownItems.Add(MakeActionItem("Markdown...", "exportMarkdown", Keys.None));

        var exportPdfItem = new ToolStripMenuItem("PDF...")
        {
            ShortcutKeys = Keys.Control | Keys.Shift | Keys.E,
            ShowShortcutKeys = true,
        };
        exportPdfItem.Click += async (_, _) => await ExportBoardAsPdfAsync();
        exportMenu.DropDownItems.Add(exportPdfItem);

        fileMenu.DropDownItems.Add(exportMenu);
        fileMenu.DropDownItems.Add(new ToolStripSeparator());
        var exitItem = new ToolStripMenuItem("Exit", null, (_, _) => Close())
        {
            ShortcutKeys = Keys.Alt | Keys.F4,
            ShowShortcutKeys = true,
        };
        fileMenu.DropDownItems.Add(exitItem);

        // Edit: display shortcuts without registering WinForms ShortcutKeys on text-editing commands
        // so WebView2 receives Ctrl+C/V/X/Z/Y/A natively inside inputs, textboxes, and canvas.
        var editMenu = new ToolStripMenuItem("Edit");
        editMenu.DropDownItems.Add(MakeDisplayShortcutActionItem("Undo", "undo", "Ctrl+Z"));
        editMenu.DropDownItems.Add(MakeDisplayShortcutActionItem("Redo", "redo", "Ctrl+Y"));
        editMenu.DropDownItems.Add(new ToolStripSeparator());
        editMenu.DropDownItems.Add(MakeDisplayShortcutScriptItem("Cut", "document.execCommand('cut')", "Ctrl+X"));
        editMenu.DropDownItems.Add(MakeDisplayShortcutScriptItem("Copy", "document.execCommand('copy')", "Ctrl+C"));
        var pasteItem = new ToolStripMenuItem("Paste") { ShortcutKeyDisplayString = "Ctrl+V" };
        pasteItem.Click += (_, _) => PasteFromClipboard();
        editMenu.DropDownItems.Add(pasteItem);
        editMenu.DropDownItems.Add(MakeActionItem("Delete", "deleteSelected", Keys.None));
        editMenu.DropDownItems.Add(new ToolStripSeparator());
        editMenu.DropDownItems.Add(MakeDisplayShortcutActionItem("Select All", "selectAll", "Ctrl+A"));

        // View
        var viewMenu = new ToolStripMenuItem("View");
        viewMenu.DropDownItems.Add(MakeActionItem("Toggle Sidebar", "toggleSidebar", Keys.None));
        viewMenu.DropDownItems.Add(MakeActionItem("Toggle Grid / Paper Style", "toggleGrid", Keys.None));
        viewMenu.DropDownItems.Add(MakeActionItem("Light Background", "toggleLightBackground", Keys.None));
        viewMenu.DropDownItems.Add(MakeActionItem("Zen Focus", "toggleFocus", Keys.None));
        viewMenu.DropDownItems.Add(new ToolStripSeparator());
        viewMenu.DropDownItems.Add(MakeActionItem("Zoom In", "zoomIn", Keys.Control | Keys.Oemplus));
        viewMenu.DropDownItems.Add(MakeActionItem("Zoom Out", "zoomOut", Keys.Control | Keys.OemMinus));
        viewMenu.DropDownItems.Add(MakeActionItem("Reset Zoom", "zoomActual", Keys.Control | Keys.D0));
        viewMenu.DropDownItems.Add(MakeActionItem("Zoom to Fit", "zoomFit", Keys.None));
        viewMenu.DropDownItems.Add(new ToolStripSeparator());

        fullScreenItem = new ToolStripMenuItem("Full Screen")
        {
            ShortcutKeys = Keys.F11,
            ShowShortcutKeys = true,
        };
        fullScreenItem.Click += (_, _) => ToggleFullScreen();
        viewMenu.DropDownItems.Add(fullScreenItem);

        strip.Items.AddRange([fileMenu, editMenu, viewMenu]);
        return strip;
    }

    private ToolStripMenuItem MakeActionItem(string text, string action, Keys shortcut)
    {
        var item = new ToolStripMenuItem(text);
        if (shortcut != Keys.None)
        {
            item.ShortcutKeys = shortcut;
            item.ShowShortcutKeys = true;
        }
        item.Click += (_, _) => RunWebAction(action);
        return item;
    }

    private ToolStripMenuItem MakeDisplayShortcutActionItem(string text, string action, string displayShortcut)
    {
        var item = new ToolStripMenuItem(text)
        {
            ShortcutKeyDisplayString = displayShortcut,
            ShowShortcutKeys = true,
        };
        item.Click += (_, _) => RunWebAction(action);
        return item;
    }

    private ToolStripMenuItem MakeDisplayShortcutScriptItem(string text, string script, string displayShortcut)
    {
        var item = new ToolStripMenuItem(text)
        {
            ShortcutKeyDisplayString = displayShortcut,
            ShowShortcutKeys = true,
        };
        item.Click += (_, _) => RunScript(script);
        return item;
    }

    private void PasteFromClipboard()
    {
        if (_webView.CoreWebView2 is null || !Clipboard.ContainsText())
            return;
        var text = Clipboard.GetText();
        var json = JsonSerializer.Serialize(text);
        var script = $@"
            (function() {{
                var text = {json};
                var el = document.activeElement;
                if (el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable)) {{
                    document.execCommand('insertText', false, text);
                    return;
                }}
                try {{
                    var dt = new DataTransfer();
                    dt.setData('text/plain', text);
                    document.dispatchEvent(new ClipboardEvent('paste', {{ clipboardData: dt, bubbles: true, cancelable: true }}));
                }} catch (_) {{}}
            }})();";
        RunScript(script);
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            var userDataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Powerform",
                "WebView2");
            Directory.CreateDirectory(userDataDir);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = true;

            // Shim window.webkit.messageHandlers.saveFile so web/app.js routes exports through WebView2.
            await core.AddScriptToExecuteOnDocumentCreatedAsync(@"
                (function() {
                    if (!window.webkit) window.webkit = {};
                    if (!window.webkit.messageHandlers) window.webkit.messageHandlers = {};
                    window.webkit.messageHandlers.saveFile = {
                        postMessage: function(payload) {
                            if (window.chrome && window.chrome.webview) {
                                window.chrome.webview.postMessage(Object.assign({ type: 'saveFile' }, payload || {}));
                            }
                        }
                    };
                })();
            ");

            core.WebMessageReceived += OnWebMessageReceived;
            core.DownloadStarting += OnDownloadStarting;

            _webView.Source = new Uri(_server.BaseUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowWebView2MissingError();
        }
        catch (DllNotFoundException)
        {
            ShowWebView2MissingError();
        }
        catch (COMException ex) when (ex.HResult == unchecked((int)0x80070002))
        {
            ShowWebView2MissingError();
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                this,
                $"Failed to initialize WebView2:\n\n{ex.Message}",
                "Powerform Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private void ShowWebView2MissingError()
    {
        const string downloadUrl = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
        var result = MessageBox.Show(
            this,
            "Powerform requires the Microsoft Edge WebView2 Runtime, which is not installed on this PC.\n\n" +
            $"Download the Evergreen Bootstrapper from:\n{downloadUrl}\n\n" +
            "Click OK to open the download page in your browser.",
            "WebView2 Runtime Required",
            MessageBoxButtons.OKCancel,
            MessageBoxIcon.Warning);

        if (result == DialogResult.OK)
        {
            try
            {
                Process.Start(new ProcessStartInfo(downloadUrl) { UseShellExecute = true });
            }
            catch
            {
                // Ignore if browser launch fails.
            }
        }
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var typeProp) || typeProp.GetString() != "saveFile")
                return;

            var filename = root.TryGetProperty("filename", out var fnProp) ? fnProp.GetString() : null;
            var content = root.TryGetProperty("content", out var contentProp) ? contentProp.GetString() : null;
            var isBase64 = root.TryGetProperty("isBase64", out var b64Prop) && b64Prop.ValueKind == JsonValueKind.True;

            if (string.IsNullOrWhiteSpace(filename) || content is null)
                return;

            byte[] bytes;
            if (isBase64)
            {
                var commaIdx = content.IndexOf(',');
                var rawBase64 = commaIdx >= 0 ? content[(commaIdx + 1)..] : content;
                bytes = Convert.FromBase64String(rawBase64);
            }
            else
            {
                bytes = Encoding.UTF8.GetBytes(content);
            }

            BeginInvoke(() => SaveBytesWithDialog(filename, bytes));
        }
        catch
        {
            // Ignore malformed messages.
        }
    }

    private void OnDownloadStarting(object? sender, CoreWebView2DownloadStartingEventArgs e)
    {
        var suggested = Path.GetFileName(e.ResultFilePath);
        if (string.IsNullOrWhiteSpace(suggested))
            suggested = "export";

        using var dialog = new SaveFileDialog
        {
            FileName = suggested,
            Filter = BuildFilterForFilename(suggested),
        };

        if (dialog.ShowDialog(this) == DialogResult.OK)
        {
            e.ResultFilePath = dialog.FileName;
            e.Handled = true;
        }
        else
        {
            e.Cancel = true;
        }
    }

    private void SaveBytesWithDialog(string filename, byte[] bytes)
    {
        using var dialog = new SaveFileDialog
        {
            FileName = filename,
            Filter = BuildFilterForFilename(filename),
        };

        if (dialog.ShowDialog(this) == DialogResult.OK)
        {
            File.WriteAllBytes(dialog.FileName, bytes);
        }
    }

    private static string BuildFilterForFilename(string filename)
    {
        var ext = Path.GetExtension(filename).ToLowerInvariant();
        return ext switch
        {
            ".png" => "PNG Image (*.png)|*.png|All Files (*.*)|*.*",
            ".svg" => "SVG Image (*.svg)|*.svg|All Files (*.*)|*.*",
            ".json" => "JSON File (*.json)|*.json|All Files (*.*)|*.*",
            ".md" => "Markdown File (*.md)|*.md|All Files (*.*)|*.*",
            ".pdf" => "PDF Document (*.pdf)|*.pdf|All Files (*.*)|*.*",
            _ => "All Files (*.*)|*.*",
        };
    }

    private async Task ExportBoardAsPdfAsync()
    {
        if (_webView.CoreWebView2 is null)
            return;

        using var dialog = new SaveFileDialog
        {
            FileName = "Powerform Board.pdf",
            Filter = "PDF Document (*.pdf)|*.pdf|All Files (*.*)|*.*",
        };

        if (dialog.ShowDialog(this) != DialogResult.OK)
            return;

        const string prepareScript = @"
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
                        'body.exporting-pdf .toast { display: none !important; }',
                        'html:has(body.exporting-pdf),',
                        'body.exporting-pdf, body.exporting-pdf .app-view, body.exporting-pdf .main-col, body.exporting-pdf .canvas-wrap { width: 100% !important; height: 100% !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; }',
                        'body.exporting-pdf #boardCanvas, body.exporting-pdf #padCanvas { width: 100% !important; height: auto !important; }'
                    ].join('\n');
                    (document.head || document.documentElement).appendChild(style);
                }
                if (document.body) document.body.classList.add('exporting-pdf');
                if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') window.ReplicaApp.run('render');
            })();
        ";
        const string restoreScript = "document.body && document.body.classList.remove('exporting-pdf'); if (window.ReplicaApp && typeof window.ReplicaApp.run === 'function') window.ReplicaApp.run('render');";

        try
        {
            await _webView.CoreWebView2.ExecuteScriptAsync(prepareScript);
            var printSettings = _webView.CoreWebView2.Environment.CreatePrintSettings();
            printSettings.ShouldPrintBackgrounds = true;
            await _webView.CoreWebView2.PrintToPdfAsync(dialog.FileName, printSettings);
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                this,
                $"PDF export failed:\n\n{ex.Message}",
                "Export PDF",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
        finally
        {
            await _webView.CoreWebView2.ExecuteScriptAsync(restoreScript);
        }
    }

    private void ToggleFullScreen()
    {
        if (!_isFullScreen)
        {
            _prevBorderStyle = FormBorderStyle;
            _prevWindowState = WindowState;
            _prevBounds = Bounds;

            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Maximized;
            _isFullScreen = true;
            _fullScreenItem.Text = "Exit Full Screen";
        }
        else
        {
            FormBorderStyle = _prevBorderStyle;
            WindowState = _prevWindowState;
            if (_prevWindowState == FormWindowState.Normal)
                Bounds = _prevBounds;
            _isFullScreen = false;
            _fullScreenItem.Text = "Full Screen";
        }
    }

    private void RunWebAction(string action)
    {
        var escaped = action.Replace("\\", "\\\\").Replace("'", "\\'");
        RunScript($"window.ReplicaApp && window.ReplicaApp.run('{escaped}')");
    }

    private void RunScript(string script)
    {
        if (_webView.CoreWebView2 is null)
            return;
        _ = _webView.CoreWebView2.ExecuteScriptAsync(script);
    }

    private sealed class DarkMenuRenderer : ToolStripProfessionalRenderer
    {
        public DarkMenuRenderer() : base(new DarkColorTable()) { }

        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
        {
            e.TextColor = LightText;
            base.OnRenderItemText(e);
        }

        protected override void OnRenderArrow(ToolStripArrowRenderEventArgs e)
        {
            e.ArrowColor = LightText;
            base.OnRenderArrow(e);
        }
    }

    private sealed class DarkColorTable : ProfessionalColorTable
    {
        public override Color MenuStripGradientBegin => DarkBackground;
        public override Color MenuStripGradientEnd => DarkBackground;
        public override Color MenuBorder => DarkBorder;
        public override Color MenuItemBorder => DarkHover;
        public override Color MenuItemSelected => DarkHover;
        public override Color MenuItemSelectedGradientBegin => DarkHover;
        public override Color MenuItemSelectedGradientEnd => DarkHover;
        public override Color MenuItemPressedGradientBegin => DarkSurface;
        public override Color MenuItemPressedGradientEnd => DarkSurface;
        public override Color ToolStripDropDownBackground => DarkSurface;
        public override Color ImageMarginGradientBegin => DarkSurface;
        public override Color ImageMarginGradientMiddle => DarkSurface;
        public override Color ImageMarginGradientEnd => DarkSurface;
        public override Color SeparatorDark => DarkBorder;
        public override Color SeparatorLight => DarkBorder;
    }
}

internal sealed class EmbeddedWebServer : IDisposable
{
    private readonly Assembly _assembly;
    private readonly Dictionary<string, string> _resourceMap;
    private readonly TcpListener _listener;
    private readonly CancellationTokenSource _cts = new();

    public string BaseUrl { get; }

    public EmbeddedWebServer(Assembly assembly)
    {
        _assembly = assembly;
        _resourceMap = BuildResourceMap(assembly);
        TcpListener? bound = null;
        for (int candidate = 18456; candidate <= 18465; candidate++)
        {
            var l = new TcpListener(IPAddress.Loopback, candidate);
            try
            {
                l.Start();
                bound = l;
                break;
            }
            catch
            {
                l.Stop();
            }
        }
        if (bound == null)
        {
            bound = new TcpListener(IPAddress.Loopback, 0);
            bound.Start();
        }
        _listener = bound;
        var port = ((IPEndPoint)_listener.LocalEndpoint).Port;
        BaseUrl = $"http://127.0.0.1:{port}/";
    }

    public void Start()
    {
        _ = Task.Run(AcceptLoopAsync);
    }

    private async Task AcceptLoopAsync()
    {
        while (!_cts.IsCancellationRequested)
        {
            try
            {
                var client = await _listener.AcceptTcpClientAsync(_cts.Token);
                _ = Task.Run(() => HandleClientAsync(client));
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch
            {
                if (_cts.IsCancellationRequested)
                    break;
            }
        }
    }

    private async Task HandleClientAsync(TcpClient client)
    {
        using (client)
        await using (var stream = client.GetStream())
        {
            try
            {
                var requestLine = await ReadRequestLineAsync(stream);
                if (string.IsNullOrEmpty(requestLine))
                    return;

                var parts = requestLine.Split(' ');
                if (parts.Length < 2)
                    return;

                var method = parts[0].ToUpperInvariant();
                if (method != "GET" && method != "HEAD")
                {
                    await WriteResponseAsync(stream, "405 Method Not Allowed", "text/plain", []);
                    return;
                }

                var rawTarget = parts[1];
                var qIdx = rawTarget.IndexOf('?');
                var pathOnly = qIdx >= 0 ? rawTarget[..qIdx] : rawTarget;
                var decoded = Uri.UnescapeDataString(pathOnly).TrimStart('/');
                if (string.IsNullOrEmpty(decoded))
                    decoded = "index.html";

                var normalized = decoded.Replace('\\', '/');
                if (normalized.Contains(".."))
                {
                    await WriteResponseAsync(stream, "403 Forbidden", "text/plain", []);
                    return;
                }

                if (!_resourceMap.TryGetValue(normalized, out var resourceName) &&
                    !_resourceMap.TryGetValue(normalized + ".html", out resourceName))
                {
                    await WriteResponseAsync(stream, "404 Not Found", "text/plain", "Not Found"u8.ToArray());
                    return;
                }
                if (!_resourceMap.ContainsKey(normalized))
                    normalized += ".html";

                await using var resStream = _assembly.GetManifestResourceStream(resourceName);
                if (resStream is null)
                {
                    await WriteResponseAsync(stream, "404 Not Found", "text/plain", "Not Found"u8.ToArray());
                    return;
                }

                using var ms = new MemoryStream();
                await resStream.CopyToAsync(ms);
                var body = method == "HEAD" ? [] : ms.ToArray();
                await WriteResponseAsync(stream, "200 OK", GetMimeType(normalized), body, ms.Length);
            }
            catch
            {
                // Ignore client disconnect errors.
            }
        }
    }

    private static async Task<string?> ReadRequestLineAsync(NetworkStream stream)
    {
        var buffer = new byte[4096];
        var sb = new StringBuilder();
        while (true)
        {
            var read = await stream.ReadAsync(buffer);
            if (read <= 0)
                break;
            sb.Append(Encoding.ASCII.GetString(buffer, 0, read));
            var text = sb.ToString();
            var endOfHeaders = text.IndexOf("\r\n\r\n", StringComparison.Ordinal);
            if (endOfHeaders >= 0 || text.Length > 16384)
            {
                var lineEnd = text.IndexOf("\r\n", StringComparison.Ordinal);
                return lineEnd >= 0 ? text[..lineEnd] : text;
            }
        }
        return null;
    }

    private static async Task WriteResponseAsync(
        NetworkStream stream,
        string status,
        string contentType,
        byte[] body,
        long? explicitLength = null)
    {
        var len = explicitLength ?? body.Length;
        var header =
            $"HTTP/1.1 {status}\r\n" +
            $"Content-Type: {contentType}\r\n" +
            $"Content-Length: {len}\r\n" +
            "Cache-Control: no-cache\r\n" +
            "Connection: close\r\n\r\n";

        var headerBytes = Encoding.ASCII.GetBytes(header);
        await stream.WriteAsync(headerBytes);
        if (body.Length > 0)
            await stream.WriteAsync(body);
        await stream.FlushAsync();
    }

    private static Dictionary<string, string> BuildResourceMap(Assembly assembly)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        const string prefix = "web/";
        foreach (var name in assembly.GetManifestResourceNames())
        {
            var normalized = name.Replace('\\', '/');
            if (!normalized.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                continue;
            var rel = normalized[prefix.Length..];
            map[rel] = name;
        }
        return map;
    }

    private static string GetMimeType(string path)
    {
        return Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".html" or ".htm" => "text/html; charset=utf-8",
            ".js" or ".mjs" => "application/javascript; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".json" => "application/json; charset=utf-8",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".gif" => "image/gif",
            ".webp" => "image/webp",
            ".ico" => "image/x-icon",
            ".woff2" => "font/woff2",
            ".woff" => "font/woff",
            ".ttf" => "font/ttf",
            ".wasm" => "application/wasm",
            _ => "application/octet-stream",
        };
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); } catch { }
        _cts.Dispose();
    }
}
