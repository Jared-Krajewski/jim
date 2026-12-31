import SwiftUI

@main
struct JimWatchApp: App {
    @StateObject private var timer = WatchTimer()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            TimerView()
                .environmentObject(timer)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { timer.refresh() }
        }
    }
}
