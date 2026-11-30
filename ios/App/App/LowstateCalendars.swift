import Foundation
import Security

// The native half of calendars on the iPhone/iPad (ios-calendars.js is the
// other): fetching a calendar's iCal feed — a page can't, the feeds have no
// CORS — and keeping things where they belong. The list of calendars holds
// their secret links, so it lives in the keychain, as does the password
// that seals the list for sync; the events cache is a plain file.
final class LowstateCalendars {
    private static let service = "com.giupessota.lowstate.calendars"
    private static let maxBytes = 10 * 1024 * 1024

    private let cacheFile: URL
    private let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 60
        configuration.httpAdditionalHeaders = ["User-Agent": "Lowstate", "Accept": "text/calendar, text/plain, */*"]
        return URLSession(configuration: configuration)
    }()

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        cacheFile = support.appendingPathComponent("Lowstate Data", isDirectory: true).appendingPathComponent("calendar-events.json")
    }

    // ---------- keychain ----------

    private func keychainRead(_ account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    @discardableResult
    private func keychainWrite(_ account: String, _ data: Data?) -> Bool {
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(base as CFDictionary)
        guard let data else { return true }
        var item = base
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    // ---------- what the page keeps here ----------

    func load() -> [String: Any] {
        let calendars = keychainRead("list").flatMap { try? JSONSerialization.jsonObject(with: $0) }
        let cache = (try? Data(contentsOf: cacheFile)).flatMap { try? JSONSerialization.jsonObject(with: $0) }
        let password = keychainRead("password").flatMap { String(data: $0, encoding: .utf8) }
        return [
            "calendars": calendars ?? NSNull(),
            "cache": cache ?? NSNull(),
            "password": password ?? NSNull(),
        ]
    }

    func write(_ name: String, _ value: Any?) -> Bool {
        guard let value, JSONSerialization.isValidJSONObject(value),
              let data = try? JSONSerialization.data(withJSONObject: value) else { return false }
        switch name {
        case "calendars":
            return keychainWrite("list", data)
        case "cache":
            do {
                try FileManager.default.createDirectory(at: cacheFile.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: cacheFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                return true
            } catch {
                return false
            }
        default:
            return false
        }
    }

    func setPassword(_ password: String?) -> Bool {
        keychainWrite("password", password.map { Data($0.utf8) })
    }

    // ---------- fetching ----------

    // Same rules and error codes as desktop-calendars.cjs fetchCalendar:
    // https only (webcal:// becomes https://), at most 10 MB, must be iCal.
    func fetch(_ input: String) async -> [String: Any] {
        var text = input.trimmingCharacters(in: .whitespacesAndNewlines)
        if let range = text.range(of: #"^webcals?://"#, options: [.regularExpression, .caseInsensitive]) {
            text.replaceSubrange(range, with: "https://")
        }
        guard let url = URL(string: text), url.scheme?.lowercased() == "https", url.host != nil else { return ["error": "invalid-url"] }
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(from: url)
        } catch let error as URLError where error.code == .timedOut {
            return ["error": "timeout"]
        } catch {
            return ["error": "network"]
        }
        if let final = response.url, final.scheme?.lowercased() != "https" { return ["error": "invalid-url"] }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status != 200 {
            return ["error": status == 401 || status == 403 ? "forbidden" : status == 404 ? "not-found" : "http"]
        }
        if data.count > Self.maxBytes { return ["error": "too-large"] }
        let body = String(decoding: data, as: UTF8.self)
        if body.range(of: "BEGIN:VCALENDAR", options: .caseInsensitive) == nil { return ["error": "not-calendar"] }
        return ["text": body]
    }
}
