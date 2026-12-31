import ActivityKit
import Foundation
import UserNotifications

/// Holds the rest timer on the iPhone, and keeps the lock screen and the "Rest
/// complete" alert matching it. The app, the lock screen buttons and the watch
/// all make their changes here.
///
/// Everything follows from `state`: after a change, the lock screen is redrawn
/// from whatever the state is by then. Updates that arrive close together can't
/// land in the wrong order and leave an old one showing.
@MainActor
final class RestTimerCenter {
    static let shared = RestTimerCenter()

    private(set) var state = RestTimerState.load()

    /// Set by the app when it launches.
    var onChange: (RestTimerState) -> Void = { _ in }
    var isAppActive: () -> Bool = { false }

    private static let alertID = "rest-timer"
    /// How long a finished timer stays on the lock screen, ready to be restarted.
    private static let finishedActivitySeconds: TimeInterval = 5 * 60

    // MARK: - Changing the timer

    /// Makes a change from a lock screen button.
    func change(_ edit: (RestTimerState) -> RestTimerState) {
        adopt(edit(state).stamped(after: state))
    }

    /// Takes over a countdown just started or stopped in the app. It's always the
    /// newest one, but can look older if the watch's clock is ahead.
    func setCountdown(from app: RestTimerState) {
        var next = state
        next.takeCountdown(from: app)
        next.changedAtMs = max(app.changedAtMs, state.changedAtMs + 1)
        adopt(next)
    }

    /// The same for a rest length just set in the app.
    func setDuration(from app: RestTimerState) {
        var next = state
        next.takeDuration(from: app)
        next.durationChangedAtMs = max(app.durationChangedAtMs, state.durationChangedAtMs + 1)
        adopt(next)
    }

    /// Takes over what was changed on the watch, unless it's newer here.
    func merge(_ other: RestTimerState) {
        let merged = state.merging(other)
        if merged != state { adopt(merged) }
    }

    private func adopt(_ newState: RestTimerState) {
        state = newState
        state.save()
        needsAlertUpdate = true
        update()
        onChange(state)
    }

    // MARK: - Updating the alert and lock screen

    private var updating: Task<Void, Never>?
    private var needsAlertUpdate = false
    private var needsActivityUpdate = false

    private func update() {
        needsActivityUpdate = true
        if updating == nil {
            updating = Task {
                while needsAlertUpdate || needsActivityUpdate {
                    if needsAlertUpdate {
                        needsAlertUpdate = false
                        await updateAlert()
                    }
                    needsActivityUpdate = false
                    if #available(iOS 16.2, *) { await drawActivity() }
                }
                updating = nil
            }
        }
        if #available(iOS 16.2, *) { scheduleFollowUp() }
    }

    /// Waits until the alert and the lock screen match the current state. In the
    /// background iOS can suspend the app as soon as it's done with a change.
    func finishUpdating() async {
        await updating?.value
    }

    // MARK: - "Rest complete" alert

    /// iOS shows this on the watch instead when the iPhone is locked.
    private func updateAlert() async {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.alertID])
        // A "Rest complete" that's still on the lock screen from last time
        center.removeDeliveredNotifications(withIdentifiers: [Self.alertID])
        guard state.isCounting() else { return }

        let content = UNMutableNotificationContent()
        content.title = "Rest Timer"
        content.body = "Rest complete"
        // Same sound as in the app. Silent if the mute switch is on.
        content.sound = UNNotificationSound(named: UNNotificationSoundName("cat_meow_short.wav"))
        // Breaks through Focus modes without needing Critical Alerts
        content.interruptionLevel = .timeSensitive
        let trigger = UNTimeIntervalNotificationTrigger(
            timeInterval: max(state.endTime.timeIntervalSinceNow, 0.1), repeats: false)
        try? await center.add(
            UNNotificationRequest(identifier: Self.alertID, content: content, trigger: trigger))
    }

    // MARK: - Lock screen

    private var followUp: Task<Void, Never>?
    /// The last change that was on the lock screen. Keeps the app from bringing
    /// back a timer that the user swiped away there.
    private var activityShownForMs: Int64?

    func updateActivity() { update() }

    @available(iOS 16.2, *)
    private func drawActivity() async {
        let drawn = state
        let showing = Self.liveTimers()

        // In the background this may be a lock screen button waking the app, about
        // to restart the timer or set its length. So the app only clears a finished
        // timer while it's open.
        if !drawn.isCounting(), isAppActive(),
           drawn.endTime.addingTimeInterval(Self.finishedActivitySeconds) <= Date() {
            await Self.endAllActivities()
            return
        }

        if let current = showing.first {
            activityShownForMs = drawn.changedAtMs
            await current.update(drawn.activityContent)
            for extra in showing.dropFirst() {
                await extra.end(nil, dismissalPolicy: .immediate)
            }
        } else if drawn.isCounting(), isAppActive(), activityShownForMs != drawn.changedAtMs {
            activityShownForMs = drawn.changedAtMs
            // iOS only lets an app that's open start one. Fails if the user has
            // turned Live Activities off, and the timer works without it.
            _ = try? Activity.request(
                attributes: LiveTimerAttributes(), content: drawn.activityContent, pushType: nil)
        }
    }

    /// While the app is awake, redraws the lock screen when the countdown ends
    /// (iOS waits for at least 2 minutes to do that itself), and clears it later.
    @available(iOS 16.2, *)
    private func scheduleFollowUp() {
        followUp?.cancel()
        let now = Date()
        let next = [state.endTime, state.endTime.addingTimeInterval(Self.finishedActivitySeconds)]
            .first { $0 > now }
        guard let next else { return }
        followUp = Task {
            try? await Task.sleep(nanoseconds: UInt64(next.timeIntervalSince(now) * 1_000_000_000))
            if !Task.isCancelled { updateActivity() }
        }
    }

    /// Activities that can still be updated. Ended ones stay in
    /// Activity.activities until the system removes them.
    @available(iOS 16.2, *)
    nonisolated static func liveTimers() -> [Activity<LiveTimerAttributes>] {
        Activity<LiveTimerAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
    }

    @available(iOS 16.2, *)
    nonisolated private static func endAllActivities() async {
        for activity in Activity<LiveTimerAttributes>.activities {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
    }

    // MARK: - Closing the app

    /// Clears the timer when the app is closed from the app switcher: the
    /// countdown, its lock screen activity and its alert. Called from
    /// applicationWillTerminate, so it blocks until they're gone. iOS doesn't
    /// call that for an app it had already suspended.
    func clearBeforeTermination() {
        if state.isCounting() {
            state = state.stopped().stamped(after: state)
            state.save()
            onChange(state)
        }
        UNUserNotificationCenter.current()
            .removePendingNotificationRequests(withIdentifiers: [Self.alertID])

        guard #available(iOS 16.2, *) else { return }
        let semaphore = DispatchSemaphore(value: 0)
        Task.detached(priority: .userInitiated) {
            await Self.endAllActivities()
            // Removing is asynchronous. Reading back waits until it's done.
            _ = await UNUserNotificationCenter.current().pendingNotificationRequests()
            semaphore.signal()
        }
        _ = semaphore.wait(timeout: .now() + 2.0)
    }
}
