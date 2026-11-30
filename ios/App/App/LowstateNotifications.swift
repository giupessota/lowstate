import Foundation
import UserNotifications
import WebKit

// Reminders on the iPhone/iPad. The page works out what to remind and when
// (the same rules as the desktop app) for the next days and hands the list
// here; iOS shows each one on time even with the app closed. Every new list
// replaces the previous one. A reminder can be snoozed for 10 minutes from
// the notification itself, and tapping one opens its day in the app.
final class LowstateNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = LowstateNotifications()

    private static let prefix = "lowstate."
    private static let snoozePrefix = "lowstate-snooze."
    private static let category = "lowstate.reminder"
    private static let snoozeAction = "snooze"

    weak var webView: WKWebView?
    // The day a tapped reminder points to, until the page asks for it.
    private var pendingOpen: [String: Any]?

    func install() {
        UNUserNotificationCenter.current().delegate = self
    }

    private func authorize(_ done: @escaping (Bool) -> Void) {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
            done(granted)
        }
    }

    private func content(_ item: [String: Any]) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = item["title"] as? String ?? "Lowstate"
        content.body = item["body"] as? String ?? ""
        content.sound = .default
        content.userInfo = [
            "iso": item["iso"] as? String ?? "",
            "action": item["action"] as? String ?? "",
            "key": item["key"] as? String ?? "",
        ]
        if item["snooze"] is String { content.categoryIdentifier = Self.category }
        return content
    }

    private func trigger(at date: Date) -> UNNotificationTrigger {
        if date.timeIntervalSinceNow < 2 { return UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false) }
        let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute, .second], from: date)
        return UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
    }

    // Replaces the waiting reminders with `items` ({ key, at (ms), title,
    // body, iso, action?, snooze? }). Snoozed ones are left alone.
    func schedule(_ items: [[String: Any]], snoozeLabel: String, reply: @escaping ([String: Any]) -> Void) {
        let center = UNUserNotificationCenter.current()
        let replace = {
            center.getPendingNotificationRequests { requests in
                let ours = requests.map(\.identifier).filter { $0.hasPrefix(Self.prefix) }
                center.removePendingNotificationRequests(withIdentifiers: ours)
                for item in items {
                    guard let key = item["key"] as? String, let at = item["at"] as? Double else { continue }
                    let request = UNNotificationRequest(identifier: Self.prefix + key, content: self.content(item),
                                                        trigger: self.trigger(at: Date(timeIntervalSince1970: at / 1000)))
                    center.add(request)
                }
                DispatchQueue.main.async { reply(["ok": true, "count": items.count]) }
            }
        }
        if items.isEmpty {
            replace()
            return
        }
        authorize { granted in
            guard granted else {
                DispatchQueue.main.async { reply(["ok": false, "error": "denied"]) }
                return
            }
            let snooze = UNNotificationAction(identifier: Self.snoozeAction, title: snoozeLabel, options: [])
            center.setNotificationCategories([UNNotificationCategory(identifier: Self.category, actions: [snooze], intentIdentifiers: [])])
            replace()
        }
    }

    func test(title: String, body: String, reply: @escaping ([String: Any]) -> Void) {
        authorize { granted in
            guard granted else {
                DispatchQueue.main.async { reply(["ok": false, "error": "denied"]) }
                return
            }
            let content = self.content(["title": title, "body": body])
            let request = UNNotificationRequest(identifier: "lowstate-test", content: content,
                                                trigger: UNTimeIntervalNotificationTrigger(timeInterval: 2, repeats: false))
            UNUserNotificationCenter.current().add(request)
            DispatchQueue.main.async { reply(["ok": true]) }
        }
    }

    func takePending() -> [String: Any]? {
        defer { pendingOpen = nil }
        return pendingOpen
    }

    // ---------- UNUserNotificationCenterDelegate ----------

    // Shown as a banner also while the app is open.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let request = response.notification.request
        let info = request.content.userInfo
        if response.actionIdentifier == Self.snoozeAction {
            let key = info["key"] as? String ?? request.identifier
            let again = UNNotificationRequest(identifier: Self.snoozePrefix + key, content: request.content,
                                              trigger: UNTimeIntervalNotificationTrigger(timeInterval: 10 * 60, repeats: false))
            center.add(again)
        } else if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
                  let iso = info["iso"] as? String, !iso.isEmpty {
            pendingOpen = ["iso": iso, "action": info["action"] as? String ?? ""]
            // If the page is already running it asks for the day now; on a
            // cold start it asks once it has loaded.
            DispatchQueue.main.async {
                self.webView?.evaluateJavaScript("window.lowstateCheckNotification && window.lowstateCheckNotification()", completionHandler: nil)
            }
        }
        completionHandler()
    }
}
