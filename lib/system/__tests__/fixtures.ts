// Synthetic histories for engine tests. No real data.
import type { Snapshot, SnapshotExercise, SnapshotSession, SnapshotSet, SetKind } from "../snapshot";
import type { SystemConfig } from "../engine";

export const EX = { pushup: 1, crunch: 2, squat: 3, plank: 4, bench: 5, barbellSquat: 6, sitUp: 100, otherUsersSitUp: 101 } as const;

export const EXERCISES: SnapshotExercise[] = [
  { id: EX.pushup, name: "Push Up", equipment: "bodyweight", isBuiltin: true, createdBy: null },
  { id: EX.crunch, name: "Crunch", equipment: "bodyweight", isBuiltin: true, createdBy: null },
  { id: EX.squat, name: "Squat", equipment: "bodyweight", isBuiltin: true, createdBy: null },
  { id: EX.plank, name: "Plank", equipment: "bodyweight", isBuiltin: true, createdBy: null },
  { id: EX.bench, name: "Bench Press", equipment: "barbell", isBuiltin: true, createdBy: null },
  { id: EX.barbellSquat, name: "Squat", equipment: "barbell", isBuiltin: true, createdBy: null },
  { id: EX.sitUp, name: "Sit Up", equipment: "bodyweight", isBuiltin: false, createdBy: 1 },
];

let nextId = 1;

export function set(exerciseId: number, amount: number, doneAt: string | null, kind: SetKind = "normal"): SnapshotSet {
  const timed = exerciseId === EX.plank;
  return {
    id: nextId++, blockId: exerciseId, exerciseId, kind, weightKg: null,
    reps: timed ? null : amount, durationS: timed ? amount : null, rpe: null, doneAt,
  };
}

export function session(startedAt: string, sets: SnapshotSet[], extra: Partial<SnapshotSession> = {}): SnapshotSession {
  return { id: nextId++, routineId: null, name: "Workout", startedAt, endedAt: startedAt, source: "app", sets, ...extra };
}

/** Exactly the rank-E daily targets, all done at `at`. */
export function eDaily(at: string): SnapshotSet[] {
  return [set(EX.pushup, 20, at), set(EX.crunch, 20, at), set(EX.squat, 30, at), set(EX.plank, 60, at)];
}

export function snap(sessions: SnapshotSession[], bodyDates: string[] = []): Snapshot {
  return {
    userId: 1,
    exercises: EXERCISES,
    sessions,
    bodyEntries: bodyDates.map((date, i) => ({ id: i + 1, date, weightKg: 80 })),
  };
}

export function cfg(over: Partial<SystemConfig> = {}): SystemConfig {
  return { enabled: true, startDate: "2026-12-01", tz: "UTC", ...over };
}
