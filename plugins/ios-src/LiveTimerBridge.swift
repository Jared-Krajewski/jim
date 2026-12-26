import ActivityKit
import Foundation
import UIKit
import UserNotifications

/// Native module that starts, updates, and ends a LiveTimerAttributes Live Activity.
/// Called from JS via NativeModules.LiveTimerBridge.
///
/// LiveTimerAttributes is defined in targets/_shared/LiveTimerAttributes.swift,
/// which @bacons/apple-targets links into the main app target automatically.
@objc(LiveTimerBridge)
class LiveTimerBridge: NSObject {

    /// Activities that can still be updated. Ended ones stay in
    /// Activity.activities until the system removes them.
    @available(iOS 16.2, *)
    private static func liveTimers() -> [Activity<LiveTimerAttributes>] {
        Activity<LiveTimerAttributes>.activities.filter {
            $0.activityState == .active || $0.activityState == .stale
        }
    }

    @available(iOS 16.2, *)
    private static func endAllActivitiesImmediately() async {
        await withTaskGroup(of: Void.self) { group in
            for activity in Activity<LiveTimerAttributes>.activities {
                group.addTask {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
            }
        }
    }

    /// Clears the timer when the app is closed from the app switcher: the
    /// lock-screen activity and the "Rest complete" alert that would follow it.
    /// Called from applicationWillTerminate, so it blocks until both are gone.
    /// iOS doesn't call that for an app it had already suspended.
    @objc
    static func endAllActivitiesImmediatelySynchronously() {
        UNUserNotificationCenter.current()
            .removePendingNotificationRequests(withIdentifiers: ["rest-timer"])

        guard #available(iOS 16.2, *) else { return }

        let semaphore = DispatchSemaphore(value: 0)
        Task.detached(priority: .userInitiated) {
            await endAllActivitiesImmediately()
            // Removing is asynchronous. Reading back waits until it's done.
            _ = await UNUserNotificationCenter.current().pendingNotificationRequests()
            semaphore.signal()
        }

        _ = semaphore.wait(timeout: .now() + 2.0)
    }

    // MARK: - Staying awake in the background

    private var backgroundTask: UIBackgroundTaskIdentifier = .invalid

    override init() {
        super.init()
        let center = NotificationCenter.default
        center.addObserver(
            self, selector: #selector(stayAwake),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
        center.addObserver(
            self, selector: #selector(allowSleep),
            name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    /// iOS suspends the app seconds after it leaves the screen, and doesn't tell
    /// a suspended app that it was closed. While a timer is showing, ask for the
    /// extra time iOS allows (just under 30 seconds), so that closing the app soon
    /// after leaving it still clears the lock screen.
    @objc private func stayAwake() {
        guard #available(iOS 16.2, *), backgroundTask == .invalid,
              !Self.liveTimers().isEmpty else { return }
        let task = UIApplication.shared.beginBackgroundTask(withName: "Rest timer") { [weak self] in
            self?.allowSleep()
        }
        backgroundTask = task
        // Finish before the limit: iOS terminates apps that run into it.
        DispatchQueue.main.asyncAfter(deadline: .now() + 25) { [weak self] in
            if self?.backgroundTask == task { self?.allowSleep() }
        }
    }

    @objc private func allowSleep() {
        guard backgroundTask != .invalid else { return }
        let task = backgroundTask
        backgroundTask = .invalid
        UIApplication.shared.endBackgroundTask(task)
    }

    // MARK: - Start (or update if one already exists)

    @objc(startActivity:totalSeconds:resolve:reject:)
    func startActivity(
        _ endTimeMs: Double,
        totalSeconds: Int,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard #available(iOS 16.2, *) else {
            resolve(NSNull())
            return
        }

        let endTime = Date(timeIntervalSince1970: endTimeMs / 1000.0)
        let state = LiveTimerAttributes.ContentState(endTime: endTime, totalSeconds: totalSeconds, isRunning: true)

        Task {
            // Reuse the activity that's already showing, so the lock screen and
            // Dynamic Island switch to the new countdown in place.
            let showing = Self.liveTimers()
            if let current = showing.first {
                await current.update(state.activityContent)
                for extra in showing.dropFirst() {
                    await extra.end(nil, dismissalPolicy: .immediate)
                }
                resolve(current.id)
                return
            }

            do {
                let activity = try Activity<LiveTimerAttributes>.request(
                    attributes: LiveTimerAttributes(),
                    content: state.activityContent,
                    pushType: nil
                )
                resolve(activity.id)
            } catch {
                reject("LIVE_ACTIVITY_ERROR", error.localizedDescription, error)
            }
        }
    }

    // MARK: - Update state

    @objc(updateActivity:totalSeconds:isRunning:resolve:reject:)
    func updateActivity(
        _ endTimeMs: Double,
        totalSeconds: Int,
        isRunning: Bool,
        resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard #available(iOS 16.2, *) else {
            resolve(NSNull())
            return
        }

        let endTime = Date(timeIntervalSince1970: endTimeMs / 1000.0)
        let state = LiveTimerAttributes.ContentState(endTime: endTime, totalSeconds: totalSeconds, isRunning: isRunning)

        Task {
            // A stopped timer keeps its activity, so it can be restarted from
            // the lock screen. JS or the terminate hook removes it later.
            for activity in Self.liveTimers() {
                await activity.update(state.activityContent)
            }
            resolve(NSNull())
        }
    }

    // MARK: - Get current activity state (for syncing app UI after widget interactions)

    @objc(getActivityState:reject:)
    func getActivityState(
        _ resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard #available(iOS 16.2, *) else {
            resolve(NSNull())
            return
        }

        if let activity = Self.liveTimers().first {
            let s = activity.content.state
            resolve([
                "isRunning": s.isRunning,
                "endTimeMs": s.endTime.timeIntervalSince1970 * 1000.0,
                "totalSeconds": s.totalSeconds
            ] as [String: Any])
        } else {
            resolve(NSNull())
        }
    }

    // MARK: - End

    @objc(endActivity:reject:)
    func endActivity(
        _ resolve: @escaping RCTPromiseResolveBlock,
        reject: @escaping RCTPromiseRejectBlock
    ) {
        guard #available(iOS 16.2, *) else {
            resolve(NSNull())
            return
        }

        Task {
            for activity in Activity<LiveTimerAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            resolve(NSNull())
        }
    }

    @objc static func requiresMainQueueSetup() -> Bool { false }
}

