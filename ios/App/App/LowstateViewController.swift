import Capacitor
import UIKit
import WebKit

// The iOS side of the same "desktopStorage" bridge the desktop app has: the
// page keeps working in localStorage, and every change is mirrored into a
// JSON file in the app's Application Support folder. iOS may clear a web
// view's localStorage when the device runs short of space; that file isn't
// cleared, is included in the device backup, and refills the page on the
// next launch (storage.js hydrate()).
//
// WKWebView has no synchronous channel to native code, so the snapshot is
// handed to the page in a script that runs before anything else, and saves
// are posted to native code without waiting (a failure shows on the next save).
// SceneDelegate creates this controller (Capacitor 8's template doesn't use
// the storyboard's class).
final class LowstateViewController: CAPBridgeViewController {
    private let store = LowstateStore()
    private let google = LowstateGoogle()
    private let calendars = LowstateCalendars()

    // On the iPad the page uses the computer layout, which has no room for
    // the clock and battery at the top: the status bar is hidden there.
    override var prefersStatusBarHidden: Bool {
        UIDevice.current.userInterfaceIdiom == .pad || super.prefersStatusBarHidden
    }

    // Runs once the web view and the bridge exist, before the page loads
    // (Capacitor sets up its own scripts on the web view first).
    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        google.anchor = self
        LowstateNotifications.shared.webView = webView
        // Capacitor makes its own router the notification delegate when the
        // bridge starts; with no plugin behind it, reminders were dropped
        // while the app was open. Lowstate's handler takes over again.
        LowstateNotifications.shared.install()
        guard let controller = webView?.configuration.userContentController else { return }
        controller.addUserScript(WKUserScript(source: store.bridgeScript(), injectionTime: .atDocumentStart, forMainFrameOnly: true))
        controller.addScriptMessageHandler(LowstateMessageHandler(owner: self, store: store, google: google, calendars: calendars), contentWorld: .page, name: "lowstate")
    }

    // A backup goes through the share sheet ("Save to Files", AirDrop…).
    fileprivate func shareBackup(text: String, name: String, reply: @escaping (Any?, String?) -> Void) {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(name)
        do {
            try text.write(to: file, atomically: true, encoding: .utf8)
        } catch {
            reply(["ok": false], nil)
            return
        }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = view
            popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        sheet.completionWithItemsHandler = { _, completed, _, _ in
            try? FileManager.default.removeItem(at: file)
            reply(completed ? ["ok": true, "file": name] : ["ok": false, "canceled": true], nil)
        }
        present(sheet, animated: true)
    }
}

private final class LowstateMessageHandler: NSObject, WKScriptMessageHandlerWithReply {
    private weak var owner: LowstateViewController?
    private let store: LowstateStore
    private let google: LowstateGoogle
    private let calendars: LowstateCalendars

    init(owner: LowstateViewController, store: LowstateStore, google: LowstateGoogle, calendars: LowstateCalendars) {
        self.owner = owner
        self.store = store
        self.google = google
        self.calendars = calendars
    }

    private func failure(_ error: Error) -> [String: Any] {
        let failure = error as? LowstateGoogle.Failure ?? LowstateGoogle.Failure("failed", error.localizedDescription)
        return ["error": failure.code, "detail": String(failure.detail.prefix(200))]
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else {
            replyHandler(["ok": false], nil)
            return
        }
        switch type {
        case "save":
            let ok = store.save(body["data"], savedAt: body["savedAt"] as? String)
            replyHandler(["ok": ok], nil)
        case "restorePoint":
            replyHandler(["ok": store.saveRestorePoint(body["data"])], nil)
        case "backup":
            let name = (body["name"] as? String).flatMap { $0.range(of: #"^[\w.-]{1,80}\.json$"#, options: .regularExpression) != nil ? $0 : nil }
                ?? "lowstate-backup.json"
            guard let text = body["text"] as? String, let owner else {
                replyHandler(["ok": false], nil)
                return
            }
            owner.shareBackup(text: text, name: name, reply: replyHandler)
        // The sync engine's two small files (which device this is, where it
        // syncs; when each key last changed).
        case "syncLoad":
            replyHandler(["config": store.readSync("config") ?? NSNull(), "meta": store.readSync("meta") ?? NSNull()], nil)
        case "syncWrite":
            guard let name = body["name"] as? String, ["config", "meta"].contains(name) else {
                replyHandler(["ok": false], nil)
                return
            }
            replyHandler(["ok": store.writeSync(name, body["value"])], nil)
        // Reminders handed to iOS (LowstateNotifications.swift).
        case "notifySchedule":
            let items = body["items"] as? [[String: Any]] ?? []
            LowstateNotifications.shared.schedule(items, snoozeLabel: body["snoozeLabel"] as? String ?? "Snooze 10 min") { replyHandler($0, nil) }
        case "notifyTest":
            LowstateNotifications.shared.test(title: body["title"] as? String ?? "Lowstate", body: body["body"] as? String ?? "") { replyHandler($0, nil) }
        case "notifyPending":
            replyHandler(LowstateNotifications.shared.takePending() ?? [:], nil)
        // Calendars (LowstateCalendars.swift).
        case "calendarsLoad":
            replyHandler(calendars.load(), nil)
        case "calendarsWrite":
            replyHandler(["ok": calendars.write(body["name"] as? String ?? "", body["value"])], nil)
        case "calendarPassword":
            replyHandler(["ok": calendars.setPassword(body["value"] as? String)], nil)
        case "calendarFetch":
            let url = body["url"] as? String ?? ""
            Task {
                let result = await calendars.fetch(url)
                await MainActor.run { replyHandler(result, nil) }
            }
        case "googleInfo":
            replyHandler(google.info(), nil)
        case "googleLogin":
            Task { @MainActor in
                do {
                    let account = try await google.login()
                    replyHandler(["ok": true, "account": (account as Any?) ?? NSNull()], nil)
                } catch {
                    replyHandler(failure(error), nil)
                }
            }
        case "googleCancel":
            google.cancelLogin()
            replyHandler(["ok": true], nil)
        case "googleSignOut":
            google.signOut()
            replyHandler(["ok": true], nil)
        case "drive":
            Task { @MainActor in
                do {
                    replyHandler(["result": try await google.drive(body)], nil)
                } catch {
                    replyHandler(failure(error), nil)
                }
            }
        default:
            replyHandler(["ok": false], nil)
        }
    }
}

// The same file format as the desktop app's lowstate-data.json, with the
// previous good copy kept next to it.
final class LowstateStore {
    private let directory: URL
    private var current: URL { directory.appendingPathComponent("lowstate-data.json") }
    private var backup: URL { directory.appendingPathComponent("lowstate-data.backup.json") }

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        directory = support.appendingPathComponent("Lowstate Data", isDirectory: true)
    }

    private static func isAppKey(_ key: String) -> Bool {
        key.hasPrefix("type-todo.") || key.hasPrefix("quest-log.")
    }

    private static func appData(_ value: Any?) -> [String: String]? {
        guard let object = value as? [String: Any] else { return nil }
        var data: [String: String] = [:]
        for (key, value) in object where isAppKey(key) {
            if let text = value as? String { data[key] = text }
        }
        return data
    }

    private func read(_ url: URL) -> [String: Any]? {
        guard let raw = try? Data(contentsOf: url),
              let parsed = try? JSONSerialization.jsonObject(with: raw) as? [String: Any],
              let data = Self.appData(parsed["data"]) else { return nil }
        return ["savedAt": parsed["savedAt"] as? String ?? NSNull(), "data": data]
    }

    func load() -> [String: Any] {
        read(current) ?? read(backup) ?? ["savedAt": NSNull(), "data": [String: String]()]
    }

    private func write(_ payload: Any, to url: URL) throws {
        let json = try JSONSerialization.data(withJSONObject: payload, options: [.prettyPrinted, .sortedKeys])
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try json.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    func save(_ value: Any?, savedAt: String?) -> Bool {
        guard let data = Self.appData(value) else { return false }
        let payload: [String: Any] = [
            "app": "lowstate",
            "version": 1,
            "savedAt": savedAt ?? ISO8601DateFormatter().string(from: Date()),
            "data": data,
        ]
        do {
            if read(current) != nil {
                try? FileManager.default.removeItem(at: backup)
                try? FileManager.default.copyItem(at: current, to: backup)
            }
            try write(payload, to: current)
            return true
        } catch {
            NSLog("Lowstate: could not save the data file: \(error)")
            return false
        }
    }

    func readSync(_ name: String) -> Any? {
        guard let raw = try? Data(contentsOf: directory.appendingPathComponent("sync-\(name).json")) else { return nil }
        return try? JSONSerialization.jsonObject(with: raw)
    }

    func writeSync(_ name: String, _ value: Any?) -> Bool {
        guard let value, JSONSerialization.isValidJSONObject(value) else { return false }
        do {
            try write(value, to: directory.appendingPathComponent("sync-\(name).json"))
            return true
        } catch {
            return false
        }
    }

    func saveRestorePoint(_ value: Any?) -> Bool {
        guard let data = Self.appData(value) else { return false }
        let stamp = ISO8601DateFormatter().string(from: Date()).replacingOccurrences(of: ":", with: "-")
        let payload: [String: Any] = ["app": "lowstate", "version": 1, "savedAt": stamp, "data": data]
        do {
            try write(payload, to: directory.appendingPathComponent("before-restore-\(stamp).json"))
            return true
        } catch {
            return false
        }
    }

    // Runs before the page's own scripts. The snapshot is the file as it was
    // when the app started; after a save (or a restore and reload in the same
    // run) the page's own store is newer, so a marker in localStorage tells
    // the page not to fill itself from this older copy. If iOS cleared
    // localStorage, the marker is gone with it and the file fills it back.
    func bridgeScript() -> String {
        let snapshot = load()
        let deviceJSON = (try? JSONSerialization.data(withJSONObject: [UIDevice.current.model]))
            .flatMap { String(data: $0, encoding: .utf8) }.map { String($0.dropFirst().dropLast()) } ?? "\"iPhone\""
        let json = (try? JSONSerialization.data(withJSONObject: snapshot)).flatMap { String(data: $0, encoding: .utf8) } ?? "{\"data\":{}}"
        return """
        (function () {
          var snapshot = \(json);
          var MARK = "lowstate.ios.savedAt";
          var last = { ok: true };
          function post(message) {
            return window.webkit.messageHandlers.lowstate.postMessage(message);
          }
          function mark(savedAt) {
            try { localStorage.setItem(MARK, savedAt); } catch (error) {}
          }
          window.desktopStorage = {
            platform: "ios",
            device: \(deviceJSON),
            call: post,
            loadSnapshot: function () {
              var marked = null;
              try { marked = localStorage.getItem(MARK); } catch (error) {}
              if (marked && (!snapshot.savedAt || marked >= snapshot.savedAt)) return { data: {} };
              return snapshot;
            },
            saveSnapshot: function (data) {
              var savedAt = new Date().toISOString();
              mark(savedAt);
              post({ type: "save", data: data, savedAt: savedAt }).then(function (result) {
                last = { ok: Boolean(result && result.ok) };
              }, function () {
                last = { ok: false };
              });
              return last.ok ? { ok: true, savedAt: savedAt } : { ok: false };
            },
            saveRestorePoint: function (data) {
              post({ type: "restorePoint", data: data });
              return { ok: true };
            },
            saveBackup: function (text, name) {
              return post({ type: "backup", text: text, name: name });
            }
          };
        })();
        """
    }
}
