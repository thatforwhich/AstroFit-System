// Synthetic histories for engine tests. No real data.
import type { Snapshot, SnapshotCardio, SnapshotExercise, SnapshotRoutine, SnapshotSession, SnapshotSet, SetKind } from "../snapshot";
import { DAILY_TARGETS, dailyTargetsFor, type Rank } from "../rules";
import type { SystemConfig } from "../engine";

export const EX = { pushup: 1, crunch: 2, squat: 3, plank: 4, bench: 5, barbellSquat: 6, row: 7, ohp: 8, deadlift: 9, sitUp: 100, otherUsersSitUp: 101 } as const;

export const EXERCISES: SnapshotExercise[] = [
  { id: EX.pushup, name: "Push Up", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "reps", pattern: null, primaryMuscle: "chest" },
  { id: EX.crunch, name: "Crunch", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "reps", pattern: null, primaryMuscle: "abs" },
  { id: EX.squat, name: "Squat", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "reps", pattern: null, primaryMuscle: "quads" },
  { id: EX.plank, name: "Plank", equipment: "bodyweight", isBuiltin: true, createdBy: null, logType: "time", pattern: null, primaryMuscle: "abs" },
  { id: EX.bench, name: "Bench Press", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps", pattern: "h_push", primaryMuscle: "chest" },
  { id: EX.barbellSquat, name: "Squat", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps", pattern: "squat", primaryMuscle: "quads" },
  { id: EX.row, name: "Bent Over Row", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps", pattern: "h_pull", primaryMuscle: "upper_back" },
  { id: EX.ohp, name: "Overhead Press", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps", pattern: "v_push", primaryMuscle: "front_delts" },
  { id: EX.deadlift, name: "Deadlift", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps", pattern: "hinge", primaryMuscle: "hamstrings" },
  { id: EX.sitUp, name: "Sit Up", equipment: "bodyweight", isBuiltin: false, createdBy: 1, logType: "reps", pattern: null, primaryMuscle: "abs" },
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
  return { id: nextId++, routineId: null, name: "Workout", startedAt, endedAt: startedAt, source: "app", sets, cardio: [], ...extra };
}

/** A done cardio block lasting `minutes` (fractions allowed), for `session(..., { cardio: [...] })`. */
export function cardioBlock(minutes: number, distanceM: number | null = null): SnapshotCardio {
  return { blockId: nextId++, durationS: Math.round(minutes * 60), distanceM };
}

/** Exactly the rank-E daily targets, all done at `at`. */
export function eDaily(at: string): SnapshotSet[] {
  const t = DAILY_TARGETS.E;
  return [set(EX.pushup, t.pushup, at), set(EX.crunch, t.situp, at), set(EX.squat, t.squat, at), set(EX.plank, t.plank, at)];
}

/** The most rank E's daily can ask (at level 10 and up, before the Iron trial): clears E at any level. */
export function eDailyFull(at: string): SnapshotSet[] {
  return rankDaily(at, "E");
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

/**
 * A counted workout (SPEC §4) on the day of `at`: `n` working sets of bench at 60 kg × 8 (default 4,
 * the minimum that counts), in one finished session.
 */
export function workout(at: string, n = 4, extra: Partial<SnapshotSession> = {}): SnapshotSession {
  return session(at, benchSets(n, at), extra);
}

/** One counted workout (4 bench sets) on each of the given days, at 10:00 UTC. */
export function workoutsOn(days: string[], n = 4): SnapshotSession[] {
  return days.map(d => workout(`${d}T10:00:00Z`, n));
}

export function snap(sessions: SnapshotSession[], bodyDates: string[] = [], extra: Partial<Snapshot> = {}): Snapshot {
  return {
    userId: 1,
    exercises: EXERCISES,
    sessions,
    bodyEntries: bodyDates.map((date, i) => ({ id: i + 1, date, weightKg: 80 })),
    routines: ROUTINES,
    ...extra,
  };
}

export function cfg(over: Partial<SystemConfig> = {}): SystemConfig {
  return { enabled: true, startDate: "2026-12-01", tz: "UTC", ...over };
}

/**
 * The most `rank`'s daily can ask (its targets once the level reaches the next rank's row), times
 * `factor`, rounded up, all done at `at`. Clears that rank's daily at any level.
 */
export function rankDaily(at: string, rank: Rank, factor = 1): SnapshotSet[] {
  const t = dailyTargetsFor(Infinity, rank);
  const n = (v: number) => Math.ceil(v * factor);
  return [set(EX.pushup, n(t.pushup), at), set(EX.crunch, n(t.situp), at), set(EX.squat, n(t.squat), at), set(EX.plank, n(t.plank), at)];
}

/** One session per day for `n` days from `from`, each holding `sets(at)` at `hourUtc`. */
export function daily(from: string, n: number, sets: (at: string) => SnapshotSet[] = eDailyFull, hourUtc = 10): SnapshotSession[] {
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(`${from}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + i);
    const at = `${d.toISOString().slice(0, 10)}T${String(hourUtc).padStart(2, "0")}:00:00Z`;
    return session(at, sets(at));
  });
}
