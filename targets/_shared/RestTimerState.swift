import Foundation

/// The rest timer. The iPhone app, lock screen and watch each hold a copy. The
/// countdown and the rest length are stamped separately with when they last
/// changed, and the newest of each wins. So a late or repeated update can never
/// undo a newer one, and changing the length on a device that hasn't caught up
/// can't cancel a rest. src/liveTimer.ts has the same fields for JS.
struct RestTimerState: Codable, Hashable {
    /// True from start until stop. It stays true when a countdown runs out by
    /// itself, because nothing may be awake to change it: use isCounting().
    var isRunning = false
    /// When the countdown ends, or when it ended or was stopped.
    var endTimeMs: Int64 = 0
    /// Length of this countdown, including time added to it.
    var totalSeconds = 90
    /// The rest length that's set, which the next countdown starts from.
    var durationSeconds = 90
    /// When someone last changed the countdown. 0 if nobody has yet.
    var changedAtMs: Int64 = 0
    /// When someone last changed durationSeconds. 0 if nobody has yet.
    var durationChangedAtMs: Int64 = 0

    static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    var endTime: Date { Date(timeIntervalSince1970: Double(endTimeMs) / 1000) }

    /// The whole countdown. It stays the same for as long as the timer runs, so
    /// the system can animate the digits and ring without a new render.
    var countdown: ClosedRange<Date> {
        endTime.addingTimeInterval(-Double(max(totalSeconds, 1)))...endTime
    }

    func isCounting(at date: Date = Date()) -> Bool { isRunning && endTime > date }

    /// Marks whatever differs from `previous` as the newest change, even if the
    /// other device's clock is ahead.
    func stamped(after previous: RestTimerState) -> RestTimerState {
        var state = self
        if isRunning != previous.isRunning || endTimeMs != previous.endTimeMs
            || totalSeconds != previous.totalSeconds {
            state.changedAtMs = max(Self.nowMs(), previous.changedAtMs + 1)
        }
        if durationSeconds != previous.durationSeconds {
            state.durationChangedAtMs = max(Self.nowMs(), previous.durationChangedAtMs + 1)
        }
        return state
    }

    /// The newest countdown and the newest rest length of the two.
    func merging(_ other: RestTimerState) -> RestTimerState {
        var state = self
        if other.changedAtMs > changedAtMs { state.takeCountdown(from: other) }
        if other.durationChangedAtMs > durationChangedAtMs { state.takeDuration(from: other) }
        return state
    }

    mutating func takeCountdown(from other: RestTimerState) {
        isRunning = other.isRunning
        endTimeMs = other.endTimeMs
        totalSeconds = other.totalSeconds
        changedAtMs = other.changedAtMs
    }

    mutating func takeDuration(from other: RestTimerState) {
        durationSeconds = other.durationSeconds
        durationChangedAtMs = other.durationChangedAtMs
    }
}

// MARK: - Changes a person can make

extension RestTimerState {
    /// Same limits as the Timer tab on the iPhone
    static let durationRange = 5...300
    /// The lengths offered as buttons on the watch
    static let presets = [60, 90, 120, 150]

    func started() -> RestTimerState {
        var state = self
        state.isRunning = true
        state.totalSeconds = durationSeconds
        state.endTimeMs = Self.nowMs() + Int64(durationSeconds) * 1000
        return state
    }

    func stopped() -> RestTimerState {
        var state = self
        state.isRunning = false
        state.endTimeMs = Self.nowMs()
        return state
    }

    /// Lengthens or shortens the current countdown, not the rest length that's set.
    func adding(_ seconds: Int) -> RestTimerState {
        var state = self
        state.endTimeMs += Int64(seconds) * 1000
        state.totalSeconds = max(totalSeconds + seconds, 1)
        return state
    }

    func settingDuration(_ seconds: Int) -> RestTimerState {
        var state = self
        state.durationSeconds = min(
            max(seconds, Self.durationRange.lowerBound), Self.durationRange.upperBound)
        return state
    }
}

// MARK: - Saving and sending

extension RestTimerState {
    private static let key = "restTimer"

    static func load() -> RestTimerState {
        UserDefaults.standard.dictionary(forKey: key).flatMap(RestTimerState.init) ?? RestTimerState()
    }

    func save() {
        UserDefaults.standard.set(dictionary, forKey: Self.key)
    }

    /// For JS, WatchConnectivity and UserDefaults, which all take plain values.
    var dictionary: [String: Any] {
        [
            "isRunning": isRunning,
            "endTimeMs": endTimeMs,
            "totalSeconds": totalSeconds,
            "durationSeconds": durationSeconds,
            "changedAtMs": changedAtMs,
            "durationChangedAtMs": durationChangedAtMs,
        ]
    }

    init?(_ dictionary: [String: Any]) {
        guard let isRunning = dictionary["isRunning"] as? Bool,
              let endTimeMs = dictionary["endTimeMs"] as? NSNumber,
              let totalSeconds = dictionary["totalSeconds"] as? NSNumber,
              let durationSeconds = dictionary["durationSeconds"] as? NSNumber,
              let changedAtMs = dictionary["changedAtMs"] as? NSNumber,
              let durationChangedAtMs = dictionary["durationChangedAtMs"] as? NSNumber
        else { return nil }
        self.init(
            isRunning: isRunning,
            endTimeMs: endTimeMs.int64Value,
            totalSeconds: totalSeconds.intValue,
            durationSeconds: durationSeconds.intValue,
            changedAtMs: changedAtMs.int64Value,
            durationChangedAtMs: durationChangedAtMs.int64Value
        )
    }
}
