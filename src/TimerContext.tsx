/**
 * TimerContext — the rest timer shown by the Timer tab and the active workout,
 * so both always show and control the same countdown.
 *
 * The lock screen and the Apple Watch can change the timer too. Every change to
 * the countdown or the rest length is stamped with the time it was made, and an
 * older one never replaces a newer one. That matters because their changes arrive late: reading the lock screen
 * as the app opened used to undo a timer that had just been started.
 */

import {
  RestTimer,
  getSavedTimer,
  hasNativeTimer,
  onSavedTimerChanged,
  saveCountdown,
  saveDuration,
} from "@/src/liveTimer";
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
import { AppState } from "react-native";

// ── Types ─────────────────────────────────────────────────────────────────────

export interface TimerContextValue {
  /** The rest length that's set (seconds). */
  selectedSeconds: number;
  /** Seconds left (equals selectedSeconds when idle). */
  remaining: number;
  /** Full length of the current countdown (seconds), for progress rings. */
  totalSeconds: number;
  /** True while the countdown is ticking. */
  isRunning: boolean;
  /** Sets the rest length. A running countdown carries on as it was. */
  setSelectedSeconds: (s: number) => void;
  /** Start the countdown from selectedSeconds. */
  startTimer: () => void;
  /** Stop early, with no alert. */
  stopTimer: () => void;
}

// changedAtMs of 0: anything that was saved replaces this
const INITIAL_TIMER: RestTimer = {
  isRunning: false,
  endTimeMs: 0,
  totalSeconds: 90,
  durationSeconds: 90,
  changedAtMs: 0,
  durationChangedAtMs: 0,
};

export const TimerContext = createContext<TimerContextValue>({
  selectedSeconds: INITIAL_TIMER.durationSeconds,
  remaining: INITIAL_TIMER.durationSeconds,
  totalSeconds: INITIAL_TIMER.totalSeconds,
  isRunning: false,
  setSelectedSeconds: () => {},
  startTimer: () => {},
  stopTimer: () => {},
});

function secondsLeft(timer: RestTimer): number {
  if (!timer.isRunning) return 0;
  return Math.max(0, Math.ceil((timer.endTimeMs - Date.now()) / 1000));
}

// ── Provider ──────────────────────────────────────────────────────────────────

export function TimerProvider({ children }: { children: React.ReactNode }) {
  const [timer, setTimer] = useState(INITIAL_TIMER);
  // 0 whenever nothing is counting down
  const [left, setLeft] = useState(0);
  // The latest timer, for callbacks that run before the next render
  const timerRef = useRef(INITIAL_TIMER);
  // End time of the last countdown that ran out
  const alertedForRef = useRef(0);

  // expo-audio player — loaded once on mount
  const playerRef = useRef<{
    seekTo: (secs: number) => void;
    play: () => void;
    remove: () => void;
  } | null>(null);

  // ── Audio + notification permission setup ────────────────────────────────────

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        // Imported here so a missing package doesn't crash on web/android.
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
      playerRef.current?.remove();
    };
  }, []);

  // ── Changing the timer ───────────────────────────────────────────────────────

  function show(next: RestTimer) {
    timerRef.current = next;
    setTimer(next);
    setLeft(secondsLeft(next));
  }

  /** Schedules or cancels the "Rest complete" alert. Only for platforms without
   *  the native timer, which does this itself. */
  async function updateAlert() {
    await Notifications.cancelAllScheduledNotificationsAsync();
    // Read after waiting, in case the timer was changed again meanwhile
    const { isRunning, endTimeMs } = timerRef.current;
    if (!isRunning || endTimeMs <= Date.now()) return;
    await Notifications.scheduleNotificationAsync({
      identifier: "rest-timer",
      content: {
        title: "Rest Timer",
        body: "Rest complete",
        sound: "cat_meow_short.wav",
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: new Date(endTimeMs),
      },
    });
  }

  /** Starts or stops the countdown in the app. */
  function changeCountdown(
    changes: Partial<Pick<RestTimer, "isRunning" | "endTimeMs" | "totalSeconds">>,
  ) {
    const current = timerRef.current;
    const next = {
      ...current,
      ...changes,
      changedAtMs: Math.max(Date.now(), current.changedAtMs + 1),
    };
    show(next);
    if (hasNativeTimer) saveCountdown(next);
    else updateAlert().catch(() => {});
  }

  /** Changes made somewhere else, except where the app has a newer one. */
  const receive = useEffectEvent((saved: RestTimer | null) => {
    if (!saved) return;
    const current = timerRef.current;
    const countdown = saved.changedAtMs > current.changedAtMs ? saved : current;
    const length =
      saved.durationChangedAtMs > current.durationChangedAtMs ? saved : current;
    if (countdown === current && length === current) return;
    show({
      ...countdown,
      durationSeconds: length.durationSeconds,
      durationChangedAtMs: length.durationChangedAtMs,
    });
  });

  useEffect(() => {
    // The countdown can also have moved on while JS was suspended
    const sync = () => getSavedTimer().then(receive).catch(console.error);
    sync();
    const unsubscribe = onSavedTimerChanged(receive);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") sync();
    });
    return () => {
      unsubscribe();
      sub.remove();
    };
  }, []);

  // ── Counting down ────────────────────────────────────────────────────────────

  const isRunning = left > 0;

  function alertInApp() {
    playerRef.current?.seekTo(0);
    playerRef.current?.play();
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

  const onTick = useEffectEvent(() => {
    const { isRunning: started, endTimeMs } = timerRef.current;
    const now = secondsLeft(timerRef.current);
    setLeft(now);
    // This can tick again after the end or a stop, before the interval is cleared
    if (now > 0 || !started || alertedForRef.current === endTimeMs) return;
    alertedForRef.current = endTimeMs;
    // Outside the app the "Rest complete" notification does this instead. Being
    // well past the end means it already has: JS was suspended until now.
    const lateMs = Date.now() - endTimeMs;
    if (AppState.currentState === "active" && lateMs < 2000) alertInApp();
  });

  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(onTick, 250);
    return () => clearInterval(interval);
  }, [isRunning]);

  // ── Public API ────────────────────────────────────────────────────────────────

  function setSelectedSeconds(durationSeconds: number) {
    const current = timerRef.current;
    if (durationSeconds === current.durationSeconds) return;
    const next = {
      ...current,
      durationSeconds,
      durationChangedAtMs: Math.max(
        Date.now(),
        current.durationChangedAtMs + 1,
      ),
    };
    show(next);
    saveDuration(next);
  }

  function startTimer() {
    const { durationSeconds } = timerRef.current;
    if (durationSeconds <= 0) return;
    changeCountdown({
      isRunning: true,
      totalSeconds: durationSeconds,
      endTimeMs: Date.now() + durationSeconds * 1000,
    });
  }

  function stopTimer() {
    changeCountdown({ isRunning: false, endTimeMs: Date.now() });
  }

  return (
    <TimerContext.Provider
      value={{
        selectedSeconds: timer.durationSeconds,
        remaining: isRunning ? left : timer.durationSeconds,
        totalSeconds: timer.totalSeconds,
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
