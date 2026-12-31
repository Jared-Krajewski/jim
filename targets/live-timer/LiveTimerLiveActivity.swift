import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

struct LiveTimerLiveActivity: Widget {

    var body: some WidgetConfiguration {

        if #available(iOS 18.0, *) {
            // Uses WatchTimerActivityView on the watch. Without this, the watch
            // shows the Dynamic Island views, which have no buttons.
            return configuration.supplementalActivityFamilies([.small])
        } else {
            return configuration
        }
    }

    private var configuration: some WidgetConfiguration {

        ActivityConfiguration(for: LiveTimerAttributes.self) { context in

            if #available(iOS 18.0, *) {
                AdaptiveTimerActivityView(timer: TimerDisplay(context))
            } else {
                TimerActivityView(timer: TimerDisplay(context))
            }

        } dynamicIsland: { context in

            let timer = TimerDisplay(context)

            return DynamicIsland {

                DynamicIslandExpandedRegion(.center) {
                    DynamicIslandExpandedTimerView(timer: timer)
                }

            } compactLeading: {
                DynamicIslandCompactLeadingTimerView(timer: timer)

            } compactTrailing: {
                DynamicIslandCompactTrailingTimerView(timer: timer)

            } minimal: {
                DynamicIslandMinimalTimerView(timer: timer)
            }
        }
    }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/// What to draw for one render of the activity.
///
/// iOS only renders these views when the state changes or goes stale. In between
/// it advances the digits and ring itself, so they must be given the whole
/// countdown rather than a range that starts "now".
private struct TimerDisplay {

    let countdown: ClosedRange<Date>
    /// What the next countdown starts from
    let durationSeconds: Int
    let isFinished: Bool

    init(_ context: ActivityViewContext<LiveTimerAttributes>) {
        let state = context.state
        countdown = state.countdown
        durationSeconds = state.durationSeconds
        isFinished = context.isStale || !state.isCounting()
    }

    var accentColor: Color { isFinished ? .green : .blue }
}

private func formatSeconds(_ sec: Int) -> String {

    let m = sec / 60
    let s = sec % 60

    return "\(m):" + String(format: "%02d", s)
}

/// The counting digits, or the full duration once the timer has finished.
private struct TimerDigits: View {

    let timer: TimerDisplay

    var body: some View {

        Group {

            if timer.isFinished {

                Text(formatSeconds(timer.durationSeconds))

            } else {

                Text(
                    timerInterval: timer.countdown,
                    pauseTime: nil,
                    countsDown: true,
                    showsHours: false
                )
            }
        }
        .lineLimit(1)
        // iOS blurs text while swapping it by default, which looks out of focus.
        .contentTransition(.identity)
    }
}

// ── Lock Screen View ──────────────────────────────────────────────────────────

private struct TimerActivityView: View {

    let timer: TimerDisplay

    var body: some View {

        HStack(spacing: 12) {

            ZStack {

                Circle()
                    .fill(timer.accentColor.opacity(0.25))
                    .frame(width: 44, height: 44)

                Image(systemName: "timer")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundColor(timer.accentColor)
            }

            VStack(alignment: .leading, spacing: 2) {

                Text(timer.isFinished ? "Rest Complete" : "Rest Timer")
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(.white)

                TimerDigits(timer: timer)
                    .font(
                        .system(.title2, design: .monospaced, weight: .bold)
                    )
                    .monospacedDigit()
                    .foregroundColor(timer.isFinished ? .green : .white)
            }

            Spacer()

            if #available(iOS 17.2, *) {

                Button(intent: ResetTimerIntent()) {
                    ActionIcon(systemName: "arrow.counterclockwise", color: .blue)
                }
                .buttonStyle(.plain)

                if !timer.isFinished {

                    Button(intent: StopTimerIntent()) {
                        ActionIcon(systemName: "stop.fill", color: .red)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 12)
        // The background is dark in both light and dark mode, so the text above
        // is always white rather than .primary.
        .activityBackgroundTint(Color.black.opacity(0.55))
        .activitySystemActionForegroundColor(.white)
    }
}

private struct ActionIcon: View {

    let systemName: String
    let color: Color

    var body: some View {

        ZStack {

            Circle()
                .fill(color.opacity(0.25))
                .frame(width: 44, height: 44)

            Image(systemName: systemName)
                .font(.system(size: 17, weight: .semibold))
                .foregroundColor(color)
        }
        .contentShape(Circle())
    }
}

// ── Watch View ────────────────────────────────────────────────────────────────

/// iOS mirrors the lock screen timer to the watch, also when jim's own watch app
/// isn't installed there.
@available(iOS 18.0, *)
private struct AdaptiveTimerActivityView: View {

    @Environment(\.activityFamily) private var family

    let timer: TimerDisplay

    var body: some View {

        if family == .small {
            WatchTimerActivityView(timer: timer)
        } else {
            TimerActivityView(timer: timer)
        }
    }
}

/// Has to fit 152 x 69 points on the smallest watch. Setting a length doesn't
/// touch a running rest, the same as in the apps.
@available(iOS 18.0, *)
private struct WatchTimerActivityView: View {

    let timer: TimerDisplay

    var body: some View {

        VStack(spacing: 4) {

            HStack(spacing: 6) {

                TimerDigits(timer: timer)
                    .font(.system(size: 24, weight: .semibold, design: .rounded))
                    .monospacedDigit()
                    .minimumScaleFactor(0.7)
                    .foregroundColor(timer.isFinished ? .green : .white)
                    .frame(maxWidth: .infinity, alignment: .leading)

                if !timer.isFinished {

                    Button(intent: StopTimerIntent()) {
                        WatchActionLabel(systemName: "stop.fill", color: .red)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Stop")
                }

                Button(intent: ResetTimerIntent()) {
                    WatchActionLabel(
                        systemName: timer.isFinished ? "play.fill" : "arrow.counterclockwise",
                        color: .blue
                    )
                }
                .buttonStyle(.plain)
                .accessibilityLabel(timer.isFinished ? "Start" : "Start over")
            }

            HStack(spacing: 4) {

                ForEach(RestTimerState.presets, id: \.self) { seconds in

                    let isSelected = seconds == timer.durationSeconds

                    Button(intent: SetRestLengthIntent(seconds: seconds)) {

                        Text(formatSeconds(seconds))
                            .font(.system(size: 13, weight: .medium, design: .rounded))
                            .minimumScaleFactor(0.8)
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .foregroundColor(isSelected ? .black : .white)
                            .background(isSelected ? Color.white : Color.white.opacity(0.2))
                            .clipShape(Capsule())
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .activityBackgroundTint(.black)
    }
}

private struct WatchActionLabel: View {

    let systemName: String
    let color: Color

    var body: some View {

        Image(systemName: systemName)
            .font(.system(size: 13, weight: .semibold))
            .foregroundColor(color)
            .frame(width: 38, height: 28)
            .background(color.opacity(0.25))
            .clipShape(Capsule())
            .contentShape(Rectangle())
    }
}

// ── Dynamic Island Views ──────────────────────────────────────────────────────

private struct DynamicIslandExpandedTimerView: View {

    let timer: TimerDisplay

    var body: some View {

        HStack(spacing: 10) {

            Image(systemName: "timer")
                .font(.system(size: 18, weight: .bold))
                .foregroundColor(timer.accentColor)

            TimerDigits(timer: timer)
                .font(.system(size: 28, design: .monospaced).weight(.bold))
                .monospacedDigit()
                .foregroundColor(.white)
        }
    }
}

private struct DynamicIslandCompactLeadingTimerView: View {

    let timer: TimerDisplay

    var body: some View {

        if timer.isFinished {

            Image(systemName: "timer")
                .font(.system(size: 14, weight: .bold))
                .foregroundColor(.green)
                .frame(width: 18, height: 18)

        } else {

            ProgressView(
                timerInterval: timer.countdown,
                countsDown: true,
                label: { EmptyView() },
                currentValueLabel: { EmptyView() }
            )
            .progressViewStyle(.circular)
            .tint(.blue)
            .frame(width: 18, height: 18)
        }
    }
}

// When another app also has a Live Activity, iOS 27 squeezes the leading and
// trailing views side by side into roughly 55pt, so both are sized to fit that.
// Text(timerInterval:) is greedy, so it is capped with maxWidth and
// trailing-aligned instead of fixed-size.
private struct DynamicIslandCompactTrailingTimerView: View {

    let timer: TimerDisplay

    var body: some View {

        TimerDigits(timer: timer)
            .foregroundColor(timer.accentColor)
            .font(.system(size: 14, weight: .semibold).monospacedDigit())
            .multilineTextAlignment(.trailing)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: 36, alignment: .trailing)
    }
}

private struct DynamicIslandMinimalTimerView: View {

    let timer: TimerDisplay

    var body: some View {

        if timer.isFinished {

            Image(systemName: "timer")
                .font(.system(size: 22, weight: .bold))
                .foregroundColor(.green)

        } else {

            ProgressView(
                timerInterval: timer.countdown,
                countsDown: true,
                label: { EmptyView() },
                currentValueLabel: { EmptyView() }
            )
            .progressViewStyle(.circular)
            .tint(.blue)
        }
    }
}

// ── Preview Helpers ───────────────────────────────────────────────────────────

extension LiveTimerAttributes {

    static var preview: LiveTimerAttributes {
        LiveTimerAttributes()
    }
}

extension RestTimerState {

    static var running: RestTimerState { RestTimerState().started() }
    static var finished: RestTimerState { RestTimerState().started().stopped() }
}

// ── Previews ──────────────────────────────────────────────────────────────────

@available(iOS 17.2, *)
#Preview(
    "Lock Screen Running",
    as: .content,
    using: LiveTimerAttributes.preview
) {

    LiveTimerLiveActivity()

} contentStates: {

    RestTimerState.running
}

@available(iOS 17.2, *)
#Preview(
    "Lock Screen Stopped",
    as: .content,
    using: LiveTimerAttributes.preview
) {

    LiveTimerLiveActivity()

} contentStates: {

    RestTimerState.finished
}

@available(iOS 17.2, *)
#Preview(
    "Dynamic Island Compact",
    as: .dynamicIsland(.compact),
    using: LiveTimerAttributes.preview
) {

    LiveTimerLiveActivity()

} contentStates: {

    RestTimerState.running
}

@available(iOS 17.2, *)
#Preview(
    "Dynamic Island Minimal",
    as: .dynamicIsland(.minimal),
    using: LiveTimerAttributes.preview
) {

    LiveTimerLiveActivity()

} contentStates: {

    RestTimerState.running
}
