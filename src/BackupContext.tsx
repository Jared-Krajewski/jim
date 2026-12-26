/**
 * BackupProvider — decides when to back up to iCloud and when to offer a
 * restore. src/cloudBackup.ts does the actual work.
 *
 * Backs up a few seconds after the last change, and when the app leaves the
 * screen, but not during a workout. On a new install that finds a backup in
 * iCloud, it offers to restore it.
 */

import {
  CloudBackup,
  backUpToCloud,
  describeBackup,
  getBackupState,
  isCloudAvailable,
  isCloudBackupSupported,
  listBackups,
  readBackup,
  updateBackupState,
} from "@/src/cloudBackup";
import {
  getInProgressSession,
  hasUserData,
  importAllData,
  onDataChanged,
} from "@/src/db/database";
import { useActiveWorkout } from "@/src/WorkoutContext";
import React, {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Alert, AppState } from "react-native";

type BackupContextType = {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  /** Replaces the user's data with the backup's. */
  restore: (backup: CloudBackup) => Promise<void>;
  /** Goes up after each restore. Screens reload their data when it changes. */
  restoreCount: number;
};

const BackupContext = createContext<BackupContextType>({
  enabled: false,
  setEnabled: () => {},
  restore: async () => {},
  restoreCount: 0,
});

const QUIET_MS = 5000;
/** How long a new install waits to hear from iCloud about old backups. */
const FIND_BACKUP_SECONDS = 20;

export function BackupProvider({ children }: { children: React.ReactNode }) {
  const { setActiveWorkout, refreshActiveWorkout } = useActiveWorkout();
  const [enabled, setEnabledState] = useState(() => getBackupState().enabled);
  const [restoreCount, setRestoreCount] = useState(0);

  // Starts true: the app may have been closed before its last backup.
  const hasChangesRef = useRef(true);
  const isAskingRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function setEnabled(next: boolean) {
    setEnabledState(next);
    // Turning it on or off in Settings means they know about it.
    updateBackupState({ enabled: next, toldUser: true });
    if (next) {
      hasChangesRef.current = true;
      backUpSoon();
    }
  }

  async function backUpIfChanged() {
    if (!hasChangesRef.current || !getBackupState().enabled) return;
    if (!(await isCloudAvailable()) || !(await hasUserData())) return;
    // Its last set triggers a backup when it ends.
    if (await getInProgressSession()) return;
    if (!getBackupState().toldUser) {
      tellUser();
      return;
    }
    hasChangesRef.current = false;
    try {
      await backUpToCloud();
    } catch (e) {
      hasChangesRef.current = true;
      console.warn("iCloud backup failed:", e);
    }
  }

  function backUpSoon() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      backUpIfChanged().catch(console.warn);
    }, QUIET_MS);
  }

  // jim used to keep everything on the phone, so nothing goes to iCloud until
  // the user has seen this once.
  function tellUser() {
    if (isAskingRef.current || AppState.currentState !== "active") return;
    isAskingRef.current = true;
    const answer = (keepOn: boolean) => () => {
      isAskingRef.current = false;
      setEnabled(keepOn);
    };
    Alert.alert(
      "Workouts back up to iCloud",
      "jim now saves a copy of your workouts to your own iCloud Drive, so you can get them back if you delete the app or change phones. Only you can see it. You can turn this off in Settings.",
      [
        { text: "Turn Off", style: "cancel", onPress: answer(false) },
        { text: "OK", isPreferred: true, onPress: answer(true) },
      ],
    );
  }

  async function restore(backup: CloudBackup) {
    await importAllData(await readBackup(backup));
    // The restore replaced every session, including any in progress.
    // Clear first: a restored one can have the same id.
    setActiveWorkout(null);
    await refreshActiveWorkout();
    updateBackupState({ toldUser: true });
    setRestoreCount((n) => n + 1);
  }

  async function offerRestore() {
    const { enabled, declinedRestore } = getBackupState();
    if (!enabled || declinedRestore || !(await isCloudAvailable())) return;
    const [newest] = await listBackups(FIND_BACKUP_SECONDS);
    // They may have started using the app while iCloud was looking.
    if (!newest || (await hasUserData())) return;

    Alert.alert(
      "Restore your workouts?",
      `There's a jim backup in your iCloud:\n${describeBackup(newest)}\n\nYou can also restore later in Settings.`,
      [
        {
          text: "Not Now",
          style: "cancel",
          onPress: () => updateBackupState({ declinedRestore: true }),
        },
        {
          text: "Restore",
          isPreferred: true,
          onPress: () => {
            restore(newest).then(
              () => Alert.alert("Done", "Your workouts are back."),
              (e) => Alert.alert("Restore failed", errorMessage(e)),
            );
          },
        },
      ],
    );
  }

  const onLaunch = useEffectEvent(async () => {
    if (await hasUserData()) backUpSoon();
    else await offerRestore();
  });

  const onChange = useEffectEvent(() => {
    hasChangesRef.current = true;
    backUpSoon();
  });

  const onAppState = useEffectEvent((next: string) => {
    if (next === "background") backUpIfChanged().catch(console.warn);
    // Tries again if the last one failed or iCloud was off.
    else if (next === "active" && hasChangesRef.current) backUpSoon();
  });

  useEffect(() => {
    if (!isCloudBackupSupported) return;
    onLaunch().catch(console.warn);
    const stopListening = onDataChanged(() => onChange());
    const sub = AppState.addEventListener("change", (next) => onAppState(next));
    return () => {
      stopListening();
      sub.remove();
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <BackupContext.Provider
      value={{ enabled, setEnabled, restore, restoreCount }}
    >
      {children}
    </BackupContext.Provider>
  );
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function useBackup() {
  return useContext(BackupContext);
}
