import ActivityKit
import Foundation

// Files in this folder are built into both the iPhone app (which starts and
// ends the Live Activity) and the live-timer widget extension (which draws it).
struct LiveTimerAttributes: ActivityAttributes {
    typealias ContentState = RestTimerState
}

extension RestTimerState {

    /// Goes stale the moment a running countdown ends. iOS re-renders the
    /// activity then, even if the app is suspended or gone, which is what
    /// switches the lock screen to "Rest Complete" on time.
    @available(iOS 16.2, *)
    var activityContent: ActivityContent<Self> {
        var shown = self
        // Nothing sets isRunning to false when a countdown runs out by itself
        shown.isRunning = isCounting()
        return ActivityContent(state: shown, staleDate: shown.isRunning ? endTime : nil)
    }
}
