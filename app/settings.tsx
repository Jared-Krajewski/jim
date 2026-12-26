import Colors from "@/constants/Colors";
import { errorMessage, useBackup } from "@/src/BackupContext";
import {
  CloudBackup,
  backUpToCloud,
  describeBackup,
  getBackupState,
  isCloudAvailable,
  isCloudBackupSupported,
  listBackups,
} from "@/src/cloudBackup";
import { exportAllData, importAllData, parseBackup } from "@/src/db/database";
import { useAppTheme } from "@/src/ThemeContext";
import { useUnit } from "@/src/UnitContext";
import { useActiveWorkout } from "@/src/WorkoutContext";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { Stack } from "expo-router";
import * as Sharing from "expo-sharing";
import React, { useEffect, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Alert,
  Linking,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextStyle,
  TouchableOpacity,
  View,
} from "react-native";

// ── Drag handle ───────────────────────────────────────────────────────────────
function DragHandle({ theme }: { theme: (typeof Colors)["light"] }) {
  return (
    <View style={styles.dragHandle}>
      <View
        style={[styles.dragPill, { backgroundColor: theme.textMuted + "66" }]}
      />
    </View>
  );
}

// ── iCloud backup ─────────────────────────────────────────────────────────────
type CloudStatus = { available: boolean; latest: CloudBackup | null };

async function readCloudStatus(): Promise<CloudStatus> {
  if (!(await isCloudAvailable())) return { available: false, latest: null };
  const { installId } = getBackupState();
  const backups = await listBackups();
  return {
    available: true,
    latest: backups.find((b) => b.installId === installId) ?? null,
  };
}

function CloudBackupSection({ theme }: { theme: (typeof Colors)["light"] }) {
  const { enabled, setEnabled, restore } = useBackup();
  const [{ available, latest }, setStatus] = useState<CloudStatus>({
    available: true,
    latest: null,
  });
  const [busy, setBusy] = useState<"backup" | "restore" | null>(null);

  // Keeps up with automatic backups and with uploads finishing.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let closed = false;
    const check = () =>
      readCloudStatus()
        .then((status) => {
          if (!closed) setStatus(status);
        })
        .catch(console.warn)
        .finally(() => {
          if (!closed) timer = setTimeout(check, 3000);
        });
    check();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, []);

  async function handleBackUp() {
    setBusy("backup");
    try {
      await backUpToCloud({ force: true });
      setStatus(await readCloudStatus());
    } catch (e) {
      Alert.alert("Backup failed", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function handleRestore() {
    setBusy("restore");
    try {
      const backups = (await listBackups(10)).slice(0, 8);
      if (backups.length === 0) {
        Alert.alert(
          "No backups found",
          "If you just installed jim, iCloud may need a few minutes to catch up.",
        );
        return;
      }
      ActionSheetIOS.showActionSheetWithOptions(
        {
          title: "Restore from iCloud",
          message: "Choose a backup",
          options: [...backups.map(describeBackup), "Cancel"],
          cancelButtonIndex: backups.length,
        },
        (index) => {
          if (index < backups.length) confirmRestore(backups[index]);
        },
      );
    } catch (e) {
      Alert.alert("Couldn't check iCloud", errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  function confirmRestore(backup: CloudBackup) {
    Alert.alert(
      "Restore this backup?",
      `${describeBackup(backup)}\n\nYour current templates and workout history will be replaced. Exercises that aren't in the backup are kept.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Replace",
          style: "destructive",
          onPress: async () => {
            setBusy("restore");
            try {
              await restore(backup);
              Alert.alert("Done", "Your workouts are back.");
            } catch (e) {
              Alert.alert("Restore failed", errorMessage(e));
            } finally {
              setBusy(null);
            }
          },
        },
      ],
    );
  }

  const disabled = !available || busy !== null;
  let lastBackup = "No backup yet";
  if (latest) {
    lastBackup = `Last backup: ${describeBackup(latest)}`;
    if (!latest.isUploaded) lastBackup += " (uploading)";
  }

  return (
    <>
      <Text style={[sectionTitle, { color: theme.textMuted }]}>
        ICLOUD BACKUP
      </Text>
      <View
        style={[
          styles.group,
          { backgroundColor: theme.card, borderColor: theme.border },
        ]}
      >
        <View style={[styles.row, { borderBottomColor: theme.border }]}>
          <Ionicons
            name="cloud-outline"
            size={20}
            color={theme.textSecondary}
            style={styles.icon}
          />
          <View style={{ flex: 1, marginRight: 12 }}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>
              Back Up Automatically
            </Text>
            <Text style={[styles.rowSub, { color: theme.textMuted }]}>
              {available
                ? "Saves to your iCloud Drive after each change"
                : "To use this, sign in to iCloud and turn on iCloud Drive in your iPhone's Settings"}
            </Text>
          </View>
          <Switch
            value={enabled}
            onValueChange={setEnabled}
            accessibilityLabel="Back up to iCloud automatically"
            trackColor={{ true: Colors.accent }}
            style={{ alignSelf: "center" }}
          />
        </View>

        <TouchableOpacity
          style={[
            styles.row,
            { borderBottomColor: theme.border, opacity: available ? 1 : 0.4 },
          ]}
          onPress={handleBackUp}
          disabled={disabled}
        >
          <Ionicons
            name="cloud-upload-outline"
            size={20}
            color={theme.textSecondary}
            style={styles.icon}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>
              Back Up Now
            </Text>
            <Text style={[styles.rowSub, { color: theme.textMuted }]}>
              {lastBackup}
            </Text>
          </View>
          {busy === "backup" && <ActivityIndicator color={Colors.accent} />}
        </TouchableOpacity>

        <TouchableOpacity
          style={[
            styles.row,
            { borderBottomWidth: 0, opacity: available ? 1 : 0.4 },
          ]}
          onPress={handleRestore}
          disabled={disabled}
        >
          <Ionicons
            name="cloud-download-outline"
            size={20}
            color={theme.textSecondary}
            style={styles.icon}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.rowTitle, { color: theme.text }]}>
              Restore from iCloud
            </Text>
            <Text style={[styles.rowSub, { color: theme.textMuted }]}>
              Go back to an earlier backup (replaces current data)
            </Text>
          </View>
          {busy === "restore" && <ActivityIndicator color={Colors.accent} />}
        </TouchableOpacity>
      </View>
    </>
  );
}

export default function SettingsScreen() {
  const { colorScheme, setColorScheme } = useAppTheme();
  const { unit, setUnit } = useUnit();
  const { setActiveWorkout, refreshActiveWorkout } = useActiveWorkout();
  const theme = Colors[colorScheme];
  const isDark = colorScheme === "dark";
  const [busy, setBusy] = useState(false);

  // ── Export ──────────────────────────────────────────────────────────────────
  async function handleExport() {
    setBusy(true);
    try {
      const payload = await exportAllData();
      const json = JSON.stringify(payload, null, 2);
      const file = new File(Paths.cache, `jim-backup-${Date.now()}.json`);
      file.create();
      file.write(json);
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(file.uri, {
          mimeType: "application/json",
          dialogTitle: "Export Jim data",
          UTI: "public.json",
        });
      } else {
        Alert.alert(
          "Sharing not available",
          "Cannot open share sheet on this device.",
        );
      }
    } catch (e) {
      console.error(e);
      Alert.alert("Export failed", String(e));
    } finally {
      setBusy(false);
    }
  }

  // ── Import ──────────────────────────────────────────────────────────────────
  async function handleImport() {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: "application/json",
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;

      const uri = result.assets[0].uri;
      const text = await new File(uri).text();

      const payload = parseBackup(text);
      if (!payload) {
        Alert.alert(
          "Invalid file",
          "This does not look like a Jim backup file.",
        );
        return;
      }

      Alert.alert(
        "Restore from backup?",
        `This will restore your data from backup:\n• ${payload.exercises.length} exercises (weight, reps and notes come from the backup)\n• ${payload.templates.length} templates\n• ${payload.sessions.length} sessions\n\nCurrent templates and session history will be replaced. Exercises that aren't in the backup are kept.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Replace",
            style: "destructive",
            onPress: async () => {
              setBusy(true);
              try {
                await importAllData(payload);
                // The restore replaced every session, including any in progress.
                // Clear first: a restored one can have the same id.
                setActiveWorkout(null);
                await refreshActiveWorkout();
                Alert.alert("Done", "Data restored successfully.");
              } catch (e) {
                console.error(e);
                Alert.alert("Import failed", String(e));
              } finally {
                setBusy(false);
              }
            },
          },
        ],
      );
    } catch (e) {
      console.error(e);
      Alert.alert("Import failed", String(e));
    }
  }

  return (
    <>
      <Stack.Screen options={{ title: "Settings", presentation: "modal" }} />
      <View style={{ flex: 1, backgroundColor: theme.background }}>
        <DragHandle theme={theme} />
        <View style={{ flex: 1 }}>
          <ScrollView
            contentContainerStyle={{ padding: 20, paddingBottom: 100 }}
          >
            {/* Appearance section */}
            <Text style={[sectionTitle, { color: theme.textMuted }]}>
              APPEARANCE
            </Text>
            <View
              style={[
                styles.group,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <View style={[styles.row, { borderBottomWidth: 0 }]}>
                <Ionicons
                  name={isDark ? "moon" : "sunny"}
                  size={20}
                  color={theme.textSecondary}
                  style={styles.icon}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>
                    Dark Mode
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    {isDark ? "On" : "Off"}
                  </Text>
                </View>
                <View
                  style={
                    !isDark
                      ? {
                          backgroundColor: Colors.accent,
                          borderRadius: 16,

                          padding: 2,
                        }
                      : undefined
                  }
                >
                  <Switch
                    value={isDark}
                    onValueChange={(val) =>
                      setColorScheme(val ? "dark" : "light")
                    }
                    trackColor={{ false: theme.border, true: Colors.accent }}
                    thumbColor={isDark ? "#e8d8c9" : "#FFFFFF"}
                  />
                </View>
              </View>
            </View>

            {/* Units section */}
            <Text style={[sectionTitle, { color: theme.textMuted }]}>
              UNITS
            </Text>
            <View
              style={[
                styles.group,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <View style={[styles.row, { borderBottomWidth: 0 }]}>
                <Ionicons
                  name="barbell-outline"
                  size={20}
                  color={theme.textSecondary}
                  style={styles.icon}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>
                    Weight Unit
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    {unit === "lbs" ? "Pounds (lbs)" : "Kilograms (kg)"}
                  </Text>
                </View>
                <View style={{ flexDirection: "row", gap: 8 }}>
                  {(["lbs", "kg"] as const).map((u) => (
                    <TouchableOpacity
                      key={u}
                      onPress={() => setUnit(u)}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 7,
                        borderRadius: 8,
                        borderWidth: 1.5,
                        backgroundColor:
                          unit === u ? Colors.accent : theme.inputBg,
                        borderColor: unit === u ? Colors.accent : theme.border,
                      }}
                    >
                      <Text
                        style={{
                          color: unit === u ? "#fff" : theme.textSecondary,
                          fontWeight: "700",
                          fontSize: 13,
                        }}
                      >
                        {u}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            </View>

            {isCloudBackupSupported && <CloudBackupSection theme={theme} />}

            {/* Data section */}
            <Text style={[sectionTitle, { color: theme.textMuted }]}>DATA</Text>

            <View
              style={[
                styles.group,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <TouchableOpacity
                style={[styles.row, { borderBottomColor: theme.border }]}
                onPress={handleExport}
                disabled={busy}
              >
                <Ionicons
                  name="share-outline"
                  size={20}
                  color={theme.textSecondary}
                  style={styles.icon}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>
                    Export as JSON
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    Save a backup of all exercises, templates and workouts
                  </Text>
                </View>
                {busy ? (
                  <ActivityIndicator color={Colors.accent} />
                ) : (
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.textMuted}
                  />
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.row}
                onPress={handleImport}
                disabled={busy}
              >
                <Ionicons
                  name="cloud-download-outline"
                  size={20}
                  color={theme.textSecondary}
                  style={styles.icon}
                />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.rowTitle, { color: theme.text }]}>
                    Import from JSON
                  </Text>
                  <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                    Restore from a previous backup (replaces current data)
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={theme.textMuted}
                />
              </TouchableOpacity>
            </View>
          </ScrollView>
          {/* Privacy Policy fixed at bottom */}
          <View
            style={[
              styles.privacyContainer,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <TouchableOpacity
              onPress={() => {
                // Open external privacy policy link
                Linking.openURL(
                  "https://www.jaredkrajewski.com/privacy/jim",
                ).catch(() => {});
              }}
              activeOpacity={0.7}
            >
              <Text style={[styles.privacyTitleLink, { color: Colors.accent }]}>
                Privacy Policy
              </Text>
            </TouchableOpacity>
            <Text style={[styles.privacyText, { color: theme.textMuted }]}>
              {isCloudBackupSupported
                ? "Your data stays on your device and, while iCloud Backup is on, in your own iCloud Drive. Jim has no servers or accounts, and the developer can't see your data."
                : "Your data stays on your device. Jim has no servers or accounts, and the developer can't see your data."}
            </Text>
          </View>
        </View>
      </View>
    </>
  );
}

const sectionTitle: TextStyle = {
  fontSize: 12,
  fontWeight: "700",
  letterSpacing: 0.8,
  textTransform: "uppercase",
  marginBottom: 8,
};

const styles = StyleSheet.create({
  privacyContainer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    // backgroundColor and borderColor moved to inline style for theme support
    borderTopWidth: StyleSheet.hairlineWidth,
    padding: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  privacyTitleLink: {
    fontWeight: "700",
    fontSize: 13,
    marginBottom: 4,
    // color moved to inline style for theme support
    letterSpacing: 0.5,
    textTransform: "uppercase",
    textDecorationLine: "underline",
  },
  privacyText: {
    fontSize: 12,
    // color moved to inline style for theme support
    textAlign: "center",
    lineHeight: 17,
  },
  dragHandle: {
    alignItems: "center",
    paddingTop: 10,
    paddingBottom: 4,
  },
  dragPill: {
    width: 36,
    height: 4,
    borderRadius: 2,
  },
  group: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    padding: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  icon: { marginRight: 12 },
  rowTitle: { fontSize: 15, fontWeight: "600", marginBottom: 2 },
  rowSub: { fontSize: 12 },
});
