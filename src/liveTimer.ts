/**
 * The rest timer that the app shares with the lock screen and the Apple Watch.
 *
 * On iPhone it's saved natively (RestTimerCenter.swift), because both of those
 * can change it while JS isn't running. Native code also draws the lock screen
 * and schedules the "Rest complete" alert.
 */

import { NativeEventEmitter, NativeModules, Platform } from "react-native";

/** Same fields as RestTimerState.swift. */
export interface RestTimer {
  /** True from start until stop, even after the countdown has run out. */
  isRunning: boolean;
  /** Unix time in milliseconds when the countdown ends, or ended. */
  endTimeMs: number;
  /** Length of this countdown, including time added to it on the watch. */
  totalSeconds: number;
  /** The rest length that's set, which the next countdown starts from. */
  durationSeconds: number;
  /** When someone last changed the countdown. The newest change wins. */
  changedAtMs: number;
  /** When someone last changed durationSeconds. The newest change wins. */
  durationChangedAtMs: number;
}

const bridge =
  Platform.OS === "ios" ? (NativeModules.LiveTimerBridge ?? null) : null;

/** False where there's no lock screen timer or watch, such as Android. */
export const hasNativeTimer = bridge !== null;

export async function getSavedTimer(): Promise<RestTimer | null> {
  return bridge ? bridge.getTimer() : null;
}

/** Saves a countdown that was just started or stopped. */
export function saveCountdown(timer: RestTimer): void {
  bridge?.setCountdown(timer);
}

/** Saves a rest length that was just set. */
export function saveDuration(timer: RestTimer): void {
  bridge?.setDuration(timer);
}

/** Calls `listener` when the timer is changed from the lock screen or watch
 *  while the app is running. Returns an unsubscribe. */
export function onSavedTimerChanged(
  listener: (timer: RestTimer) => void,
): () => void {
  if (!bridge) return () => {};
  const subscription = new NativeEventEmitter(bridge).addListener(
    "restTimerChanged",
    (timer) => listener(timer as RestTimer),
  );
  return () => subscription.remove();
}
