import SwiftUI

@main
struct SecretaryApp: App {
    @StateObject private var feed = Feed()

    init() {
        // No wallpaper tint: in dark mode it turns the greys brown.
        UserDefaults.standard.set(true, forKey: "AppleReduceDesktopTinting")
    }

    var body: some Scene {
        Window("Secretary", id: "main") {
            MainView(feed: feed)
                .frame(minWidth: 720, minHeight: 440)
                .tint(.brand)
                .task { feed.start() }
                .onChange(of: feed.live.count) { n in NSApp.dockTile.badgeLabel = n > 0 ? "\(n)" : nil }
        }
        .defaultSize(width: 980, height: 660)
    }
}
