/**
 * Backups in the user's own iCloud Drive (iOS only).
 *
 * Each backup is the same JSON that Settings exports, saved as its own file.
 * TestFlight and App Store builds see the same files, and they outlive the app
 * being deleted. BackupContext decides when to back up; this does the work.
 */

import { localDateString } from "@/src/dates";
import {
  ExportPayload,
  exportAllData,
  getInProgressSession,
  parseBackup,
} from "@/src/db/database";
import { File, Paths } from "expo-file-system";
import { NativeModules, Platform } from "react-native";

const bridge =
  Platform.OS === "ios" ? (NativeModules.CloudBackupBridge ?? null) : null;

export const isCloudBackupSupported = bridge !== null;

export async function isCloudAvailable(): Promise<boolean> {
  return bridge ? bridge.isAvailable() : false;
}

// ─── Saved state ─────────────────────────────────────────────────────────────

type BackupState = {
  enabled: boolean;
  /** Tells this install's files from another phone's or a deleted install's. */
  installId: string;
  /** The user has been told that backups go to iCloud. */
  toldUser: boolean;
  /** The user turned down restoring on this install. */
  declinedRestore: boolean;
  /** Name of the last backup, and a hash of what was in it. */
  lastFile: string | null;
  fingerprint: string | null;
};

const stateFile = new File(Paths.document, "jim-cloud-backup.json");
let state: BackupState | null = null;

export function getBackupState(): BackupState {
  if (state) return state;
  let saved: Partial<BackupState> = {};
  try {
    if (stateFile.exists) saved = JSON.parse(stateFile.textSync());
  } catch {
    // Unreadable: start over. The next backup just gets a new install id.
  }
  state = {
    enabled: true,
    installId: Math.random().toString(36).slice(2, 8).padEnd(6, "0"),
    toldUser: false,
    declinedRestore: false,
    lastFile: null,
    fingerprint: null,
    ...saved,
  };
  return state;
}

export function updateBackupState(changes: Partial<BackupState>) {
  state = { ...getBackupState(), ...changes };
  try {
    if (!stateFile.exists) stateFile.create();
    stateFile.write(JSON.stringify(state));
  } catch (e) {
    console.warn("Couldn't save backup settings:", e);
  }
}

// ─── File names ──────────────────────────────────────────────────────────────

export type CloudBackup = {
  name: string;
  date: Date;
  workouts: number;
  installId: string;
  /** False while iOS is still waiting to send it to iCloud. */
  isUploaded: boolean;
};

// The time and workout count are in the name, so the list can show them without
// downloading every file. Example: jim-20261226T164105Z-42-k3x9qa.json
const NAME_PATTERN =
  /^jim-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-(\d+)-([a-z0-9]+)\.json$/;

export function backupName(date: Date, workouts: number, installId: string) {
  const stamp = date.toISOString().replace(/[-:]|\.\d+/g, "");
  return `jim-${stamp}-${workouts}-${installId}.json`;
}

export function parseBackupName(
  name: string,
): Omit<CloudBackup, "isUploaded"> | null {
  const match = NAME_PATTERN.exec(name);
  if (!match) return null;
  const [y, mo, d, h, mi, s, workouts] = match.slice(1, 8).map(Number);
  return {
    name,
    date: new Date(Date.UTC(y, mo - 1, d, h, mi, s)),
    workouts,
    installId: match[8],
  };
}

const MAX_BACKUPS = 10;

/** Which of this install's backups to delete. Keeps, for each day, the newest
 *  one and the one with the most workouts (so history deleted by mistake can
 *  still be restored), up to MAX_BACKUPS, and always the fullest one of all.
 *  Files from other installs are never touched. */
export function backupsToDelete(
  backups: CloudBackup[],
  installId: string,
): CloudBackup[] {
  const own = backups
    .filter((b) => b.installId === installId)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  const fullest = (list: CloudBackup[]) =>
    list.reduce((best, b) => (b.workouts > best.workouts ? b : best));

  const days = new Map<string, CloudBackup[]>();
  for (const b of own) {
    const day = localDateString(b.date);
    days.set(day, [...(days.get(day) ?? []), b]);
  }
  const worthKeeping = new Set<CloudBackup>();
  for (const day of days.values()) worthKeeping.add(day[0]).add(fullest(day));

  const keep = new Set(
    own.filter((b) => worthKeeping.has(b)).slice(0, MAX_BACKUPS),
  );
  if (own.length > 0) keep.add(fullest(own));
  return own.filter((b) => !keep.has(b));
}

// ─── Backing up ──────────────────────────────────────────────────────────────

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) | 0;
  return `${text.length}-${h}`;
}

/** Newest first. `waitSeconds` gives a new install time to hear about files
 *  that are only in iCloud so far. */
export async function listBackups(waitSeconds = 0): Promise<CloudBackup[]> {
  if (!bridge) return [];
  const files: { name: string; isUploaded: boolean }[] =
    await bridge.list(waitSeconds);
  return files
    .flatMap(({ name, isUploaded }) => {
      const parsed = parseBackupName(name);
      return parsed ? [{ ...parsed, isUploaded }] : [];
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** Backs up unless nothing changed, there's nothing to save, or a workout is in
 *  progress (it's backed up when it ends). `force` only skips when empty. */
async function runBackup(force: boolean): Promise<void> {
  if (!bridge || !(await isCloudAvailable())) return;
  if (!force && (await getInProgressSession())) return;

  const payload = await exportAllData();
  // Never let a new or emptied install push out real backups.
  if (payload.sessions.length === 0 && payload.templates.length === 0) return;

  const fingerprint = hash(JSON.stringify({ ...payload, exported_at: "" }));
  const { installId, lastFile, fingerprint: lastFingerprint } = getBackupState();
  const existing = await listBackups();
  if (
    !force &&
    fingerprint === lastFingerprint &&
    existing.some((b) => b.name === lastFile)
  ) {
    return;
  }

  const workouts = payload.sessions.filter((s) => s.completed_at).length;
  const date = new Date();
  const name = backupName(date, workouts, installId);
  await bridge.save(name, JSON.stringify(payload));
  updateBackupState({ lastFile: name, fingerprint });

  const saved = { name, date, workouts, installId, isUploaded: false };
  const others = existing.filter((b) => b.name !== name);
  for (const old of backupsToDelete([saved, ...others], installId)) {
    // An old file left behind does no harm, and the next backup tries again.
    await bridge.remove(old.name).catch(console.warn);
  }
}

let running: Promise<unknown> = Promise.resolve();

/** One at a time: a backup asked for during another one runs after it. */
export function backUpToCloud({ force = false } = {}): Promise<void> {
  const run = running.then(() => runBackup(force));
  running = run.catch(() => {});
  return run;
}

/** Downloads a backup. Pass the result to importAllData to restore it. */
export async function readBackup(backup: CloudBackup): Promise<ExportPayload> {
  const payload = parseBackup(await bridge.read(backup.name));
  if (!payload) throw new Error("This backup file is damaged.");
  return payload;
}

export function describeBackup(b: CloudBackup): string {
  const when = b.date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year:
      b.date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `${when} · ${b.workouts} ${b.workouts === 1 ? "workout" : "workouts"}`;
}
