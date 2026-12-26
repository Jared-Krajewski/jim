/**
 * TimerContext — global rest-timer state shared between the Timer tab,
 * the active-workout mini-timer, and the iOS Live Activity (lock screen).
 *
 * Single source of truth:  all timer logic lives here so the timer tab and
 * the in-workout timer always show and control the same countdown.
 */

import * as Haptics from "expo-haptics";
import * as Notifications from "expo-notifications";
import React, {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { AppState, AppStateStatus } from "react-native";
import {
  endLiveActivity,
  getLiveActivityState,
  startLiveActivity,
  updateLiveActivity,
} from "./liveTimer";

/** How long a finished timer stays on the lock screen, ready to be restarted. */
const FINISHED_ACTIVITY_MS = 5 * 60_000;

/** How many times, a second apart, to look for a late lock screen change. */
const RECHECKS_AFTER_OPENING = 8;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TimerContextValue {
  /** Configured countdown duration (seconds). */
  selectedSeconds: number;
  /** Current remaining seconds (equals selectedSeconds when idle). */
  remaining: number;
  /** True while the countdown is ticking. */
  isRunning: boolean;
  /** Change the configured duration. No-op while running. */
  setSelectedSeconds: (s: number) => void;
  /** Start the countdown from selectedSeconds. */
  startTimer: () => void;
  /** Stop early (no alert sound). Cancels notification + live activity. */
  stopTimer: () => void;
}

const defaultValue: TimerContextValue = {
  selectedSeconds: 90,
  remaining: 90,
  isRunning: false,
  setSelectedSeconds: () => {},
  startTimer: () => {},
  stopTimer: () => {},
};

export const TimerContext = createContext<TimerContextValue>(defaultValue);

// ── Provider ──────────────────────────────────────────────────────────────────

export function TimerProvider({ children }: { children: React.ReactNode }) {
  const [selectedSeconds, _setSelected] = useState(90);
  const [remaining, setRemaining] = useState(90);
  const [isRunning, setIsRunning] = useState(false);

  // Refs to prevent stale closures in callbacks / AppState handlers
  const selectedRef = useRef(90);
  const isRunningRef = useRef(false);
  const endTimeRef = useRef<number | null>(null);
  // Duration of the current countdown. selectedRef can change while it runs.
  const runningTotalRef = useRef(90);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const appStateRef = useRef(AppState.currentState);
  // False until the first sync with the Live Activity
  const hasSyncedRef = useRef(false);
  const handleDoneRef = useRef<(silent?: boolean) => void>(() => {});
  // Tracks the pending timeout that ends the Live Activity a while after a
  // timer completes, so the Dynamic Island / lock-screen widget clears itself.
  const endActivityTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pending recheckLiveActivity call
  const recheckTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // expo-audio player — loaded once on mount
  // We import dynamically so a missing package doesn't crash on web/android.
  const playerRef = useRef<{
    seekTo: (secs: number) => void;
    play: () => void;
    remove: () => void;
  } | null>(null);

  // ── Keep refs in sync ────────────────────────────────────────────────────────

  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);

  // ── Audio + notification permission setup ────────────────────────────────────

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { createAudioPlayer, setAudioModeAsync } = require("expo-audio");
        await setAudioModeAsync({ playsInSilentMode: true });
        if (!active) return;
        playerRef.current = createAudioPlayer(
          require("../assets/audio/cat_meow_short.wav"),
        );
      } catch {
        // expo-audio unavailable (e.g. web) — no in-app sound
      }
    })();

    Notifications.requestPermissionsAsync({
      ios: { allowSound: true, allowAlert: true, allowBadge: false },
    }).catch(() => {});

    return () => {
      active = false;
      if (intervalRef.current) clearInterval(intervalRef.current);
      if (endActivityTimeoutRef.current) clearTimeout(endActivityTimeoutRef.current);
      if (recheckTimeoutRef.current) clearTimeout(recheckTimeoutRef.current);
      playerRef.current?.remove();
    };
  }, []);

  // ── Helpers ───────────────────────────────────────────────────────────────────

  /**
   * Ends the Live Activity FINISHED_ACTIVITY_MS after the timer finished.
   * Cancels any previously pending dismissal first.
   */
  function scheduleActivityEnd(finishedAtMs: number) {
    cancelActivityEnd();
    const delayMs = finishedAtMs + FINISHED_ACTIVITY_MS - Date.now();
    if (delayMs <= 0) {
      endLiveActivity().catch(() => {});
      return;
    }
    endActivityTimeoutRef.current = setTimeout(() => {
      endActivityTimeoutRef.current = null;
      // See the note in finishInBackground: the timer may have been restarted from
      // the lock screen. syncWithLiveActivity schedules this again if needed.
      if (AppState.currentState !== "active") return;
      endLiveActivity().catch(() => {});
    }, delayMs);
  }

  /** Cancels a pending Live Activity dismissal (called when a new timer starts). */
  function cancelActivityEnd() {
    if (endActivityTimeoutRef.current) {
      clearTimeout(endActivityTimeoutRef.current);
      endActivityTimeoutRef.current = null;
    }
  }

  function scheduleNotification(endTimeMs: number) {
    const msFromNow = endTimeMs - Date.now();
    if (msFromNow <= 0) return;
    // Stopped or restarted while the previous notification was being cancelled
    if (endTimeRef.current !== endTimeMs) return;
    Notifications.scheduleNotificationAsync({
      identifier: "rest-timer",
      content: {
        title: "Rest Timer",
        body: "Rest complete",
        // Same WAV used for in-app playback — plays on lock screen when the
        // mute switch is off, silent otherwise (no Critical Alerts needed).
        sound: "cat_meow_short.wav",
        // timeSensitive breaks through Focus modes without Critical Alerts
        interruptionLevel: "timeSensitive" as "timeSensitive",
      },
      trigger: {
        // DATE trigger fires at the exact end timestamp rather than a rounded
        // interval, keeping the lock-screen alert in sync with the countdown.
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(endTimeMs),
      },
    }).catch(() => {});
  }

  function startInterval() {
    stopInterval();
    intervalRef.current = setInterval(() => {
      if (!endTimeRef.current) return;
      const diff = Math.ceil((endTimeRef.current - Date.now()) / 1000);
      if (diff > 0) {
        setRemaining(diff);
        return;
      }
      if (AppState.currentState === "active") {
        handleDoneRef.current();
      } else {
        stopInterval();
        finishInBackground(endTimeRef.current);
      }
    }, 500);
  }

  /**
   * Finishes the timer while the app isn't open, unless it was changed from the
   * lock screen. Tapping Reset there briefly wakes the suspended app and our
   * interval with it. endTimeRef is out of date at that point, so finishing
   * would stop the countdown the user just restarted. syncWithLiveActivity
   * catches up once the app is opened.
   */
  function finishInBackground(endTimeMs: number) {
    // Long overdue means we were suspended, and probably just woken by a button
    if (Date.now() - endTimeMs > 2000) return;
    getLiveActivityState()
      .then((actState) => {
        if (!actState?.isRunning || endTimeRef.current !== endTimeMs) return;
        if (actState.endTimeMs - endTimeMs > 500) {
          // Restarted from the lock screen: follow the new countdown
          endTimeRef.current = actState.endTimeMs;
          runningTotalRef.current = actState.totalSeconds;
          startInterval();
        } else {
          handleDoneRef.current();
        }
      })
      .catch(() => {});
  }

  function stopInterval() {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }

  /**
   * Reads the Live Activity state and syncs the JS timer to it. Called whenever
   * the app opens, because the lock screen buttons can change the timer while
   * the app isn't running.
   */
  function syncWithLiveActivity() {
    const isLaunch = !hasSyncedRef.current;
    hasSyncedRef.current = true;
    // Hold everything that acts on the old end time until the real one is known
    stopInterval();
    cancelActivityEnd();

    getLiveActivityState().then((actState) => {
      if (actState && isLaunch) {
        // The app was closed while this timer was showing: pick it up again
        selectedRef.current = actState.totalSeconds;
        _setSelected(actState.totalSeconds);
      }

      if (actState && !actState.isRunning) {
        // ── Timer was stopped from the lock screen, or had already finished ──
        endTimeRef.current = null;
        setIsRunning(false);
        isRunningRef.current = false;
        // Show the user's currently-chosen duration, not the stopped timer's.
        // (Resetting to actState.totalSeconds would overwrite any duration
        // adjustment the user made since the last timer run.)
        setRemaining(selectedRef.current);
        // Cancel any pending notification (user already stopped intentionally)
        Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
        Notifications.dismissAllNotificationsAsync().catch(() => {});
        scheduleActivityEnd(actState.endTimeMs);
        return;
      }

      if (actState) {
        // ── Timer is (still) running — may have been reset from lock screen ──
        endTimeRef.current = actState.endTimeMs;
        runningTotalRef.current = actState.totalSeconds;
      }
      // With no live activity, fall back to our own end time
      const endTimeMs = endTimeRef.current;
      if (endTimeMs === null) return;

      const diff = Math.ceil((endTimeMs - Date.now()) / 1000);
      if (diff <= 0) {
        // Expired while we were backgrounded — notification already fired
        handleDoneRef.current(true);
        return;
      }
      setRemaining(diff);
      setIsRunning(true);
      isRunningRef.current = true;
      // Reschedule notification in case end-time changed (e.g. after Reset)
      Notifications.cancelAllScheduledNotificationsAsync()
        .then(() => scheduleNotification(endTimeMs))
        .catch(() => {});
      startInterval();
    });
  }

  /**
   * iOS can take a few seconds to carry out a lock screen button. Opening the
   * app right after tapping one syncs too early, so keep looking for a change.
   */
  function recheckLiveActivity(checksLeft = RECHECKS_AFTER_OPENING) {
    cancelRecheck();
    if (checksLeft <= 0) return;
    const timeout = setTimeout(() => {
      getLiveActivityState().then((actState) => {
        // Cancelled while reading, e.g. the timer was started in the app
        if (recheckTimeoutRef.current !== timeout) return;
        const wasRestarted =
          actState?.isRunning &&
          actState.endTimeMs > Date.now() &&
          Math.abs(actState.endTimeMs - (endTimeRef.current ?? 0)) > 500;
        const wasStopped =
          actState && !actState.isRunning && isRunningRef.current;
        if (wasRestarted || wasStopped) syncWithLiveActivity();
        recheckLiveActivity(checksLeft - 1);
      });
    }, 1000);
    recheckTimeoutRef.current = timeout;
  }

  function cancelRecheck() {
    if (recheckTimeoutRef.current) {
      clearTimeout(recheckTimeoutRef.current);
      recheckTimeoutRef.current = null;
    }
  }

  // Effect Events: always call the latest functions without re-subscribing the
  // AppState listener on every render.
  const onOpen = useEffectEvent(() => {
    syncWithLiveActivity();
    recheckLiveActivity();
  });
  const onLeaveForeground = useEffectEvent(cancelRecheck);

  // ── Sync with the Live Activity whenever the app opens ───────────────────────

  useEffect(() => {
    // Not when iOS launches us in the background to carry out a lock screen
    // button: syncing then could undo what the button is about to do.
    if (AppState.currentState === "active") onOpen();
    const sub = AppState.addEventListener("change", (next: AppStateStatus) => {
      if (next !== "active") {
        onLeaveForeground();
      } else if (appStateRef.current !== "active") {
        onOpen();
      }
      appStateRef.current = next;
    });
    return () => sub.remove();
  }, []);

  // ── handleTimerDone ────────────────────────────────────────────────────────
  // `silent` = true when the OS notification already played (app was suspended
  //  when the timer expired) or the user stopped it manually.

  function handleTimerDone(silent = false) {
    stopInterval();
    const finishedAt = endTimeRef.current ?? Date.now();
    endTimeRef.current = null;

    const appIsActive = AppState.currentState === "active";

    if (appIsActive) {
      // Foreground: cancel notification (we'll play the in-app sound below)
      Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
      Notifications.dismissAllNotificationsAsync().catch(() => {});
    }
    // Background: let the scheduled notification fire naturally — do NOT cancel

    // Update Live Activity to "Rest Complete", then dismiss it after a while
    // so the Dynamic Island / lock-screen widget doesn't linger indefinitely.
    updateLiveActivity(finishedAt, runningTotalRef.current, false).catch(
      () => {},
    );
    scheduleActivityEnd(finishedAt);

    // Play in-app alert only when the app is in the foreground AND not already
    // handled by an OS notification (avoids double-alerting)
    if (!silent && appIsActive) {
      const player = playerRef.current;
      if (player) {
        player.seekTo(0);
        player.play();
      }
      // Triple haptic burst
      [0, 100, 250].forEach((delay) =>
        setTimeout(
          () =>
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(
              () => {},
            ),
          delay,
        ),
      );
    }

    setRemaining(selectedRef.current);
    setIsRunning(false);
    isRunningRef.current = false;
  }

  useEffect(() => {
    handleDoneRef.current = handleTimerDone;
  });

  // ── Public API ────────────────────────────────────────────────────────────────

  function setSelectedSeconds(s: number) {
    selectedRef.current = s;
    _setSelected(s);
    if (!isRunningRef.current) {
      setRemaining(s);
    }
  }

  function startTimer() {
    cancelRecheck();
    // Cancel any pending Live Activity dismissal from the previous timer.
    cancelActivityEnd();
    const total = selectedRef.current;
    if (total <= 0) return;
    const end = Date.now() + total * 1000;
    endTimeRef.current = end;
    runningTotalRef.current = total;
    setRemaining(total);
    setIsRunning(true);
    isRunningRef.current = true;

    // Start / update Live Activity (handles existing stale activities in bridge)
    startLiveActivity(end, total).catch(console.error);

    // Schedule local notification as a fallback for when the app is suspended
    Notifications.cancelAllScheduledNotificationsAsync()
      .then(() => scheduleNotification(end))
      .catch(() => {});

    startInterval();
  }

  function stopTimer() {
    cancelRecheck();
    stopInterval();
    endTimeRef.current = null;
    Notifications.cancelAllScheduledNotificationsAsync().catch(() => {});
    const stoppedAt = Date.now();
    updateLiveActivity(stoppedAt, runningTotalRef.current, false).catch(
      () => {},
    );
    scheduleActivityEnd(stoppedAt);
    setRemaining(selectedRef.current);
    setIsRunning(false);
    isRunningRef.current = false;
  }

  // ─────────────────────────────────────────────────────────────────────────────

  return (
    <TimerContext.Provider
      value={{
        selectedSeconds,
        remaining,
        isRunning,
        setSelectedSeconds,
        startTimer,
        stopTimer,
      }}
    >
      {children}
    </TimerContext.Provider>
  );
}

export function useTimer(): TimerContextValue {
  return useContext(TimerContext);
}
