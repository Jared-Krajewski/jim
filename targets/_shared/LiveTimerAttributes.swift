import ActivityKit
import Foundation

// Shared between the main app target (used by ActivityKit to start/end)
// and the live-timer widget extension (used by SwiftUI to render the UI).
// @bacons/apple-targets links _shared/ files to both automatically.
struct LiveTimerAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        /// The absolute time when the rest timer ends.
        var endTime: Date
        /// Original duration in seconds (used by reset).
        var totalSeconds: Int
        /// Whether the timer is actively counting down.
        var isRunning: Bool
    }
}

extension LiveTimerAttributes.ContentState {

    /// The whole countdown. It stays the same for as long as the timer runs, so
    /// iOS can animate the digits and ring by itself without a new render.
    var countdown: ClosedRange<Date> {
        endTime.addingTimeInterval(-Double(max(totalSeconds, 1)))...endTime
    }

    /// Goes stale the moment a running countdown ends. iOS re-renders the
    /// activity then, even if the app is suspended or gone, which is what
    /// switches the lock screen to "Rest Complete" on time.
    @available(iOS 16.2, *)
    var activityContent: ActivityContent<Self> {
        ActivityContent(state: self, staleDate: isRunning ? endTime : nil)
    }
}
