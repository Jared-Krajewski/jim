import { useColorScheme } from "@/components/useColorScheme";
import Colors from "@/constants/Colors";
import MuscleHeatmap from "@/src/components/MuscleHeatmap";
import {
  MuscleGroupVolume,
  SessionEdits,
  SessionSet,
  WorkoutSession,
  createTemplateFromSession,
  deleteSession,
  editFinishedSession,
  getSession,
  getSessionMuscleGroupVolumes,
  getSessionSets,
} from "@/src/db/database";
import { LBS_PER_KG, parseDecimal, toLbs } from "@/src/units";
import { useUnit } from "@/src/UnitContext";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";

type ExerciseGroup = {
  exerciseId: number;
  exerciseName: string;
  muscleGroup: string;
  sets: SessionSet[];
};

function groupSets(sets: SessionSet[]): ExerciseGroup[] {
  const map = new Map<number, ExerciseGroup>();
  for (const s of sets) {
    if (!map.has(s.exercise_id)) {
      map.set(s.exercise_id, {
        exerciseId: s.exercise_id,
        exerciseName: s.exercise_name,
        muscleGroup: s.muscle_group,
        sets: [],
      });
    }
    map.get(s.exercise_id)!.sets.push(s);
  }
  return Array.from(map.values());
}

function formatDate(dateStr: string) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatElapsed(
  startedAt: number | null,
  completedAt: number | null,
): string {
  if (!startedAt || !completedAt) return "";
  // started_at and completed_at are Unix timestamps in seconds (not ms)
  const totalSeconds = completedAt - startedAt;
  if (totalSeconds <= 0) return "";
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

async function loadSession(sessionId: number) {
  const [session, sets, muscleVolumes] = await Promise.all([
    getSession(sessionId),
    getSessionSets(sessionId),
    getSessionMuscleGroupVolumes(sessionId),
  ]);
  return { session, groups: groupSets(sets), muscleVolumes };
}

// ── Editing ───────────────────────────────────────────────────────────────────

/** A set being edited. `id` is null for one that isn't saved yet. */
type DraftSet = {
  key: string;
  id: number | null;
  exerciseId: number;
  /** The set's values before editing, with the weight in lbs. */
  reps: number;
  weight: number;
  /** What's in the text fields, and what the weight field started as. */
  repsText: string;
  weightText: string;
  startWeightText: string;
};

let newDrafts = 0;
/** A React key for a set that has no id yet. */
const newDraftKey = () => `new-${++newDrafts}`;

/** The values to save. An untouched weight keeps its exact stored value, since
 *  the text is rounded in kg. */
function readDraft(d: DraftSet, unit: string) {
  return {
    reps: parseInt(d.repsText, 10) || 0,
    weight:
      d.weightText === d.startWeightText
        ? d.weight
        : toLbs(parseDecimal(d.weightText), unit),
  };
}

export default function SessionDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const colorScheme = useColorScheme();
  const theme = Colors[colorScheme ?? "light"];
  const styles = makeStyles(theme);
  const router = useRouter();
  const { unit } = useUnit();

  // Convert stored-lbs value to display unit
  const toDisplay = (lbs: number) =>
    unit === "kg" ? Math.round((lbs / LBS_PER_KG) * 10) / 10 : lbs;

  const [session, setSession] = useState<WorkoutSession | null>(null);
  const [groups, setGroups] = useState<ExerciseGroup[]>([]);
  const [muscleVolumes, setMuscleVolumes] = useState<MuscleGroupVolume[]>([]);
  // id of the session whose data has finished loading; anything else = loading
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const loading = loadedId !== id;
  const [menuOpen, setMenuOpen] = useState(false);
  const [creatingTemplate, setCreatingTemplate] = useState(false);

  // Null when not editing
  const [drafts, setDrafts] = useState<DraftSet[] | null>(null);
  const [saving, setSaving] = useState(false);

  function showSession(loaded: Awaited<ReturnType<typeof loadSession>>) {
    setSession(loaded.session);
    setGroups(loaded.groups);
    setMuscleVolumes(loaded.muscleVolumes);
  }

  useEffect(() => {
    loadSession(Number(id))
      .then(showSession)
      .catch(console.error)
      .finally(() => setLoadedId(id));
  }, [id]);

  const backBtn = (
    <TouchableOpacity
      onPress={() => router.back()}
      style={{ paddingHorizontal: 8, paddingVertical: 4 }}
    >
      <Ionicons name="chevron-back" size={24} color={theme.tint} />
    </TouchableOpacity>
  );

  const sessionId = Number(id);

  function handleDelete() {
    setMenuOpen(false);
    Alert.alert(
      "Delete Session",
      "Are you sure you want to delete this session? This cannot be undone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            await deleteSession(sessionId);
            router.back();
          },
        },
      ],
    );
  }

  function toDraft(
    set: Pick<SessionSet, "exercise_id" | "reps" | "weight">,
    id: number | null,
    key: string,
  ): DraftSet {
    const weightText = set.weight > 0 ? String(toDisplay(set.weight)) : "";
    return {
      key,
      id,
      exerciseId: set.exercise_id,
      reps: set.reps,
      weight: set.weight,
      repsText: set.reps > 0 ? String(set.reps) : "",
      weightText,
      startWeightText: weightText,
    };
  }

  function startEditing() {
    setMenuOpen(false);
    setDrafts(
      groups.flatMap((g) => g.sets.map((s) => toDraft(s, s.id, String(s.id)))),
    );
  }

  function changeDraft(key: string, changes: Partial<DraftSet>) {
    setDrafts(
      (prev) =>
        prev?.map((d) => (d.key === key ? { ...d, ...changes } : d)) ?? null,
    );
  }

  function addDraft(exerciseId: number) {
    // Starts as a copy of the exercise's last set
    const last = drafts?.findLast((d) => d.exerciseId === exerciseId);
    const values = last ? readDraft(last, unit) : { reps: 10, weight: 0 };
    const draft = toDraft(
      { exercise_id: exerciseId, ...values },
      null,
      newDraftKey(),
    );
    setDrafts((prev) => [...(prev ?? []), draft]);
  }

  function getEdits(): SessionEdits {
    const sets = (drafts ?? []).map((d) => ({ ...d, now: readDraft(d, unit) }));
    const keptIds = new Set(sets.map((d) => d.id));
    return {
      updated: sets.flatMap((d) =>
        d.id !== null && (d.now.reps !== d.reps || d.now.weight !== d.weight)
          ? [{ id: d.id, ...d.now }]
          : [],
      ),
      added: sets.flatMap((d) =>
        d.id === null ? [{ exerciseId: d.exerciseId, ...d.now }] : [],
      ),
      deletedIds: groups
        .flatMap((g) => g.sets)
        .filter((s) => !keptIds.has(s.id))
        .map((s) => s.id),
    };
  }

  function hasEdits(): boolean {
    const { updated, added, deletedIds } = getEdits();
    return updated.length + added.length + deletedIds.length > 0;
  }

  function cancelEditing() {
    if (!hasEdits()) {
      setDrafts(null);
      return;
    }
    Alert.alert("Discard changes?", undefined, [
      { text: "Keep Editing", style: "cancel" },
      {
        text: "Discard",
        style: "destructive",
        onPress: () => setDrafts(null),
      },
    ]);
  }

  async function saveEdits() {
    setSaving(true);
    try {
      if (hasEdits()) {
        await editFinishedSession(sessionId, getEdits());
        showSession(await loadSession(sessionId));
      }
      setDrafts(null);
    } catch (e) {
      console.error(e);
      Alert.alert("Error", "Could not save your changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateTemplate() {
    setMenuOpen(false);
    setCreatingTemplate(true);
    try {
      const templateId = await createTemplateFromSession(sessionId);
      router.push(`/workout/${templateId}?isNew=1` as any);
    } catch (e) {
      console.error(e);
      Alert.alert("Error", "Could not create template. Please try again.");
    } finally {
      setCreatingTemplate(false);
    }
  }

  const menuBtn = (
    <TouchableOpacity
      onPress={() => setMenuOpen(true)}
      style={{ paddingHorizontal: 8, paddingVertical: 4 }}
      disabled={creatingTemplate}
    >
      {creatingTemplate ? (
        <ActivityIndicator size="small" color={theme.tint} />
      ) : (
        <Ionicons name="ellipsis-horizontal" size={22} color={theme.tint} />
      )}
    </TouchableOpacity>
  );

  if (loading) {
    return (
      <>
        <Stack.Screen
          options={{
            title: "Session Details",
            headerLeft: () => backBtn,
            headerRight: () => menuBtn,
          }}
        />
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.background,
          }}
        >
          <ActivityIndicator color={theme.tint} />
        </View>
      </>
    );
  }

  if (!session) {
    return (
      <>
        <Stack.Screen
          options={{
            title: "Session Details",
            headerLeft: () => backBtn,
            headerRight: () => menuBtn,
          }}
        />
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: theme.background,
          }}
        >
          <Text style={{ color: theme.textMuted }}>Session not found.</Text>
        </View>
      </>
    );
  }

  if (drafts) {
    return (
      <>
        <Stack.Screen
          options={{
            title: "Edit Session",
            // Swiping back would drop the changes without asking
            gestureEnabled: false,
            headerLeft: () => (
              <TouchableOpacity
                onPress={cancelEditing}
                disabled={saving}
                style={styles.headerTextBtn}
              >
                <Text style={{ fontSize: 16, color: theme.text }}>Cancel</Text>
              </TouchableOpacity>
            ),
            headerRight: () => (
              <TouchableOpacity
                onPress={saveEdits}
                disabled={saving}
                style={styles.headerTextBtn}
              >
                <Text
                  style={{ fontSize: 16, fontWeight: "700", color: theme.text }}
                >
                  Save
                </Text>
              </TouchableOpacity>
            ),
          }}
        />
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.content}
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
        >
          <Text style={[styles.date, { color: theme.textSecondary }]}>
            {formatDate(session.date)}
          </Text>
          <Text style={[styles.name, { color: theme.text }]}>
            {session.name}
          </Text>
          {groups.map((group) => (
            <EditGroupCard
              key={group.exerciseId}
              group={group}
              drafts={drafts.filter((d) => d.exerciseId === group.exerciseId)}
              unit={unit}
              theme={theme}
              onChange={changeDraft}
              onDelete={(key) =>
                setDrafts(drafts.filter((d) => d.key !== key))
              }
              onAdd={() => addDraft(group.exerciseId)}
            />
          ))}
        </ScrollView>
      </>
    );
  }

  const totalSets = groups.reduce((acc, g) => acc + g.sets.length, 0);
  // Sum in stored lbs, then convert once — matches the Progress tab's totals.
  const totalVolume = Math.round(
    toDisplay(
      groups
        .flatMap((g) => g.sets)
        .reduce((acc, s) => acc + s.reps * s.weight, 0),
    ),
  );

  return (
    <>
      <Stack.Screen
        options={{
          title: "Session Details",
          gestureEnabled: true,
          headerLeft: () => backBtn,
          headerRight: () => menuBtn,
        }}
      />

      {/* 3-dot dropdown menu */}
      <Modal
        transparent
        animationType="fade"
        visible={menuOpen}
        onRequestClose={() => setMenuOpen(false)}
      >
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={() => setMenuOpen(false)}
        >
          <View
            style={[
              styles.dropdown,
              { backgroundColor: theme.card, borderColor: theme.border },
            ]}
          >
            <TouchableOpacity style={styles.menuItem} onPress={startEditing}>
              <Ionicons
                name="create-outline"
                size={18}
                color={theme.text}
                style={{ marginRight: 10 }}
              />
              <Text style={[styles.menuItemText, { color: theme.text }]}>
                Edit Session
              </Text>
            </TouchableOpacity>
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: theme.border,
              }}
            />
            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleCreateTemplate}
            >
              <Ionicons
                name="copy-outline"
                size={18}
                color={theme.text}
                style={{ marginRight: 10 }}
              />
              <Text style={[styles.menuItemText, { color: theme.text }]}>
                Create Template from Session
              </Text>
            </TouchableOpacity>
            <View
              style={{
                height: StyleSheet.hairlineWidth,
                backgroundColor: theme.border,
              }}
            />
            <TouchableOpacity style={styles.menuItem} onPress={handleDelete}>
              <Ionicons
                name="trash-outline"
                size={18}
                color={Colors.danger}
                style={{ marginRight: 10 }}
              />
              <Text style={[styles.menuItemText, { color: Colors.danger }]}>
                Delete Session
              </Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
      >
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 0,
          }}
        >
          <Text
            style={[
              styles.date,
              { color: theme.textSecondary, marginBottom: 0 },
            ]}
          >
            {formatDate(session.date)}
          </Text>
          {formatElapsed(session.started_at, session.completed_at) ? (
            <Text
              style={[styles.date, { color: theme.textMuted, marginBottom: 0 }]}
            >
              {formatElapsed(session.started_at, session.completed_at)}
            </Text>
          ) : null}
        </View>
        <Text style={[styles.name, { color: theme.text }]}>{session.name}</Text>

        {/* Summary pills */}
        <View style={styles.summaryRow}>
          <View
            style={[
              styles.summaryPill,
              {
                backgroundColor: theme.card,
                borderWidth: 1,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={[styles.summaryValue, { color: theme.text }]}>
              {groups.length}
            </Text>
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              exercises
            </Text>
          </View>
          <View
            style={[
              styles.summaryPill,
              { backgroundColor: Colors.accent + "22" },
            ]}
          >
            <Text style={[styles.summaryValue, { color: theme.badgeText }]}>
              {totalSets}
            </Text>
            <Text style={[styles.summaryLabel, { color: theme.badgeText }]}>
              sets
            </Text>
          </View>
          <View
            style={[
              styles.summaryPill,
              {
                backgroundColor: theme.card,
                borderWidth: 1,
                borderColor: theme.border,
              },
            ]}
          >
            <Text style={[styles.summaryValue, { color: theme.text }]}>
              {totalVolume.toLocaleString()}
            </Text>
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              total {unit}
            </Text>
          </View>
        </View>

        {/* Muscle heatmap for this workout */}
        <View
          style={[
            styles.heatmapCard,
            { backgroundColor: theme.card, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.heatmapTitle, { color: theme.text }]}>
            Muscles Worked
          </Text>
          <MuscleHeatmap muscleVolumes={muscleVolumes} />
        </View>

        {/* Exercise groups */}
        {groups.map((group) => {
          const maxWeight = Math.max(...group.sets.map((s) => s.weight));
          return (
            <View
              key={group.exerciseId}
              style={[
                styles.groupCard,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <View style={styles.groupHeader}>
                <Text style={[styles.groupName, { color: theme.text }]}>
                  {group.exerciseName}
                </Text>
                <Text
                  style={[styles.groupMuscle, { color: theme.textSecondary }]}
                >
                  {group.muscleGroup}
                </Text>
              </View>

              {/* Column headers */}
              <View style={styles.colHeaders}>
                <Text
                  style={[
                    styles.colHeader,
                    { color: theme.textMuted, width: 36 },
                  ]}
                >
                  SET
                </Text>
                <Text
                  style={[
                    styles.colHeader,
                    { color: theme.textMuted, flex: 1 },
                  ]}
                >
                  REPS
                </Text>
                <Text
                  style={[
                    styles.colHeader,
                    { color: theme.textMuted, flex: 1 },
                  ]}
                >
                  WEIGHT
                </Text>
                <Text
                  style={[
                    styles.colHeader,
                    { color: theme.textMuted, flex: 1 },
                  ]}
                >
                  VOL
                </Text>
              </View>

              {group.sets.map((s, i) => (
                <View
                  key={s.id}
                  style={[styles.setRow, { borderBottomColor: theme.border }]}
                >
                  <View
                    style={[
                      styles.setNumBadge,
                      {
                        backgroundColor:
                          s.weight === maxWeight && maxWeight > 0
                            ? Colors.accent + "22"
                            : theme.background,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.setNum,
                        {
                          color:
                            s.weight === maxWeight && maxWeight > 0
                              ? theme.badgeText
                              : theme.textMuted,
                        },
                      ]}
                    >
                      {i + 1}
                    </Text>
                  </View>
                  <Text style={[styles.setCell, { color: theme.text }]}>
                    {s.reps}
                  </Text>
                  <Text style={[styles.setCell, { color: theme.text }]}>
                    {toDisplay(s.weight)} {unit}
                  </Text>
                  <Text
                    style={[styles.setCell, { color: theme.textSecondary }]}
                  >
                    {Math.round(s.reps * toDisplay(s.weight)).toLocaleString()}
                  </Text>
                </View>
              ))}

              {/* Max weight pill */}
              {maxWeight > 0 && (
                <View style={styles.prRow}>
                  <View
                    style={[
                      styles.prPill,
                      { backgroundColor: Colors.accent + "22" },
                    ]}
                  >
                    <Text
                      style={{
                        color: theme.badgeText,
                        fontSize: 12,
                        fontWeight: "600",
                      }}
                    >
                      Top set: {toDisplay(maxWeight)} {unit}
                    </Text>
                  </View>
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </>
  );
}

type EditGroupCardProps = {
  group: ExerciseGroup;
  drafts: DraftSet[];
  unit: string;
  theme: (typeof Colors)["light"];
  onChange: (key: string, changes: Partial<DraftSet>) => void;
  onDelete: (key: string) => void;
  onAdd: () => void;
};

function EditGroupCard({
  group,
  drafts,
  unit,
  theme,
  onChange,
  onDelete,
  onAdd,
}: EditGroupCardProps) {
  const styles = makeStyles(theme);
  const inputStyle = [
    styles.setInput,
    {
      backgroundColor: theme.inputBg,
      borderColor: theme.border,
      color: theme.text,
    },
  ];
  const headerStyle = [styles.colHeader, { color: theme.textMuted }];

  return (
    <View
      style={[
        styles.groupCard,
        { backgroundColor: theme.card, borderColor: theme.border },
      ]}
    >
      <View style={styles.groupHeader}>
        <Text style={[styles.groupName, { color: theme.text }]}>
          {group.exerciseName}
        </Text>
        <Text style={[styles.groupMuscle, { color: theme.textSecondary }]}>
          {group.muscleGroup}
        </Text>
      </View>

      <View style={styles.colHeaders}>
        <Text style={[headerStyle, { width: 36 }]}>SET</Text>
        <Text style={[headerStyle, styles.centered]}>REPS</Text>
        <Text style={[headerStyle, styles.centered]}>{unit.toUpperCase()}</Text>
        <View style={{ width: 32 }} />
      </View>

      {drafts.map((d, i) => (
        <View
          key={d.key}
          style={[styles.setRow, { borderBottomColor: theme.border }]}
        >
          <View
            style={[styles.setNumBadge, { backgroundColor: theme.background }]}
          >
            <Text style={[styles.setNum, { color: theme.textMuted }]}>
              {i + 1}
            </Text>
          </View>
          <TextInput
            style={inputStyle}
            value={d.repsText}
            onChangeText={(repsText) => onChange(d.key, { repsText })}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor={theme.textMuted}
            selectTextOnFocus
            accessibilityLabel={`${group.exerciseName}, set ${i + 1}, reps`}
          />
          <TextInput
            style={inputStyle}
            value={d.weightText}
            onChangeText={(weightText) => onChange(d.key, { weightText })}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={theme.textMuted}
            selectTextOnFocus
            accessibilityLabel={`${group.exerciseName}, set ${i + 1}, weight in ${unit}`}
          />
          <TouchableOpacity
            style={{ width: 32, alignItems: "center" }}
            onPress={() => onDelete(d.key)}
            accessibilityLabel={`Delete ${group.exerciseName}, set ${i + 1}`}
          >
            <Ionicons
              name="remove-circle-outline"
              size={22}
              color={Colors.danger}
            />
          </TouchableOpacity>
        </View>
      ))}

      <TouchableOpacity
        style={[styles.addSetBtn, { borderColor: theme.border }]}
        onPress={onAdd}
      >
        <Ionicons name="add" size={16} color={theme.textSecondary} />
        <Text
          style={{
            fontSize: 14,
            fontWeight: "500",
            color: theme.textSecondary,
          }}
        >
          Add Set
        </Text>
      </TouchableOpacity>
    </View>
  );
}

function makeStyles(theme: (typeof Colors)["light"]) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.background },
    content: { padding: 20, paddingBottom: 60 },
    date: { fontSize: 14, marginBottom: 4 },
    name: { fontSize: 24, fontWeight: "700", marginBottom: 20 },
    summaryRow: { flexDirection: "row", gap: 10, marginBottom: 24 },
    summaryPill: {
      flex: 1,
      borderRadius: 12,
      padding: 14,
      alignItems: "center",
    },
    summaryValue: { fontSize: 20, fontWeight: "700" },
    summaryLabel: { fontSize: 11, fontWeight: "500", marginTop: 2 },
    heatmapCard: {
      borderRadius: 14,
      padding: 14,
      marginBottom: 14,
      borderWidth: 1,
    },
    heatmapTitle: { fontSize: 14, fontWeight: "600", marginBottom: 4 },
    groupCard: {
      borderRadius: 14,
      padding: 14,
      marginBottom: 14,
      borderWidth: 1,
    },
    groupHeader: { marginBottom: 10 },
    groupName: { fontSize: 17, fontWeight: "700" },
    groupMuscle: { fontSize: 12, marginTop: 2 },
    colHeaders: {
      flexDirection: "row",
      paddingHorizontal: 2,
      marginBottom: 4,
      gap: 8,
    },
    colHeader: { fontSize: 11, fontWeight: "700", letterSpacing: 0.5 },
    setRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      gap: 8,
    },
    setNumBadge: {
      width: 36,
      height: 28,
      borderRadius: 6,
      alignItems: "center",
      justifyContent: "center",
    },
    setNum: { fontSize: 13, fontWeight: "700" },
    setCell: { flex: 1, fontSize: 14 },
    // Editing
    headerTextBtn: { paddingHorizontal: 8, paddingVertical: 4 },
    centered: { flex: 1, textAlign: "center" },
    setInput: {
      flex: 1,
      height: 44,
      borderRadius: 8,
      borderWidth: 1,
      textAlign: "center",
      fontSize: 16,
      fontWeight: "600",
    },
    addSetBtn: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      paddingVertical: 10,
      borderRadius: 8,
      borderWidth: 1,
      borderStyle: "dashed",
      marginTop: 12,
    },
    prRow: { flexDirection: "row", marginTop: 10 },
    prPill: { paddingHorizontal: 12, paddingVertical: 5, borderRadius: 8 },
    // Dropdown menu
    dropdown: {
      position: "absolute",
      top: 96,
      right: 12,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      minWidth: 240,
      shadowColor: "#000",
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.15,
      shadowRadius: 8,
      elevation: 8,
      overflow: "hidden",
    },
    menuItem: {
      flexDirection: "row",
      alignItems: "center",
      paddingVertical: 14,
      paddingHorizontal: 16,
    },
    menuItemText: { fontSize: 15, fontWeight: "500" },
  });
}
