import Foundation
import WatchConnectivity

/// Carries the rest timer between the iPhone and the watch. Files in this folder
/// are built into both apps. Without a paired watch, or if Jim isn't installed
/// on it, this does nothing.
///
/// Both sides send their whole timer and keep whichever is newest, so it doesn't
/// matter if an update arrives twice, late or not at all.
final class RestTimerLink: NSObject, WCSessionDelegate {
    static let shared = RestTimerLink()

    /// Takes in the other device's timer and returns this one's afterwards.
    /// Set this and onConnect before calling activate().
    var onReceive: @MainActor (RestTimerState) async -> RestTimerState = { $0 }
    /// Called when the other device can be reached, to send it this timer.
    var onConnect: @MainActor () -> Void = {}

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Sends the timer to the other device. `delivered` is called with false if
    /// it couldn't be reached. It then gets the timer the next time it can.
    func send(_ state: RestTimerState, delivered: @escaping @MainActor (Bool) -> Void = { _ in }) {
        func report(_ success: Bool) { Task { @MainActor in delivered(success) } }
        guard WCSession.isSupported() else { return report(false) }
        let session = WCSession.default
        guard session.activationState == .activated else { return report(false) }
        #if os(iOS)
        guard session.isPaired, session.isWatchAppInstalled else { return report(false) }
        #endif

        // Kept by the system, and delivered even if the other app isn't running
        try? session.updateApplicationContext(state.dictionary)

        guard session.isReachable else { return report(false) }
        session.sendMessage(state.dictionary) { [weak self] reply in
            report(true)
            self?.receive(reply)
        } errorHandler: { _ in
            report(false)
        }
    }

    private func receive(_ dictionary: [String: Any], reply: (([String: Any]) -> Void)? = nil) {
        guard let state = RestTimerState(dictionary) else {
            reply?([:])
            return
        }
        Task { @MainActor in
            let current = await onReceive(state)
            reply?(current.dictionary)
        }
    }

    // MARK: - WCSessionDelegate

    func session(
        _ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?
    ) {
        // Anything sent while this app wasn't running
        receive(session.receivedApplicationContext)
        connected()
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        if session.isReachable { connected() }
    }

    private func connected() {
        Task { @MainActor in onConnect() }
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        receive(context)
    }

    /// The watch's messages arrive here even if the iPhone app isn't open: iOS
    /// launches it in the background.
    func session(
        _ session: WCSession, didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        receive(message, reply: replyHandler)
    }

    #if os(iOS)
    /// Such as the watch app being installed
    func sessionWatchStateDidChange(_ session: WCSession) {
        connected()
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    /// The user switched to another watch.
    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }
    #endif
}
