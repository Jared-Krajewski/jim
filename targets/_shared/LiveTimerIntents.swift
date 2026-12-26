import ActivityKit
import AppIntents
import Foundation
import UserNotifications

/// Same identifier the app uses, so either side can replace the other's alert.
private let restNotificationID = "rest-timer"

@available(iOS 17.2, *)
private func liveTimers() -> [Activity<LiveTimerAttributes>] {
    Activity<LiveTimerAttributes>.activities.filter {
        $0.activityState == .active || $0.activityState == .stale
    }
}

// MARK: - Stop Timer Intent
// LiveActivityIntent (iOS 17.2+) is required for Button(intent:) to fire
// from the lock-screen banner. Plain AppIntent silently fails there.

@available(iOS 17.2, *)
struct StopTimerIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Stop Timer"
    // openAppWhenRun defaults to false for LiveActivityIntent

    func perform() async throws -> some IntentResult {
        for activity in liveTimers() {
            let stopped = LiveTimerAttributes.ContentState(
                endTime: Date(),
                totalSeconds: activity.content.state.totalSeconds,
                isRunning: false
            )
            await activity.update(stopped.activityContent)
        }
        // Cancel any pending timer alert so it doesn't fire after the user stopped.
        UNUserNotificationCenter.current()
            .removePendingNotificationRequests(withIdentifiers: [restNotificationID])
        return .result()
    }
}

// MARK: - Reset Timer Intent
// Restarts the countdown using the same original duration.

@available(iOS 17.2, *)
struct ResetTimerIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Reset Timer"

    func perform() async throws -> some IntentResult {
        var restarted: LiveTimerAttributes.ContentState?
        for activity in liveTimers() {
            let total = activity.content.state.totalSeconds
            let running = LiveTimerAttributes.ContentState(
                endTime: Date().addingTimeInterval(Double(total)),
                totalSeconds: total,
                isRunning: true
            )
            await activity.update(running.activityContent)
            restarted = running
        }

        // The JS app is suspended in the background and cannot schedule a
        // notification for this restarted timer — do it here instead.
        if let restarted {
            await scheduleRestNotification(at: restarted.endTime)
        }
        return .result()
    }

    private func scheduleRestNotification(at endTime: Date) async {
        let center = UNUserNotificationCenter.current()
        // Clear the previous alert, including a "Rest complete" that already
        // fired and is still sitting on the lock screen.
        center.removePendingNotificationRequests(withIdentifiers: [restNotificationID])
        center.removeDeliveredNotifications(withIdentifiers: [restNotificationID])

        let content = UNMutableNotificationContent()
        content.title = "Rest Timer"
        content.body = "Rest complete"
        // Use the same custom sound that plays in-app (only audible when
        // the mute switch is off — no Critical Alerts entitlement needed).
        content.sound = UNNotificationSound(
            named: UNNotificationSoundName("cat_meow_short.wav")
        )
        content.interruptionLevel = .timeSensitive

        let trigger = UNTimeIntervalNotificationTrigger(
            timeInterval: max(endTime.timeIntervalSinceNow, 1),
            repeats: false
        )
        try? await center.add(
            UNNotificationRequest(
                identifier: restNotificationID,
                content: content,
                trigger: trigger
            )
        )
    }
}
