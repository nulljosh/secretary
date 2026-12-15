@preconcurrency import AppKit

/// What Millie may do on this Mac when Joshua asks on the phone: this list and nothing else. She can't type, click, read
/// the screen or run a command. The Worker has already checked it's him with a fresh code (src/desk.ts).
@MainActor
enum Desk {
    static var quiet = false  // tests open things without bringing them forward

    static var name: String { Host.current().localizedName ?? "this Mac" }

    static func run(_ action: String, _ what: String) async -> String {
        let what = what.trimmingCharacters(in: .whitespacesAndNewlines)
        switch action {
        case "open": return await open(what)
        case "close": return close(what)
        case "web": return await web(what)
        case "volume": return volume(what.lowercased())
        case "play": return play(what.lowercased())
        case "screen off":
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/pmset")
            p.arguments = ["displaysleepnow"]
            return (try? p.run()) != nil ? "The screen is off." : "The screen wouldn't turn off."
        case "what's open": return whatsOpen()
        default: return "I can't do that one on the Mac."
        }
    }

    // MARK: Apps

    private static let nicknames = ["email": "Mail", "my email": "Mail", "inbox": "Mail", "browser": "", "web browser": "", "internet": "",
                                    "settings": "System Settings", "texts": "Messages", "chrome": "Google Chrome", "files": "Finder", "app store connect": "Cyllene"]

    /// An app by the name he said: exact first, then the only one that contains it.
    static func find(_ said: String) -> URL? {
        let want = said.lowercased().replacingOccurrences(of: #"^(the|my) | app$"#, with: "", options: .regularExpression)
        let name = nicknames[want] ?? want
        if name.isEmpty { return NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com")!) }
        if name.lowercased() == "finder" { return URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app") }
        let home = FileManager.default.homeDirectoryForCurrentUser
        let folders = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", "/System/Cryptexes/App/System/Applications"].map { URL(fileURLWithPath: $0) } + [home.appendingPathComponent("Applications")]
        let apps = folders.flatMap { (try? FileManager.default.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil)) ?? [] }.filter { $0.pathExtension == "app" }
        let flat = { (s: String) in s.lowercased().filter(\.isLetter) + s.filter(\.isNumber) }
        let title = { (u: URL) in u.deletingPathExtension().lastPathComponent }
        guard !flat(name).isEmpty else { return nil }
        if let exact = apps.first(where: { flat(title($0)) == flat(name) }) { return exact }
        let close = apps.filter { flat(title($0)).contains(flat(name)) }
        return close.count == 1 ? close[0] : nil
    }

    private static func open(_ said: String) async -> String {
        guard let app = find(said) else { return "I couldn't find an app called \(said)." }
        let title = app.deletingPathExtension().lastPathComponent
        let how = NSWorkspace.OpenConfiguration()
        how.activates = !quiet
        how.hides = quiet
        do { _ = try await NSWorkspace.shared.openApplication(at: app, configuration: how); return "\(title) is open." } catch { return "\(title) wouldn't open." }
    }

    private static func close(_ said: String) -> String {
        guard let app = find(said) else { return "I couldn't find an app called \(said)." }
        let title = app.deletingPathExtension().lastPathComponent
        guard title != "Finder", title != "Secretary" else { return "I'll leave \(title) open." }
        guard let running = NSWorkspace.shared.runningApplications.first(where: { $0.bundleURL?.lastPathComponent == app.lastPathComponent }) else { return "\(title) isn't open." }
        // Asks like Command Q, so unsaved work still gets its question.
        return running.terminate() ? "I asked \(title) to close." : "\(title) wouldn't close."
    }

    private static func whatsOpen() -> String {
        let front = NSWorkspace.shared.frontmostApplication?.localizedName
        let names = NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }.compactMap(\.localizedName).filter { $0 != "Finder" && $0 != "Secretary" }
        guard !names.isEmpty else { return "Nothing is open." }
        let list = names.prefix(6).joined(separator: ", ") + (names.count > 6 ? " and \(names.count - 6) more" : "")
        return "Open now: \(list)." + (front.map { names.contains($0) ? " \($0) is in front." : "" } ?? "")
    }

    // MARK: Web

    /// "jaybulb dot com" is a site. Anything else is a search.
    static func address(_ said: String) -> URL? {
        let site = said.lowercased().replacingOccurrences(of: " dot ", with: ".").replacingOccurrences(of: #"^https?://"#, with: "", options: .regularExpression)
        if site.range(of: #"^([a-z0-9-]+\.)+[a-z]{2,}(/[a-z0-9/_-]*)?$"#, options: .regularExpression) != nil { return URL(string: "https://" + site) }
        var search = URLComponents(string: "https://www.google.com/search")!
        search.queryItems = [URLQueryItem(name: "q", value: said)]
        return said.isEmpty ? nil : search.url
    }

    private static func web(_ said: String) async -> String {
        guard let url = address(said) else { return "I didn't catch what to look up." }
        let how = NSWorkspace.OpenConfiguration()
        how.activates = !quiet
        do { _ = try await NSWorkspace.shared.open(url, configuration: how) } catch { return "The browser wouldn't open." }
        return url.host == "www.google.com" ? "I searched for \(said)." : "\(url.host ?? said) is up."
    }

    // MARK: Sound

    private static func volume(_ said: String) -> String {
        let now = Int(script("output volume of (get volume settings)")?.int32Value ?? 50)
        if said.contains("unmute") { _ = script("set volume without output muted"); return "Sound is back on." }
        if said.contains("mute") || said == "off" { _ = script("set volume with output muted"); return "Muted." }
        let to = Int(said.filter(\.isNumber)) ?? (said.contains("down") ? now - 20 : said.contains("up") ? now + 20 : now)
        let level = max(0, min(100, to))
        _ = script("set volume output volume \(level) without output muted")
        return "Volume is at \(level)."
    }

    private static func script(_ source: String) -> NSAppleEventDescriptor? {
        var error: NSDictionary?
        let out = NSAppleScript(source: source)?.executeAndReturnError(&error)
        return error == nil ? out : nil
    }

    /// The same signal as the play key on the keyboard, for whatever is playing.
    private static func play(_ said: String) -> String {
        typealias Send = @convention(c) (Int, NSDictionary?) -> Bool
        guard let lib = dlopen("/System/Library/PrivateFrameworks/MediaRemote.framework/MediaRemote", RTLD_NOW), let sym = dlsym(lib, "MRMediaRemoteSendCommand") else { return "I can't reach the player on this Mac." }
        let send = unsafeBitCast(sym, to: Send.self)
        let (command, done) = said.contains("pause") || said.contains("stop") ? (1, "Paused.") : said.contains("next") || said.contains("skip") ? (4, "Next one.") : said.contains("prev") || said.contains("back") ? (5, "Back one.") : (0, "Playing.")
        return send(command, nil) ? done : "Nothing is ready to play."
    }
}
