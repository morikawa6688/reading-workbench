import AppKit
import Foundation

class AppDelegate: NSObject, NSApplicationDelegate {
    var serverProcess: Process?
    var statusItem: NSStatusItem?
    var port: Int = 5173
    var noBrowser: Bool = false
    var dataDir: String = ""
    var urlString: String { "http://127.0.0.1:\(port)" }
    var resolvedDataDir: String {
        if !dataDir.isEmpty {
            return (dataDir as NSString).expandingTildeInPath
        }
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return "\(home)/Library/Application Support/ReadingWorkbench/resources"
    }
    var signalSources: [DispatchSourceSignal] = []

    override init() {
        super.init()
        let args = CommandLine.arguments
        var i = 1
        while i < args.count {
            let arg = args[i]
            if arg == "--no-browser" {
                noBrowser = true
            } else if arg == "--port", i + 1 < args.count, let parsed = Int(args[i + 1]) {
                port = parsed
                i += 1
            } else if arg == "--data-dir", i + 1 < args.count {
                dataDir = args[i + 1]
                i += 1
            }
            i += 1
        }
    }

    func checkHealth(timeout: TimeInterval = 0.5) -> Bool {
        guard let url = URL(string: "\(urlString)/api/storage/health") else { return false }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        let sem = DispatchSemaphore(value: 0)
        var ok = false
        let task = URLSession.shared.dataTask(with: request) { data, response, _ in
            if let http = response as? HTTPURLResponse, http.statusCode == 200,
               let data = data,
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               (json["ok"] as? Bool) == true {
                ok = true
            }
            sem.signal()
        }
        task.resume()
        _ = sem.wait(timeout: .now() + timeout + 0.2)
        return ok
    }

    func setupMenus() {
        let appMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        appMenuItem.submenu = appMenu

        let openItem = NSMenuItem(title: "在浏览器中打开", action: #selector(openInBrowser), keyEquivalent: "o")
        openItem.target = self
        appMenu.addItem(openItem)

        let dataItem = NSMenuItem(title: "打开数据目录", action: #selector(openDataFolder), keyEquivalent: "d")
        dataItem.target = self
        appMenu.addItem(dataItem)

        appMenu.addItem(NSMenuItem.separator())

        let quitItem = NSMenuItem(title: "退出 Reading Workbench", action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        appMenu.addItem(quitItem)

        let mainMenu = NSMenu()
        mainMenu.addItem(appMenuItem)
        NSApp.mainMenu = mainMenu

        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = item.button {
            if let img = NSImage(systemSymbolName: "book.closed.fill", accessibilityDescription: "Reading Workbench") {
                img.isTemplate = true
                button.image = img
            } else {
                button.title = "RW"
            }
            button.toolTip = "Reading Workbench (\(urlString))"
        }

        let menu = NSMenu()
        let statusLine = NSMenuItem(title: "运行中：\(urlString)", action: nil, keyEquivalent: "")
        statusLine.isEnabled = false
        menu.addItem(statusLine)
        menu.addItem(NSMenuItem.separator())

        let mOpen = NSMenuItem(title: "在浏览器中打开", action: #selector(openInBrowser), keyEquivalent: "")
        mOpen.target = self
        menu.addItem(mOpen)

        let mData = NSMenuItem(title: "打开数据目录", action: #selector(openDataFolder), keyEquivalent: "")
        mData.target = self
        menu.addItem(mData)

        menu.addItem(NSMenuItem.separator())

        let mQuit = NSMenuItem(title: "退出 Reading Workbench", action: #selector(quitApp), keyEquivalent: "q")
        mQuit.target = self
        menu.addItem(mQuit)

        item.menu = menu
        statusItem = item
    }

    func installSignalHandlers() {
        for sig in [SIGTERM, SIGINT] {
            signal(sig, SIG_IGN)
            let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            src.setEventHandler {
                NSApp.terminate(nil)
            }
            src.resume()
            signalSources.append(src)
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if checkHealth(timeout: 0.6) {
            if !noBrowser, let url = URL(string: urlString) {
                NSWorkspace.shared.open(url)
            }
            NSApp.terminate(nil)
            return
        }

        setupMenus()
        installSignalHandlers()

        guard let resourcesURL = Bundle.main.resourceURL else {
            showErrorAndQuit("无法找到应用资源目录。")
            return
        }
        let serverURL = resourcesURL.appendingPathComponent("rw-server/rw-server")
        guard FileManager.default.isExecutableFile(atPath: serverURL.path) else {
            showErrorAndQuit("未找到内置服务组件：\(serverURL.path)")
            return
        }

        let proc = Process()
        proc.executableURL = serverURL
        var serverArgs = ["--port", String(port), "--no-browser"]
        if !dataDir.isEmpty {
            serverArgs.append(contentsOf: ["--data-dir", resolvedDataDir])
        }
        proc.arguments = serverArgs

        let logDir = URL(fileURLWithPath: resolvedDataDir).deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
        let logFile = logDir.appendingPathComponent("server.log")
        if !FileManager.default.fileExists(atPath: logFile.path) {
            FileManager.default.createFile(atPath: logFile.path, contents: nil)
        }
        if let fh = try? FileHandle(forWritingTo: logFile) {
            fh.seekToEndOfFile()
            proc.standardOutput = fh
            proc.standardError = fh
        }

        proc.terminationHandler = { [weak self] p in
            DispatchQueue.main.async {
                guard let self = self else { return }
                if self.serverProcess != nil && p.terminationStatus != 0 {
                    self.showErrorAndQuit("本地服务意外退出（状态码 \(p.terminationStatus)）。\n日志位置：\(logFile.path)")
                }
            }
        }

        do {
            try proc.run()
            serverProcess = proc
        } catch {
            showErrorAndQuit("启动本地服务失败：\(error.localizedDescription)")
            return
        }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self = self else { return }
            for _ in 0..<80 {
                if self.checkHealth(timeout: 0.3) {
                    if !self.noBrowser, let url = URL(string: self.urlString) {
                        DispatchQueue.main.async {
                            NSWorkspace.shared.open(url)
                        }
                    }
                    return
                }
                Thread.sleep(forTimeInterval: 0.1)
            }
            if !self.noBrowser, let url = URL(string: self.urlString) {
                DispatchQueue.main.async {
                    NSWorkspace.shared.open(url)
                }
            }
        }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        openInBrowser()
        return true
    }

    @objc func openInBrowser() {
        if let url = URL(string: urlString) {
            NSWorkspace.shared.open(url)
        }
    }

    @objc func openDataFolder() {
        let dirURL = URL(fileURLWithPath: resolvedDataDir)
        try? FileManager.default.createDirectory(at: dirURL, withIntermediateDirectories: true)
        NSWorkspace.shared.open(dirURL)
    }

    @objc func quitApp() {
        NSApp.terminate(nil)
    }

    func showErrorAndQuit(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "Reading Workbench 启动失败"
        alert.informativeText = message
        alert.alertStyle = .warning
        alert.addButton(withTitle: "退出")
        alert.runModal()
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ notification: Notification) {
        guard let proc = serverProcess else { return }
        serverProcess = nil
        if proc.isRunning {
            proc.terminate()
            let deadline = Date().addingTimeInterval(2.5)
            while proc.isRunning && Date() < deadline {
                Thread.sleep(forTimeInterval: 0.05)
            }
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
