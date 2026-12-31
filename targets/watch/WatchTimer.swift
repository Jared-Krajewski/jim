import Foundation
import UserNotifications
import WatchKit

/// The watch's copy of the rest timer. Changes show here at once and are sent to
/// the iPhone, which updates its lock screen and schedules the "Rest complete"
/// alert. iOS delivers that alert to the watch while the iPhone is locked.
@MainActor
final class WatchTimer: ObservableObject {
    @Published private(set) var state = RestTimerState.load()
    @Published private(set) var isCounting = false

    private var finish: Task<Void, Never>?
    private var pendingSend: Task<Void, Never>?
    private let alertPresenter = AlertPresenter()

    init() {
        updateCountdown()
        let link = RestTimerLink.shared
        link.onReceive = { [weak self] other in
            guard let self else { return other }
            // The iPhone has this countdown or a newer one, so it alerts for it
            if other.changedAtMs >= state.changedAtMs { removeAlert() }
            let merged = state.merging(other)
            if merged != state { adopt(merged) }
            return state
        }
        link.onConnect = { [weak self] in self?.send() }
        link.activate()
        UNUserNotificationCenter.current().delegate = alertPresenter
    }

    /// Catches up after the app was asleep.
    func refresh() {
        updateCountdown()
        send()
    }

    // MARK: - Changes made on the watch

    func start() { change { $0.started() } }
    func stop() { change { $0.stopped() } }
    func add(_ seconds: Int) { change { $0.adding(seconds) } }

    func setDuration(_ seconds: Int) {
        guard seconds != state.durationSeconds else { return }
        // The crown goes through many values: send the one it stops at
        change(sendAfter: 0.5) { $0.settingDuration(seconds) }
    }

    private func change(sendAfter delay: Double = 0, _ edit: (RestTimerState) -> RestTimerState) {
        adopt(edit(state).stamped(after: state))
        pendingSend?.cancel()
        guard delay > 0 else { return send() }
        pendingSend = Task {
            try? await Task.sleep(for: .seconds(delay))
            if !Task.isCancelled { send() }
        }
    }

    private func adopt(_ newState: RestTimerState) {
        state = newState
        state.save()
        updateCountdown()
    }

    // MARK: - End of the rest

    private func updateCountdown() {
        finish?.cancel()
        isCounting = state.isCounting()
        guard isCounting else { return }
        let end = state.endTime
        finish = Task {
            try? await Task.sleep(for: .seconds(max(end.timeIntervalSinceNow, 0)))
            guard !Task.isCancelled else { return }
            isCounting = false
            // Late means the watch was asleep, and the alert has been. While the
            // wrist is down this may not be felt: see AlertPresenter.
            if end.timeIntervalSinceNow > -2 {
                WKInterfaceDevice.current().play(.notification)
            }
        }
    }

    // MARK: - iPhone

    /// Also brings back the iPhone's timer, if that one is newer.
    private func send() {
        RestTimerLink.shared.send(state) { [weak self] delivered in
            self?.updateAlert(iPhoneHasTimer: delivered)
        }
    }

    private func removeAlert() {
        UNUserNotificationCenter.current()
            .removePendingNotificationRequests(withIdentifiers: ["rest-timer"])
    }

    /// If the iPhone can't be reached, the watch has to alert by itself.
    private func updateAlert(iPhoneHasTimer: Bool) {
        removeAlert()
        let center = UNUserNotificationCenter.current()
        guard !iPhoneHasTimer, state.isCounting() else { return }

        let end = state.endTime
        Task {
            let allowed = try? await center.requestAuthorization(options: [.alert, .sound])
            let seconds = end.timeIntervalSinceNow
            guard allowed == true, seconds > 0, state.endTime == end, state.isRunning else { return }
            let content = UNMutableNotificationContent()
            content.title = "Rest Timer"
            content.body = "Rest complete"
            content.sound = .default
            content.interruptionLevel = .timeSensitive
            try? await center.add(
                UNNotificationRequest(
                    identifier: "rest-timer", content: content,
                    trigger: UNTimeIntervalNotificationTrigger(
                        timeInterval: seconds, repeats: false)))
        }
    }
}

/// Decides if "Rest complete" shows while this app is on screen, whether it comes
/// from the iPhone or the watch. In use, the app taps the wrist by itself. With
/// the wrist down watchOS can hold that back, so the alert has to do it.
private final class AlertPresenter: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        let isInUse = await MainActor.run { WKApplication.shared().applicationState == .active }
        return isInUse ? [] : [.banner, .sound]
    }
}
