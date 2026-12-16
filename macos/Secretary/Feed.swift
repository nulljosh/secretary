import Foundation

struct Line: Codable, Hashable {
    let who: String  // them, millie or note
    let text: String
    let at: Double
}

struct Call: Codable, Identifiable, Hashable {
    let sid: String
    let dir: String
    let who: String
    let at: Double
    let state: String
    var `private`: Bool?
    var answered: Double?
    var ended: Double?
    var status: String?
    var summary: String?
    let lines: [Line]

    var id: String { sid }
    var isLive: Bool { state != "ended" }
    var isPrivate: Bool { `private` ?? false }
    var date: Date { Date(timeIntervalSince1970: at / 1000) }
    var inbound: Bool { dir == "in" }

    var number: String {
        let d = who.filter(\.isNumber)
        guard d.count == 11, d.hasPrefix("1") else { return who.isEmpty ? "Unknown number" : who }
        let n = Array(d.dropFirst())
        return "\(String(n[0..<3])) \(String(n[3..<6])) \(String(n[6...]))"
    }

    /// Seconds talked so far, or in all once it's over. Nil if nobody picked up.
    func seconds(at now: Date) -> Int? {
        guard let answered else { return nil }
        return max(0, Int((ended ?? now.timeIntervalSince1970 * 1000) - answered) / 1000)
    }

    var outcome: String {
        switch status {
        case "no-answer": return "No answer"
        case "busy": return "Busy"
        case "failed": return "Couldn't connect"
        case "canceled": return "Cancelled"
        default: return "Ended"
        }
    }

    var transcript: String {
        lines.map { line in
            switch line.who {
            case "millie": return "Millie: \(line.text)"
            case "them": return "Them: \(line.text)"
            default: return "(\(line.text))"
            }
        }.joined(separator: "\n")
    }
}

private struct Message: Decodable {
    let type: String
    var calls: [Call]?
    var call: Call?
    var sid: String?
    var text: String?
    var id: String?
    var action: String?
}

@MainActor
final class Feed: ObservableObject {
    enum Link { case needsKey, badKey, connecting, connected, offline }

    @Published private(set) var calls: [Call] = []
    @Published private(set) var partials: [String: String] = [:]
    @Published private(set) var link: Link = .connecting
    @Published var selection: String?
    /// Whether Millie may use this Mac when Joshua asks on the phone. Off until it's switched on here.
    @Published var lends = UserDefaults.standard.bool(forKey: "lends") {
        didSet { UserDefaults.standard.set(lends, forKey: "lends"); ready() }
    }
    /// The one folder Claude may work in when he asks for something bigger. None until it's picked here.
    @Published var folder = UserDefaults.standard.string(forKey: "folder") {
        didSet { UserDefaults.standard.set(folder, forKey: "folder"); ready() }
    }
    private var socket: URLSessionWebSocketTask?

    private var loop: Task<Void, Never>?
    private var key = ""
    private let url: URL
    private static let keyFile = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".config/secretary/live-key")

    init(url: URL = URL(string: ProcessInfo.processInfo.environment["SECRETARY_URL"] ?? "wss://secretary.jaybulb.com/live")!) {
        self.url = url
    }

    var live: [Call] { calls.filter(\.isLive) }
    var selected: Call? { calls.first { $0.sid == selection } }

    func start() {
        loop?.cancel()
        let key = ProcessInfo.processInfo.environment["SECRETARY_KEY"]
            ?? (try? String(contentsOf: Self.keyFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let key, !key.isEmpty else { link = .needsKey; return }
        self.key = key
        link = .connecting
        loop = Task { [weak self] in
            var wait: UInt64 = 1
            while !Task.isCancelled {
                guard let self else { return }
                let began = Date()
                let refused = await self.listen(key: key)
                if Task.isCancelled { return }
                if refused { self.link = .badKey; return }
                self.link = .offline
                self.partials = [:]
                wait = Date().timeIntervalSince(began) > 60 ? 1 : min(wait * 2, 30)
                try? await Task.sleep(nanoseconds: wait * 1_000_000_000)
            }
        }
    }

    func save(key: String) throws {
        let dir = Self.keyFile.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try Data(key.trimmingCharacters(in: .whitespacesAndNewlines).utf8).write(to: Self.keyFile, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: Self.keyFile.path)
        start()
    }

    /// Has Millie stop and say this on the call right now. Returns what went wrong, or nil.
    func say(_ text: String, on call: Call) async -> String? {
        var parts = URLComponents(url: url.appendingPathComponent("say"), resolvingAgainstBaseURL: false)!
        parts.scheme = url.scheme == "ws" ? "http" : "https"
        var req = URLRequest(url: parts.url!, timeoutInterval: 10)
        req.httpMethod = "POST"
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONEncoder().encode(["sid": call.sid, "text": text])
        do {
            let (data, res) = try await URLSession.shared.data(for: req)
            if (res as? HTTPURLResponse)?.statusCode == 200 { return nil }
            return (try? JSONDecoder().decode([String: String].self, from: data))?["error"] ?? "That didn't go through."
        } catch {
            return "Couldn't reach Millie. Check the connection."
        }
    }

    /// Stays until the connection drops. True if the key was turned down.
    private func listen(key: String) async -> Bool {
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        let task = URLSession.shared.webSocketTask(with: req)
        task.maximumMessageSize = 16 << 20
        task.resume()
        socket = task
        // A dead connection can look open for minutes, so ask every 20 seconds and hang up if nothing comes back.
        let heard = Heard()
        let pulse = Task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                if Task.isCancelled { return }
                if await heard.quiet(for: 45) { task.cancel(with: .goingAway, reason: nil); return }
                try? await task.send(.string("ping"))
            }
        }
        defer { pulse.cancel(); task.cancel(with: .goingAway, reason: nil) }
        do {
            while !Task.isCancelled {
                let message = try await withTaskCancellationHandler { try await task.receive() } onCancel: { task.cancel(with: .goingAway, reason: nil) }
                await heard.mark()
                if case .string(let text) = message, text != "pong" { take(text) }
            }
        } catch {
            return (task.response as? HTTPURLResponse)?.statusCode == 401
        }
        return false
    }

    private func ready() { tell(["type": "ready", "mac": lends ? Desk.name : "", "tasks": Helper.ready ? "yes" : "no"]) }

    private func tell(_ message: [String: String]) {
        guard let socket, let data = try? JSONEncoder().encode(message), let text = String(data: data, encoding: .utf8) else { return }
        Task { try? await socket.send(.string(text)) }
    }

    func take(_ text: String) {
        guard let m = try? JSONDecoder().decode(Message.self, from: Data(text.utf8)) else { return }
        switch m.type {
        case "calls":
            link = .connected
            if lends { ready() }
            calls = (m.calls ?? []).sorted { $0.at > $1.at }
            if selected == nil { selection = live.first?.sid ?? calls.first?.sid }
        case "call":
            guard let call = m.call else { return }
            // Their words just landed as a full line, or the call is over, so the half heard version goes.
            let before = calls.first { $0.sid == call.sid }
            if !call.isLive || call.lines.count != before?.lines.count { partials[call.sid] = nil }
            if let i = calls.firstIndex(where: { $0.sid == call.sid }) { calls[i] = call } else {
                calls.insert(call, at: 0)
                if selected?.isLive != true { selection = call.sid }  // jump to a new call, unless he's watching one
            }
        case "do":
            guard lends, let id = m.id, let action = m.action else { return }
            if action == "task" || action == "go" {
                let said = Helper.start(action, id: id, text: m.text ?? "") { [weak self] in self?.tell($0) }
                tell(["type": "did", "id": id, "text": said])
                return
            }
            Task { tell(["type": "did", "id": id, "text": await Desk.run(action, m.text ?? "")]) }
        case "partial":
            if let sid = m.sid { partials[sid] = m.text }
        default: break
        }
    }
}

private actor Heard {
    private var last = Date()
    func mark() { last = Date() }
    func quiet(for seconds: Double) -> Bool { Date().timeIntervalSince(last) > seconds }
}
