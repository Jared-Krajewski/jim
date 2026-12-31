import Foundation
import React
import UIKit

/// Connects the rest timer to the app: to JS through
/// NativeModules.LiveTimerBridge, and to the watch and the app's life cycle.
///
/// The timer itself is in targets/live-timer/_shared/RestTimerCenter.swift.
@objc(LiveTimerBridge)
class LiveTimerBridge: RCTEventEmitter {

    private static let changedEvent = "restTimerChanged"
    private static weak var listening: LiveTimerBridge?

    // MARK: - App life cycle

    private static var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    /// Called from didFinishLaunching. iOS also launches the app in the
    /// background, without starting JS, for a lock screen button or a message
    /// from the watch. Both have to work then too.
    @MainActor
    @objc static func appDidLaunch() {
        let timer = RestTimerCenter.shared
        timer.isAppActive = { UIApplication.shared.applicationState == .active }
        timer.onChange = { state in
            listening?.sendEvent(withName: changedEvent, body: state.dictionary)
            RestTimerLink.shared.send(state)
        }
        RestTimerLink.shared.onReceive = { state in
            timer.merge(state)
            await timer.finishUpdating()
            return timer.state
        }
        RestTimerLink.shared.onConnect = { RestTimerLink.shared.send(timer.state) }
        RestTimerLink.shared.activate()

        let center = NotificationCenter.default
        center.addObserver(
            forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
        ) { _ in
            // Shows a timer started on the watch, or clears an old one
            MainActor.assumeIsolated { timer.updateActivity() }
        }
        center.addObserver(
            forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
        ) { _ in
            MainActor.assumeIsolated { stayAwake() }
        }
        center.addObserver(
            forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
        ) { _ in
            MainActor.assumeIsolated { allowSleep() }
        }
    }

    @MainActor
    @objc static func appWillTerminate() {
        RestTimerCenter.shared.clearBeforeTermination()
    }

    /// iOS suspends the app seconds after it leaves the screen, and doesn't tell
    /// a suspended app that it was closed. While a timer is showing, ask for the
    /// extra time iOS allows (just under 30 seconds), so that closing the app soon
    /// after leaving it still clears the lock screen.
    @MainActor
    private static func stayAwake() {
        guard #available(iOS 16.2, *), backgroundTask == .invalid,
              !RestTimerCenter.liveTimers().isEmpty else { return }
        let task = UIApplication.shared.beginBackgroundTask(withName: "Rest timer") {
            MainActor.assumeIsolated { allowSleep() }
        }
        backgroundTask = task
        // Finish before the limit: iOS terminates apps that run into it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 25) {
            if backgroundTask == task { allowSleep() }
        }
    }

    @MainActor
    private static func allowSleep() {
        guard backgroundTask != .invalid else { return }
        let task = backgroundTask
        backgroundTask = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }

    // MARK: - JS

    override static func requiresMainQueueSetup() -> Bool { false }
    override func supportedEvents() -> [String]! { [Self.changedEvent] }
    override func startObserving() { Self.listening = self }
    override func stopObserving() { if Self.listening === self { Self.listening = nil } }

    @objc(getTimer:reject:)
    func getTimer(
        _ resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        onMain { resolve(RestTimerCenter.shared.state.dictionary) }
    }

    /// Saves a countdown started or stopped in the app.
    @objc(setCountdown:)
    func setCountdown(_ timer: [String: Any]) {
        guard let state = RestTimerState(timer) else { return }
        onMain { RestTimerCenter.shared.setCountdown(from: state) }
    }

    /// Saves a rest length set in the app.
    @objc(setDuration:)
    func setDuration(_ timer: [String: Any]) {
        guard let state = RestTimerState(timer) else { return }
        onMain { RestTimerCenter.shared.setDuration(from: state) }
    }

    /// Runs calls from JS on the main thread, in the order they were made.
    private func onMain(_ work: @escaping @MainActor () -> Void) {
        DispatchQueue.main.async { MainActor.assumeIsolated { work() } }
    }
}
