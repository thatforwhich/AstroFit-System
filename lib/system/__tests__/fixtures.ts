// Synthetic histories for engine tests. No real data.
import type { Snapshot, SnapshotExercise, SnapshotProgram, SnapshotRoutine, SnapshotSession, SnapshotSet, SetKind } from "../snapshot";
import type { SystemConfig } from "../engine";

export const EX = { pushup: 1, crunch: 2, squat: 3, plank: 4, bench: 5, barbellSquat: 6, row: 7, ohp: 8, deadlift: 9, sitUp: 100, otherUsersSitUp: 101 } as const;

export const EXERCISES: SnapshotExercise[] = [
  { id: EX.pushup, name: "Push Up", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "reps" },
  { id: EX.crunch, name: "Crunch", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "reps" },
  { id: EX.squat, name: "Squat", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "reps" },
  { id: EX.plank, name: "Plank", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "time" },
  { id: EX.bench, name: "Bench Press", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps" },
  { id: EX.barbellSquat, name: "Squat", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps" },
  { id: EX.row, name: "Bent Over Row", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps" },
  { id: EX.ohp, name: "Overhead Press", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps" },
  { id: EX.deadlift, name: "Deadlift", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps" },
  { id: EX.sitUp, name: "Sit Up", equipment: "bodyweight", isBuiltin: false, createdBy: 1, logType: "reps" },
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

/** A done weighted set. */
export function lift(exerciseId: number, weightKg: number, reps: number, doneAt: string | null, o: { kind?: SetKind; rpe?: number | null } = {}): SnapshotSet {
  return {
    id: nextId++, blockId: exerciseId, exerciseId, kind: o.kind ?? "normal", weightKg, reps, durationS: null, rpe: o.rpe ?? null, doneAt,
  };
}

/** `n` working sets of bench at 60 kg × 8, done at `at`. */
export function benchSets(n: number, at: string, rpe: number | null = null): SnapshotSet[] {
  return Array.from({ length: n }, () => lift(EX.bench, 60, 8, at, { rpe }));
}

export const ROUTINES: SnapshotRoutine[] = [
  { id: 10, name: "Push Day", liftSets: 3 },
  { id: 11, name: "Pull Day", liftSets: 2 },
];

/** An active program created at `createdAt`, with `[weekday, routineId]` pairs (0 = Sunday). */
export function program(days: [number, number][], createdAt = "2026-11-01T12:00:00Z"): SnapshotProgram {
  return { id: 1, createdAt, days: days.map(([weekday, routineId]) => ({ weekday, routineId })) };
}

export function snap(sessions: SnapshotSession[], bodyDates: string[] = [], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: 1,
    exercises: EXERCISES,
    sessions,
    bodyEntries: bodyDates.map((date, i) => ({ id: i + 1, date, weightKg: 80 })),
    activeProgram: null,
    routines: ROUTINES,
    ...extra,
  };
}

export function cfg(over: Partial<SystemConfig> = {}): SystemConfig {
  return { enabled: true, startDate: "2026-12-01", tz: "UTC", ...over };
}
