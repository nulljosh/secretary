import SwiftUI

extension Color {
    static let brand = Color(nsColor: NSColor(name: nil) { look in
        look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua
            ? NSColor(srgbRed: 0x3a / 255, green: 0x6e / 255, blue: 0xe0 / 255, alpha: 1)
            : NSColor(srgbRed: 0x08 / 255, green: 0x47 / 255, blue: 0xc4 / 255, alpha: 1)
    })
    // Fixed, because the system's own background takes a tint from the wallpaper in dark mode.
    static let page = Color(nsColor: NSColor(name: nil) { look in
        look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(srgbRed: 0.09, green: 0.094, blue: 0.106, alpha: 1) : .white
    })
    static let side = Color(nsColor: NSColor(name: nil) { look in
        look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(srgbRed: 0.122, green: 0.129, blue: 0.145, alpha: 1) : NSColor(srgbRed: 0.945, green: 0.95, blue: 0.96, alpha: 1)
    })
    static let bubble = Color(nsColor: NSColor(name: nil) { look in
        look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? NSColor(white: 1, alpha: 0.11) : NSColor(srgbRed: 0.91, green: 0.92, blue: 0.94, alpha: 1)
    })
}

@MainActor
struct MainView: View {
    @ObservedObject var feed: Feed

    var body: some View {
        NavigationSplitView {
            Sidebar(feed: feed).navigationSplitViewColumnWidth(min: 240, ideal: 270, max: 340)
        } detail: {
            Group { switch feed.link {
            case .needsKey, .badKey: KeyView(feed: feed)
            default:
                if let call = feed.selected {
                    CallView(call: call, partial: feed.partials[call.sid], say: { await feed.say($0, on: call) }).id(call.sid)
                } else {
                    Empty(title: "No calls yet", text: "When Millie picks up or dials, the call shows up here as it happens.")
                }
            } }
            .background(Color.page)
            .toolbarBackground(Color.page, for: .windowToolbar)
        }
    }
}

@MainActor
struct Sidebar: View {
    @ObservedObject var feed: Feed

    private var days: [(day: Date, calls: [Call])] {
        Dictionary(grouping: feed.calls.filter { !$0.isLive }) { Calendar.current.startOfDay(for: $0.date) }
            .map { ($0.key, $0.value) }.sorted { $0.0 > $1.0 }
    }

    var body: some View {
        List(selection: $feed.selection) {
            if !feed.live.isEmpty {
                Section("On now") { ForEach(feed.live) { Row(call: $0).tag($0.sid) } }
            }
            ForEach(days, id: \.day) { day in
                Section(title(day.day)) { ForEach(day.calls) { Row(call: $0).tag($0.sid) } }
            }
        }
        .listStyle(.sidebar)
        .scrollContentBackground(.hidden)
        .background(Color.side.ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) {
            VStack(alignment: .leading, spacing: 10) {
                Toggle(isOn: $feed.lends) { Text("Millie can use this Mac").font(.callout).frame(maxWidth: .infinity, alignment: .leading) }
                    .toggleStyle(.switch).controlSize(.mini)
                    .help("When you ask on the phone and read back a code, she can open and close apps, open a site, change the volume, play music or turn the screen off. Nothing else.")
                if feed.lends {
                    HStack(spacing: 6) {
                        Text("Claude works in").font(.callout)
                        Spacer()
                        Menu(feed.folder.map { URL(fileURLWithPath: $0).lastPathComponent } ?? "Nowhere") {
                            Button("Choose a Folder…", action: pick)
                            if feed.folder != nil { Button("Nowhere") { feed.folder = nil } }
                        }
                        .menuStyle(.borderlessButton).fixedSize().controlSize(.small)
                    }
                    .help("Ask on the phone for something bigger and Claude plans it here. It only changes files in this folder, and only after you text back the code that comes with the plan.")
                }
                HStack(spacing: 6) {
                    Circle().fill(feed.link == .connected ? Color.green : Color.orange).frame(width: 7, height: 7)
                    Text(status).font(.callout).foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
        }
    }

    private func pick() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "Let Claude Work Here"
        if panel.runModal() == .OK, let url = panel.url { feed.folder = url.path }
    }

    private var status: String {
        switch feed.link {
        case .connected: return "Listening for calls"
        case .connecting: return "Connecting"
        case .offline: return "Offline, trying again"
        case .needsKey, .badKey: return "Needs a key"
        }
    }

    private func title(_ day: Date) -> String {
        if Calendar.current.isDateInToday(day) { return "Today" }
        if Calendar.current.isDateInYesterday(day) { return "Yesterday" }
        return day.formatted(.dateTime.weekday(.wide).month().day())
    }
}

@MainActor
struct Row: View {
    let call: Call

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Image(systemName: call.inbound ? "phone.arrow.down.left" : "phone.arrow.up.right")
                .font(.system(size: 11, weight: .medium)).foregroundStyle(.secondary).frame(width: 16)
                .accessibilityLabel(call.inbound ? "Incoming" : "Outgoing")
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(call.number).fontWeight(.medium).foregroundColor(Color(nsColor: .labelColor)).monospacedDigit().lineLimit(1)
                    Spacer(minLength: 4)
                    if call.isLive { LiveDot() } else {
                        Text(call.date.formatted(date: .omitted, time: .shortened)).font(.callout).foregroundStyle(.secondary)
                    }
                }
                Text(detail).font(.callout).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .padding(.vertical, 4)
    }

    private var detail: String {
        if call.isPrivate { return "Private case call" }
        if call.isLive { return call.lines.last?.text ?? (call.state == "ringing" ? "Ringing" : "Connected") }
        return call.summary ?? call.lines.last?.text ?? call.outcome
    }
}

struct LiveDot: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var dim = false
    var body: some View {
        Circle().fill(Color.red).frame(width: 8, height: 8).opacity(dim ? 0.35 : 1)
            .onAppear { if !still { withAnimation(.easeInOut(duration: 0.9).repeatForever()) { dim = true } } }
            .accessibilityLabel("Live")
    }
}

@MainActor
struct CallView: View {
    let call: Call
    let partial: String?
    var say: (String) async -> String? = { _ in nil }
    @State private var atBottom = true
    @State private var copied = false

    /// They've finished a sentence and Millie hasn't answered yet.
    private var thinking: Bool { call.state == "live" && partial == nil && call.lines.last?.who == "them" }

    var body: some View {
        VStack(spacing: 0) {
            header
            Divider()
            if call.isPrivate {
                Empty(title: "Private case call", text: "Calls about a case aren't shown here.")
            } else if call.lines.isEmpty && partial == nil {
                Empty(title: call.isLive ? (call.state == "ringing" ? "Ringing" : "Connected") : call.outcome,
                      text: call.isLive ? "Words appear here as they're said." : "Nothing was said on this call.")
            } else {
                thread
            }
            if call.state == "live" && !call.isPrivate { SayBar(say: say) }
        }
        .toolbar {
            Button {
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(call.transcript, forType: .string)
                copied = true
                Task { try? await Task.sleep(nanoseconds: 1_500_000_000); copied = false }
            } label: { Label(copied ? "Copied" : "Copy transcript", systemImage: copied ? "checkmark" : "doc.on.doc") }
            .help("Copy transcript").disabled(call.lines.isEmpty)
        }
    }

    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 3) {
                Text(call.number).font(.title2.weight(.semibold)).monospacedDigit().textSelection(.enabled)
                Text("\(call.inbound ? "Called Millie" : "Millie called"), \(call.date.formatted(date: .abbreviated, time: .shortened))")
                    .foregroundStyle(.secondary)
            }
            Spacer()
            TimelineView(.periodic(from: .now, by: 1)) { tick in
                HStack(spacing: 7) {
                    if call.isLive { LiveDot() }
                    Text(clock(tick.date)).monospacedDigit().foregroundStyle(call.isLive ? .primary : .secondary)
                }
            }
        }
        .padding(.horizontal, 24).padding(.vertical, 16)
    }

    private func clock(_ now: Date) -> String {
        guard let s = call.seconds(at: now) else { return call.isLive ? "Ringing" : call.outcome }
        let time = String(format: "%d:%02d", s / 60, s % 60)
        return call.isLive ? time : "\(call.outcome), \(time)"
    }

    private var thread: some View {
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(spacing: 0) {
                    if let summary = call.summary {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Summary").font(.callout.weight(.semibold)).foregroundStyle(.secondary)
                            Text(summary).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(14)
                        .background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                        .padding(.bottom, 20)
                    }
                    ForEach(Array(call.lines.enumerated()), id: \.offset) { i, line in
                        Bubble(who: line.who, text: line.text, first: i == 0 || call.lines[i - 1].who != line.who)
                            .padding(.top, i == 0 ? -14 : 0)
                    }
                    if let partial { Bubble(who: "them", text: partial, first: call.lines.last?.who != "them", talking: true) }
                    if thinking { Thinking() }
                    Color.clear.frame(height: 1).id("end").onAppear { atBottom = true }.onDisappear { atBottom = false }
                }
                .padding(24)
                .frame(maxWidth: 760).frame(maxWidth: .infinity)
            }
            .onAppear { if call.isLive { scroll.scrollTo("end", anchor: .bottom) } }
            .onChange(of: call.lines.count) { _ in follow(scroll) }
            .onChange(of: partial) { _ in follow(scroll) }
        }
    }

    /// Keeps up with the call, but never yanks him down while he's reading back.
    private func follow(_ scroll: ScrollViewProxy) {
        guard call.isLive, atBottom else { return }
        DispatchQueue.main.async { withAnimation(.easeOut(duration: 0.2)) { scroll.scrollTo("end", anchor: .bottom) } }
    }
}

/// Type a line and Millie stops what she's doing and says it, word for word.
@MainActor
struct SayBar: View {
    let say: (String) async -> String?
    @State private var text = ""
    @State private var sending = false
    @State private var problem: String?
    @FocusState private var focused: Bool

    private var line: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let problem { Text(problem).font(.callout).foregroundStyle(.red).padding(.horizontal, 14) }
            HStack(alignment: .bottom, spacing: 8) {
                TextField("Cut in and have Millie say…", text: $text, axis: .vertical)
                    .textFieldStyle(.plain).font(.system(size: 15)).lineLimit(1...4)
                    .focused($focused).onSubmit { send() }
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(Color.bubble, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                Button { send() } label: {
                    Image(systemName: "arrow.up").font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 36, height: 36).background(Color.brand, in: Circle()).contentShape(Circle())
                }
                .buttonStyle(.plain).disabled(line.isEmpty || sending).opacity(line.isEmpty || sending ? 0.4 : 1)
                .help("Say it on the call").accessibilityLabel("Say it on the call")
            }
        }
        .frame(maxWidth: 712).frame(maxWidth: .infinity)
        .padding(.horizontal, 24).padding(.vertical, 12)
        .overlay(alignment: .top) { Divider() }
        .onChange(of: text) { if $0.count > 400 { text = String($0.prefix(400)) } }
    }

    private func send() {
        let words = line
        guard !words.isEmpty, !sending else { return }
        sending = true; problem = nil
        Task {
            problem = await say(words)
            if problem == nil { text = "" }
            sending = false; focused = true
        }
    }
}

struct Bubble: View {
    let who: String
    let text: String
    let first: Bool
    var talking = false

    var body: some View {
        if who == "note" {
            Text(text).font(.callout).foregroundStyle(.secondary).frame(maxWidth: .infinity).padding(.top, 14)
        } else {
            let millie = who == "millie"
            VStack(alignment: millie ? .trailing : .leading, spacing: 4) {
                if first { Text(millie ? "Millie" : "Them").font(.callout).foregroundStyle(.secondary).padding(.horizontal, 12) }
                Text(talking ? text + " …" : text)
                    .font(.system(size: 15)).lineSpacing(2).textSelection(.enabled)
                    .foregroundStyle(millie ? Color.white : talking ? Color.secondary : Color.primary)
                    .padding(.horizontal, 14).padding(.vertical, 9)
                    .background(millie ? Color.brand : Color.bubble, in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: millie ? .trailing : .leading)
            .padding(millie ? .leading : .trailing, 80)
            .padding(.top, first ? 14 : 4)
            .accessibilityElement(children: .combine)
        }
    }
}

struct Thinking: View {
    var body: some View {
        Text("Millie is answering").font(.callout).foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .trailing).padding(.horizontal, 12).padding(.top, 14)
    }
}

struct Empty: View {
    let title: String
    let text: String
    var body: some View {
        VStack(spacing: 6) {
            Text(title).font(.title3.weight(.semibold))
            Text(text).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .padding(40).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

@MainActor
struct KeyView: View {
    @ObservedObject var feed: Feed
    @State private var key = ""
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Connect to Millie").font(.title2.weight(.semibold))
            Text(feed.link == .badKey
                 ? "That key didn't work. Run macos/build.sh install in the Secretary folder to make a new one, or paste one here."
                 : "Run macos/build.sh install in the Secretary folder and it sets the key for you, or paste one here.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                SecureField("Key", text: $key).textFieldStyle(.roundedBorder).onSubmit { connect() }
                Button("Connect") { connect() }.keyboardShortcut(.defaultAction).disabled(key.isEmpty)
            }
            if let problem { Text(problem).foregroundStyle(.red) }
        }
        .frame(maxWidth: 420).padding(40).frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func connect() {
        do { try feed.save(key: key); problem = nil } catch { problem = "Couldn't save the key: \(error.localizedDescription)" }
    }
}
