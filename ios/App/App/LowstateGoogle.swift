import AuthenticationServices
import CryptoKit
import Foundation
import Security
import UIKit

// Google Drive for the iPhone/iPad, the same way the desktop app uses it
// (desktop-google.cjs): sign in once, then one file per device in the hidden
// "appDataFolder" that only Lowstate can see. The files belong to the Google
// Cloud project, so the computers' files (signed in with the project's
// desktop client) are the same ones seen here.
//
// Sign-in uses the system's web sheet with an iOS OAuth client (no secret;
// PKCE). The client ID comes from public/google-ios-client.json, a local
// file copied in at build time. The refresh token stays in this device's
// keychain, only for this app.
final class LowstateGoogle: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let scope = "https://www.googleapis.com/auth/drive.appdata"
    private static let authURL = "https://accounts.google.com/o/oauth2/v2/auth"
    private static let tokenURL = "https://oauth2.googleapis.com/token"
    private static let api = "https://www.googleapis.com/drive/v3"
    private static let upload = "https://www.googleapis.com/upload/drive/v3"
    private static let filePrefix = "lowstate-device-"
    private static let keychainService = "com.giupessota.lowstate.google"

    struct Failure: Error {
        let code: String
        let detail: String
        init(_ code: String, _ detail: String = "") {
            self.code = code
            self.detail = detail
        }
    }

    weak var anchor: UIViewController?
    private var session: ASWebAuthenticationSession?
    private var accessToken: String?
    private var accessUntil = Date.distantPast
    private let urlSession: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 20
        configuration.timeoutIntervalForResource = 40
        return URLSession(configuration: configuration)
    }()

    // ---------- client ----------

    private lazy var clientId: String? = {
        guard let url = Bundle.main.url(forResource: "google-ios-client", withExtension: "json", subdirectory: "public"),
              let data = try? Data(contentsOf: url),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = object["clientId"] as? String,
              id.range(of: #"^[\w.-]+\.apps\.googleusercontent\.com$"#, options: .regularExpression) != nil else { return nil }
        return id
    }()

    // "123-abc.apps.googleusercontent.com" → "com.googleusercontent.apps.123-abc"
    private var callbackScheme: String? {
        guard let clientId else { return nil }
        let id = clientId.replacingOccurrences(of: ".apps.googleusercontent.com", with: "")
        return "com.googleusercontent.apps.\(id)"
    }

    private var redirectURI: String? { callbackScheme.map { "\($0):/oauth2redirect" } }

    // ---------- keychain ----------

    private func keychainRead(_ account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func keychainWrite(_ account: String, _ value: String?) {
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.keychainService,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(base as CFDictionary)
        guard let value else { return }
        var item = base
        item[kSecValueData as String] = Data(value.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }

    private var refreshToken: String? {
        get { keychainRead("refresh") }
        set { keychainWrite("refresh", newValue) }
    }

    var account: String? {
        get { UserDefaults.standard.string(forKey: "lowstate.google.account") }
        set { UserDefaults.standard.set(newValue, forKey: "lowstate.google.account") }
    }

    func info() -> [String: Any] {
        [
            "configured": clientId != nil,
            "builtIn": true,
            "signedIn": refreshToken != nil,
            "account": account ?? NSNull(),
        ]
    }

    func signOut() {
        refreshToken = nil
        account = nil
        accessToken = nil
        accessUntil = .distantPast
    }

    // ---------- sign-in ----------

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        anchor?.view.window ?? ASPresentationAnchor()
    }

    private static func base64url(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    private static func random(_ count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return base64url(Data(bytes))
    }

    private static func sha256(_ text: String) -> Data {
        Data(SHA256.hash(data: Data(text.utf8)))
    }

    func login() async throws -> String? {
        guard let clientId, let callbackScheme, let redirectURI else { throw Failure("no-client") }
        cancelLogin()
        let verifier = Self.random(32)
        let challenge = Self.base64url(Self.sha256(verifier))
        let state = Self.random(16)
        var components = URLComponents(string: Self.authURL)!
        components.queryItems = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: redirectURI),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "scope", value: Self.scope),
            URLQueryItem(name: "prompt", value: "consent"),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "state", value: state),
        ]
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: components.url!, callbackURLScheme: callbackScheme) { url, error in
                if let url {
                    continuation.resume(returning: url)
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    continuation.resume(throwing: Failure("cancelled"))
                } else {
                    continuation.resume(throwing: Failure("failed", error?.localizedDescription ?? ""))
                }
            }
            session.presentationContextProvider = self
            self.session = session
            if !session.start() {
                continuation.resume(throwing: Failure("failed", "could not start"))
            }
        }
        session = nil
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value }
        if value("error") == "access_denied" { throw Failure("denied") }
        guard value("state") == state, let code = value("code") else { throw Failure("failed", "no code") }
        let body = try await postForm([
            "code": code,
            "client_id": clientId,
            "redirect_uri": redirectURI,
            "grant_type": "authorization_code",
            "code_verifier": verifier,
        ])
        guard let refresh = body["refresh_token"] as? String else { throw Failure("failed", "no refresh token") }
        refreshToken = refresh
        if let token = body["access_token"] as? String {
            accessToken = token
            accessUntil = Date().addingTimeInterval((body["expires_in"] as? Double ?? 3600) - 60)
        }
        // The address is only shown; syncing works without it.
        account = try? await fetchAccount()
        return account
    }

    func cancelLogin() {
        session?.cancel()
        session = nil
    }

    // ---------- requests ----------

    private func postForm(_ fields: [String: String]) async throws -> [String: Any] {
        var request = URLRequest(url: URL(string: Self.tokenURL)!)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        request.httpBody = fields.map { "\($0.key)=\($0.value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")" }
            .joined(separator: "&").data(using: .utf8)
        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await urlSession.data(for: request)
        } catch {
            throw Failure("unavailable", "network: \(error.localizedDescription)")
        }
        let body = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if (response as? HTTPURLResponse)?.statusCode != 200 {
            let error = body["error"] as? String ?? "status \((response as? HTTPURLResponse)?.statusCode ?? 0)"
            throw Failure(error == "invalid_grant" || error == "invalid_client" ? "auth" : "unavailable", error)
        }
        return body
    }

    private func token() async throws -> String {
        if let accessToken, accessUntil > Date() { return accessToken }
        guard let clientId, let refreshToken else { throw Failure("auth", "signed out") }
        let body = try await postForm([
            "client_id": clientId,
            "refresh_token": refreshToken,
            "grant_type": "refresh_token",
        ])
        guard let token = body["access_token"] as? String else { throw Failure("unavailable", "no access token") }
        accessToken = token
        accessUntil = Date().addingTimeInterval((body["expires_in"] as? Double ?? 3600) - 60)
        return token
    }

    private func request(_ url: String, method: String = "GET", contentType: String? = nil, body: Data? = nil, retry: Bool = true) async throws -> Data {
        let token = try await token()
        var request = URLRequest(url: URL(string: url)!)
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let contentType { request.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        request.httpBody = body
        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await urlSession.data(for: request)
        } catch {
            throw Failure("unavailable", "network: \(error.localizedDescription)")
        }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 && retry {
            accessToken = nil
            return try await self.request(url, method: method, contentType: contentType, body: body, retry: false)
        }
        if status == 401 { throw Failure("auth") }
        if !(200..<300).contains(status) { throw Failure("unavailable", "Drive \(status)") }
        return data
    }

    private func query(_ base: String, _ items: [String: String]) -> String {
        var components = URLComponents(string: base)!
        components.queryItems = items.map { URLQueryItem(name: $0.key, value: $0.value) }
        // "+" is a space for Google's query parser; keep it literal.
        return components.url!.absoluteString.replacingOccurrences(of: "+", with: "%2B")
    }

    private func fetchAccount() async throws -> String? {
        let data = try await request(query("\(Self.api)/about", ["fields": "user(emailAddress)"]))
        let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        return (body?["user"] as? [String: Any])?["emailAddress"] as? String
    }

    // ---------- Drive operations for the page's sync engine ----------

    func drive(_ message: [String: Any]) async throws -> Any {
        switch message["op"] as? String {
        case "list":
            let data = try await request(query("\(Self.api)/files", [
                "spaces": "appDataFolder",
                "q": "name contains '\(Self.filePrefix)' and trashed = false",
                "fields": "files(id,name,modifiedTime)",
                "pageSize": "100",
            ]))
            let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            return body?["files"] as? [[String: Any]] ?? []
        case "download":
            guard let id = message["id"] as? String, let escaped = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else { throw Failure("failed", "no id") }
            let data = try await request("\(Self.api)/files/\(escaped)?alt=media")
            return String(data: data, encoding: .utf8) ?? ""
        case "create":
            guard let name = message["name"] as? String, name.hasPrefix(Self.filePrefix), let content = message["content"] as? String else { throw Failure("failed", "bad file") }
            let boundary = "lowstate\(Self.random(8))"
            let metadata = try JSONSerialization.data(withJSONObject: ["name": name, "parents": ["appDataFolder"], "mimeType": "application/json"])
            let body = [
                "--\(boundary)", "Content-Type: application/json; charset=UTF-8", "",
                String(data: metadata, encoding: .utf8)!,
                "--\(boundary)", "Content-Type: application/json", "",
                content,
                "--\(boundary)--", "",
            ].joined(separator: "\r\n")
            let data = try await request("\(Self.upload)/files?uploadType=multipart&fields=id", method: "POST",
                                         contentType: "multipart/related; boundary=\(boundary)", body: Data(body.utf8))
            let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
            return parsed?["id"] as? String ?? NSNull()
        case "update":
            guard let id = message["id"] as? String, let escaped = id.addingPercentEncoding(withAllowedCharacters: .alphanumerics),
                  let content = message["content"] as? String else { throw Failure("failed", "bad file") }
            _ = try await request("\(Self.upload)/files/\(escaped)?uploadType=media", method: "PATCH",
                                  contentType: "application/json", body: Data(content.utf8))
            return true
        default:
            throw Failure("failed", "unknown op")
        }
    }
}
