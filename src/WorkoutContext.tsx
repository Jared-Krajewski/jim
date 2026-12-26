import {
  MAX_WORKOUT_SECONDS,
  completeSession,
  getInProgressSession,
  parseExerciseOrder,
  saveExerciseOrder,
} from "@/src/db/database";
import React, {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { AppState, AppStateStatus } from "react-native";

export type ActiveWorkout = {
  sessionId: number;
  sessionName: string;
};

type WorkoutContextType = {
  activeWorkout: ActiveWorkout | null;
  /** `savedOrder` is the exercise order to start from when `w` is a different
   *  session than the current one. */
  setActiveWorkout: (w: ActiveWorkout | null, savedOrder?: number[]) => void;
  /** Re-reads the in-progress session from the database (e.g. after a backup
   *  restore replaced it). Ends it if it's past the max duration. */
  refreshActiveWorkout: () => Promise<void>;
  /** Exercise IDs that the user has marked "Done" in the current session */
  finishedExerciseIds: Set<number>;
  setFinishedExerciseIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  /** Ordered list of exercise IDs for the current session */
  exerciseOrder: number[];
  /** Also saves the order with the session, so it survives an app restart. */
  setExerciseOrder: (order: number[]) => void;
};

export const WorkoutContext = createContext<WorkoutContextType>({
  activeWorkout: null,
  setActiveWorkout: () => {},
  refreshActiveWorkout: async () => {},
  finishedExerciseIds: new Set(),
  setFinishedExerciseIds: () => {},
  exerciseOrder: [],
  setExerciseOrder: () => {},
});

export function WorkoutProvider({ children }: { children: React.ReactNode }) {
  const [activeWorkout, setActiveWorkoutState] = useState<ActiveWorkout | null>(
    null,
  );
  const [finishedExerciseIds, setFinishedExerciseIds] = useState<Set<number>>(
    new Set(),
  );
  const [exerciseOrder, setExerciseOrderState] = useState<number[]>([]);

  const activeSessionIdRef = useRef<number | null>(null);

  function setActiveWorkout(
    w: ActiveWorkout | null,
    savedOrder: number[] = [],
  ) {
    const nextId = w?.sessionId ?? null;
    if (nextId !== activeSessionIdRef.current) {
      // These are scoped to one session. Carrying them into another would
      // file its exercises under Completed as soon as they're added.
      setFinishedExerciseIds(new Set());
      setExerciseOrderState(savedOrder);
      activeSessionIdRef.current = nextId;
    }
    setActiveWorkoutState(w);
  }

  function setExerciseOrder(order: number[]) {
    setExerciseOrderState(order);
    const sessionId = activeSessionIdRef.current;
    if (sessionId !== null) {
      saveExerciseOrder(sessionId, order).catch(console.error);
    }
  }

  // Runs on launch, so the In Progress banner appears even after a force-quit
  // / restart. Sessions past the max duration are auto-completed
  // (completeSession caps completed_at at started_at + MAX_WORKOUT_SECONDS).
  const refreshActiveWorkout = () =>
    getInProgressSession()
      .then(async (session) => {
        if (!session) {
          setActiveWorkout(null);
          return;
        }
        const elapsedSec = Date.now() / 1000 - session.started_at;
        if (elapsedSec >= MAX_WORKOUT_SECONDS) {
          await completeSession(session.id);
          setActiveWorkout(null);
        } else {
          setActiveWorkout(
            { sessionId: session.id, sessionName: session.name },
            parseExerciseOrder(session),
          );
        }
      })
      // Couldn't read the session: leave the current state alone.
      .catch(console.error);

  const onRefresh = useEffectEvent(() => refreshActiveWorkout());

  useEffect(() => {
    onRefresh();
  }, []);

  // Re-run the same check whenever the app returns to the foreground, so a
  // workout left running in the background still ends at the max duration.
  useEffect(() => {
    const appStateRef = { current: AppState.currentState };
    const sub = AppState.addEventListener("change", (next: AppStateStatus) => {
      if (
        appStateRef.current.match(/inactive|background/) &&
        next === "active"
      ) {
        onRefresh();
      }
      appStateRef.current = next;
    });
    return () => sub.remove();
  }, []);

  return (
    <WorkoutContext.Provider
      value={{
        activeWorkout,
        setActiveWorkout,
        refreshActiveWorkout,
        finishedExerciseIds,
        setFinishedExerciseIds,
        exerciseOrder,
        setExerciseOrder,
      }}
    >
      {children}
    </WorkoutContext.Provider>
  );
}

export function useActiveWorkout() {
  return useContext(WorkoutContext);
}
