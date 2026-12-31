import AppIntents

// The buttons on the lock screen, and on the watch where iOS mirrors the lock
// screen timer. LiveActivityIntent (iOS 17.2+) is required for
// Button(intent:) to fire there; a plain AppIntent silently fails. iOS runs
// these in the app's process, launching it in the background if needed.

@available(iOS 17.2, *)
struct StopTimerIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Stop Timer"

    func perform() async throws -> some IntentResult {
        await RestTimerCenter.shared.change { $0.stopped() }
        await RestTimerCenter.shared.finishUpdating()
        return .result()
    }
}

/// Starts the rest over, at the length that's set.
@available(iOS 17.2, *)
struct ResetTimerIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Reset Timer"

    func perform() async throws -> some IntentResult {
        await RestTimerCenter.shared.change { $0.started() }
        await RestTimerCenter.shared.finishUpdating()
        return .result()
    }
}

/// Sets the rest length, which the next rest starts from.
@available(iOS 17.2, *)
struct SetRestLengthIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Set Rest Length"

    @Parameter(title: "Seconds")
    var seconds: Int

    init() {}

    init(seconds: Int) {
        self.seconds = seconds
    }

    func perform() async throws -> some IntentResult {
        let seconds = seconds
        await RestTimerCenter.shared.change { $0.settingDuration(seconds) }
        await RestTimerCenter.shared.finishUpdating()
        return .result()
    }
}
