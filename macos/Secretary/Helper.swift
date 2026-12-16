import Foundation

/// Bigger jobs by phone: Claude Code works in the one folder Joshua picked in the app. First it may only read, and it
/// sends back a plan. It edits files only once he has texted back the code that came with that plan (src/task.ts).
/// It never gets a shell, so it can't run, commit, push or install anything.
@MainActor
enum Helper {
    static var folder: URL? { UserDefaults.standard.string(forKey: "folder").map { URL(fileURLWithPath: $0) }.flatMap { FileManager.default.fileExists(atPath: $0.path) ? $0 : nil } }
    private static var busy: String?  // the job under way
    private static var planned: (id: String, session: String, folder: URL)?

    private static let claude: URL? = {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        return ["\(home)/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"].first { FileManager.default.isExecutableFile(atPath: $0) }.map { URL(fileURLWithPath: $0) }
    }()

    static var ready: Bool { folder != nil && claude != nil }

    /// Answers at once so the call can go on. The plan or the result comes later, through tell.
    static func start(_ action: String, id: String, text: String, tell: @escaping ([String: String]) -> Void) -> String {
        guard let claude else { return "Claude Code isn't installed on that Mac." }
        guard let folder else { return "Pick a folder for Claude in the Secretary app first." }
        guard busy == nil else { return "Claude is still on the last one." }
        var args: [String], place = folder
        if action == "task" {
            args = ["-p", "--permission-mode", "plan", "--tools", "Read,Glob,Grep", "--append-system-prompt",
                    "Joshua asked for this on the phone, so words may be misheard. Look around, then answer with only your plan, as a text message: plain words, no markdown, under 80 words, naming the files you would change. You can only edit files in this folder, never run commands, commit or push. If it can't be done that way or isn't clear, say so instead."]
        } else {
            guard let p = planned, p.id == id else { return "That plan is gone. Ask me again." }
            place = p.folder
            args = ["-p", "--resume", p.session, "--permission-mode", "acceptEdits", "--tools", "Read,Glob,Grep,Edit,Write", "--append-system-prompt",
                    "Joshua said yes to the plan. Do it now and nothing beyond it. Then answer with only what you changed, as a text message: plain words, no markdown, under 60 words."]
        }
        args += ["--output-format", "json", "--strict-mcp-config", "--setting-sources", ""]
        planned = nil
        busy = id
        let prompt = action == "task" ? text : "Yes, go ahead."
        Task {
            let out = await run(claude, args, in: place, prompt: prompt)
            busy = nil
            if action == "task", let out { planned = (id, out.session, place) }
            tell(["type": action == "task" && out != nil ? "plan" : "done", "id": id, "text": out?.text ?? "Claude couldn't finish that one."])
        }
        return action == "task" ? "Claude is looking into it. I'll text you the plan." : "Started. I'll text you when it's done."
    }

    private static func run(_ claude: URL, _ args: [String], in folder: URL, prompt: String) async -> (text: String, session: String)? {
        await withCheckedContinuation { done in
            DispatchQueue.global().async {
                let p = Process(), out = Pipe(), input = Pipe()
                p.executableURL = claude
                p.arguments = args
                p.currentDirectoryURL = folder
                p.standardOutput = out
                p.standardError = FileHandle.nullDevice
                p.standardInput = input
                guard (try? p.run()) != nil else { return done.resume(returning: nil) }
                // His words go in as input, so nothing he says can read as an option.
                input.fileHandleForWriting.write(Data(prompt.utf8))
                try? input.fileHandleForWriting.close()
                let limit = DispatchWorkItem { p.terminate() }
                DispatchQueue.global().asyncAfter(deadline: .now() + 900, execute: limit)
                let data = out.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                limit.cancel()
                guard let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any], j["is_error"] as? Bool != true,
                      let text = j["result"] as? String, let session = j["session_id"] as? String, !text.isEmpty else { return done.resume(returning: nil) }
                done.resume(returning: (text, session))
            }
        }
    }
}
