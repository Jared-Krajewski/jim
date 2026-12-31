import SwiftUI

struct TimerView: View {
    @EnvironmentObject private var timer: WatchTimer

    var body: some View {
        NavigationStack {
            if timer.isCounting {
                CountdownView()
            } else {
                SetTimerView()
            }
        }
    }
}

extension Color {
    /// The app's accent and its dark mode text color (constants/Colors.ts). The
    /// accent alone is too dark to see on the watch's black background.
    static let jimGreen = Color(red: 0x39 / 255, green: 0x45 / 255, blue: 0x3E / 255)
    static let jimCream = Color(red: 0xE8 / 255, green: 0xD8 / 255, blue: 0xC9 / 255)
}

private func formatted(_ seconds: Int) -> String {
    "\(seconds / 60):" + String(format: "%02d", seconds % 60)
}

// MARK: - Counting down

private struct CountdownView: View {
    @EnvironmentObject private var timer: WatchTimer

    var body: some View {
        ZStack {
            // Redrawn often enough to look smooth. watchOS slows this down
            // by itself while the wrist is lowered.
            TimelineView(.animation(minimumInterval: 0.1)) { context in
                Ring(fraction: fractionLeft(at: context.date))
            }
            Text(timerInterval: timer.state.countdown, countsDown: true, showsHours: false)
                .font(.system(size: 38, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .minimumScaleFactor(0.6)
                .lineLimit(1)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
        }
        .padding(4)
        // The stop button sticks out above the other two
        .padding(.bottom, 12)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    timer.start()
                } label: {
                    Image(systemName: "arrow.counterclockwise")
                }
                .accessibilityLabel("Start over")
            }
            ToolbarItemGroup(placement: .bottomBar) {
                Button("−15") { timer.add(-15) }
                    .accessibilityLabel("Take off 15 seconds")
                Button {
                    timer.stop()
                } label: {
                    Image(systemName: "stop.fill")
                }
                .controlSize(.large)
                .tint(.red)
                .accessibilityLabel("Stop")
                Button("+15") { timer.add(15) }
                    .accessibilityLabel("Add 15 seconds")
            }
        }
    }

    private func fractionLeft(at date: Date) -> Double {
        let left = timer.state.endTime.timeIntervalSince(date)
        return min(max(left / Double(max(timer.state.totalSeconds, 1)), 0), 1)
    }
}

private struct Ring: View {
    let fraction: Double

    var body: some View {
        ZStack {
            Circle().stroke(.quaternary, lineWidth: 8)
            Circle()
                .trim(from: 0, to: fraction)
                .stroke(Color.jimCream, style: StrokeStyle(lineWidth: 8, lineCap: .round))
                .rotationEffect(.degrees(-90))
        }
    }
}

// MARK: - Setting the length

private struct SetTimerView: View {
    @EnvironmentObject private var timer: WatchTimer

    var body: some View {
        VStack(spacing: 8) {
            Text(formatted(timer.state.durationSeconds))
                .font(.system(size: 50, weight: .semibold, design: .rounded))
                .monospacedDigit()
                .focusable()
                .digitalCrownRotation(
                    crownValue,
                    from: Double(RestTimerState.durationRange.lowerBound),
                    through: Double(RestTimerState.durationRange.upperBound),
                    by: 5,
                    sensitivity: .medium,
                    isContinuous: false,
                    isHapticFeedbackEnabled: true
                )
                .accessibilityLabel("Rest length")

            HStack(spacing: 4) {
                ForEach(RestTimerState.presets, id: \.self) { seconds in
                    Button(formatted(seconds)) { timer.setDuration(seconds) }
                        .buttonStyle(
                            PresetStyle(isSelected: seconds == timer.state.durationSeconds))
                }
            }

            StartButton()
        }
        .navigationTitle("Rest")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var crownValue: Binding<Double> {
        Binding(
            get: { Double(timer.state.durationSeconds) },
            set: {
                // The iPhone can be set to a length between two steps, such as
                // 1:32. The crown resting on the step next to it isn't a change.
                let step = nearestStep(to: $0)
                if step != nearestStep(to: Double(timer.state.durationSeconds)) {
                    timer.setDuration(step)
                }
            }
        )
    }

    private func nearestStep(to seconds: Double) -> Int {
        let range = RestTimerState.durationRange
        return min(max(Int((seconds / 5).rounded()) * 5, range.lowerBound), range.upperBound)
    }
}

private struct StartButton: View {
    @EnvironmentObject private var timer: WatchTimer

    var body: some View {
        let button = Button("Start") { timer.start() }
            .buttonStyle(.borderedProminent)
            .tint(.jimGreen)
            .foregroundStyle(Color.jimCream)
            // The iPhone's Timer tab can be set to 0:00
            .disabled(timer.state.durationSeconds <= 0)
        // Pinching twice starts the rest without touching the watch
        if #available(watchOS 11.0, *) {
            button.handGestureShortcut(.primaryAction)
        } else {
            button
        }
    }
}

private struct PresetStyle: ButtonStyle {
    let isSelected: Bool

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 13, weight: .medium, design: .rounded))
            .frame(maxWidth: .infinity, minHeight: 30)
            .foregroundStyle(isSelected ? Color.black : Color.jimCream)
            .background(isSelected ? Color.jimCream : Color.gray.opacity(0.25))
            .clipShape(Capsule())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}
