// SPEC §4: workout quests on free-form workouts, and the momentum that scales them; SPEC §10b:
// cardio XP. Pure.
//
// A workout is all of one local day's finished sessions taken together, so two sessions on one day
// are one workout. It counts when it holds at least `minLoadedSets` working sets with a load.
// Comparisons (Beat last time, records, the reference e1RM for Effort) look at every earlier day,
// including days before the System start date (SPEC §2).

import { addDays, localDay } from "../tz";
import { e1rm } from "../units";
import { beats, exercisesIn, finishedInOrder, isWorking, topSet, type TopSet } from "./lifts";
import type { Rules } from "./rules";
import type { Snapshot, SnapshotSession, SnapshotSet } from "./snapshot";

/** A working set with a load: not a warm-up, weight > 0. */
export const isLoaded = (s: SnapshotSet) => isWorking(s) && (s.weightKg ?? 0) > 0;

export type Workout = {
  day: string;
  /** The day's finished sessions, earliest first. */
  sessions: SnapshotSession[];
  loadedSets: number;
  counts: boolean;
};

/** What one day's workout earned before momentum, worked out against the days before it. */
export type WorkoutDay = {
  workout: Workout;
  /** Every set of the day in order, with its INOL and set XP (0 for sets that earn nothing). */
  effort: EffortSet[];
  /** Sum of set XP before the cap and momentum (SPEC §4 Effort). */
  effortRaw: number;
  /** INOL that earned XP (capped sets excluded), for the ledger's reason. */
  inol: number;
  /** The loadout whose sets were all done in one of the day's sessions, if any. */
  loadout: string | null;
  /** Exercises whose top working set beat the last workout with them, in order. */
  beat: number[];
  /** Exercises with a new e1RM record, in order. */
  records: number[];
};

export type WorkoutQuestKind = "workout_show_up" | "workout_effort" | "workout_loadout" | "workout_beat_last_time" | "workout_record";

export type WorkoutEvent = { key: string; day: string; kind: WorkoutQuestKind; xp: number; reason: string };

/** Best e1RM of an exercise over working sets with a load and reps (warm-ups never count). 0 if none. */
function bestE1rmIn(sets: SnapshotSet[], exerciseId: number): number {
  let best = 0;
  for (const s of sets) {
    if (s.exerciseId !== exerciseId || !isLoaded(s) || !(s.reps && s.reps > 0)) continue;
    best = Math.max(best, e1rm(s.weightKg!, s.reps));
  }
  return best;
}

/** Heaviest working set of an exercise over a workout's sessions (ties: most reps). */
function topOfDay(sessions: SnapshotSession[], exerciseId: number): TopSet | null {
  let best: TopSet | null = null;
  for (const s of sessions) {
    const t = topSet(s, exerciseId);
    if (t && (!best || t.weightKg > best.weightKg || (t.weightKg === best.weightKg && t.reps > best.reps))) best = t;
  }
  return best;
}

export type EffortSet = { set: SnapshotSet; inol: number; xp: number };

/**
 * SPEC §4 Effort (INOL) for a workout's sets, in order. For each working set with a load and reps:
 * intensity = 100 × weight ÷ reference e1RM (capped), INOL = reps ÷ (100 − intensity), set XP =
 * perInol × INOL. Once an exercise reaches its INOL cap, or its primary muscle reaches the muscle
 * cap, its further sets earn nothing; the set that reaches a cap still counts in full.
 * `reference` gives the best e1RM before this workout (0 when there is none).
 */
export function effortSets(
  sets: SnapshotSet[], reference: (exerciseId: number) => number, muscleOf: Map<number, string>, rules: Rules,
): EffortSet[] {
  const e = rules.workout.effort;
  const inWorkout = new Map<number, number>();
  const ref = (ex: number) => {
    const before = reference(ex);
    if (before > 0) return before;
    // No history: the exercise's best e1RM in this workout.
    if (!inWorkout.has(ex)) inWorkout.set(ex, bestE1rmIn(sets, ex));
    return inWorkout.get(ex)!;
  };
  const byExercise = new Map<number, number>();
  const byMuscle = new Map<string, number>();
  return sets.map(set => {
    const ex = set.exerciseId;
    if (ex == null || !isLoaded(set) || !(set.reps && set.reps > 0)) return { set, inol: 0, xp: 0 };
    const muscle = muscleOf.get(ex) ?? null;
    if ((byExercise.get(ex) ?? 0) >= e.exerciseInolCap - 1e-9) return { set, inol: 0, xp: 0 };
    if (muscle && (byMuscle.get(muscle) ?? 0) >= e.muscleInolCap - 1e-9) return { set, inol: 0, xp: 0 };
    const r = ref(ex);
    if (!(r > 0)) return { set, inol: 0, xp: 0 };
    const intensity = Math.min(e.maxIntensity, (100 * set.weightKg!) / r);
    const inol = set.reps / (100 - intensity);
    byExercise.set(ex, (byExercise.get(ex) ?? 0) + inol);
    if (muscle) byMuscle.set(muscle, (byMuscle.get(muscle) ?? 0) + inol);
    return { set, inol, xp: e.perInol * inol };
  });
}

/**
 * Every day with a finished session, worked out in time order, so each day is compared with the
 * days before it. Days before the start date are included: they are the history later days
 * compare against.
 */
export function workoutDays(snapshot: Snapshot, tz: string, rules: Rules): Map<string, WorkoutDay> {
  const w = rules.workout;
  const byDay = new Map<string, SnapshotSession[]>();
  for (const s of finishedInOrder(snapshot)) {
    const day = localDay(s.startedAt, tz);
    byDay.set(day, [...(byDay.get(day) ?? []), s]);
  }
  const weightReps = new Set(snapshot.exercises.filter(e => e.logType === "weight_reps").map(e => e.id));
  const muscleOf = new Map<number, string>();
  for (const e of snapshot.exercises) if (e.primaryMuscle) muscleOf.set(e.id, e.primaryMuscle);
  const routines = new Map(snapshot.routines.map(r => [r.id, r]));

  const bestBefore = new Map<number, number>(); // exercise → best e1RM on earlier days
  const lastTop = new Map<number, TopSet>();    // exercise → top set of the last earlier day with it
  const out = new Map<string, WorkoutDay>();

  for (const day of [...byDay.keys()].sort()) {
    const sessions = byDay.get(day)!;
    const sets = sessions.flatMap(s => s.sets);
    const loadedSets = sets.filter(isLoaded).length;
    const workout: Workout = { day, sessions, loadedSets, counts: loadedSets >= w.minLoadedSets };

    const effort = effortSets(sets, ex => bestBefore.get(ex) ?? 0, muscleOf, rules);
    const effortRaw = effort.reduce((n, x) => n + x.xp, 0);
    const inol = effort.reduce((n, x) => n + x.inol, 0);

    let loadout: string | null = null;
    for (const s of sessions) {
      const r = s.routineId != null ? routines.get(s.routineId) : undefined;
      if (r && r.liftSets > 0 && s.sets.filter(isWorking).length >= r.liftSets) { loadout = r.name; break; }
    }

    const exercises: number[] = [];
    for (const s of sessions) for (const ex of exercisesIn(s)) if (!exercises.includes(ex)) exercises.push(ex);
    const beat: number[] = [];
    const records: number[] = [];
    for (const ex of exercises) {
      const now = topOfDay(sessions, ex);
      const last = lastTop.get(ex);
      if (now && last && beats(now, last)) beat.push(ex);
      if (weightReps.has(ex)) {
        const best = bestE1rmIn(sets, ex);
        const prior = bestBefore.get(ex) ?? 0;
        if (prior > 0 && best > prior + 1e-6) records.push(ex);
      }
    }

    out.set(day, { workout, effort, effortRaw, inol, loadout, beat, records });

    // This day is now history for the days after it.
    for (const ex of exercises) {
      const best = bestE1rmIn(sets, ex);
      if (best > (bestBefore.get(ex) ?? 0)) bestBefore.set(ex, best);
      const top = topOfDay(sessions, ex);
      if (top) lastTop.set(ex, top);
    }
  }
  return out;
}

/** SPEC §4: W, the counted workouts in the momentum window before `day` (not counting `day`). */
export function recentWorkouts(day: string, counted: Set<string>, rules: Rules): number {
  let n = 0;
  for (let i = 1; i <= rules.momentum.days; i++) if (counted.has(addDays(day, -i))) n++;
  return n;
}

/** SPEC §4 momentum for a workout on `day`: W = counted workouts in the days before it. */
export function momentumOn(day: string, counted: Set<string>, weeklyTarget: number, rules: Rules): number {
  return 1 + rules.momentum.bonus * Math.min(1, recentWorkouts(day, counted, rules) / (2 * weeklyTarget));
}

/** Momentum for a reason line: two decimals at most, no trailing zeros (×1, ×1.08, ×1.5). */
const times = (m: number) => `×${Number(m.toFixed(2))}`;

/** The ledger events of one counted workout. Show up, Effort and Loadout complete are scaled by momentum. */
export function workoutEvents(d: WorkoutDay, momentum: number, rules: Rules): WorkoutEvent[] {
  const w = rules.workout;
  const day = d.workout.day;
  const key = `workout:${day}`;
  const m = times(momentum);
  const events: WorkoutEvent[] = [
    { key, day, kind: "workout_show_up", xp: Math.round(w.showUp * momentum), reason: `Workout: ${d.workout.loadedSets} working sets (momentum ${m})` },
  ];
  const effort = Math.round(Math.min(w.effort.max, d.effortRaw) * momentum);
  if (effort > 0) {
    events.push({ key: `${key}:effort`, day, kind: "workout_effort", xp: effort, reason: `Effort: ${d.inol.toFixed(2)} INOL (momentum ${m})` });
  }
  if (d.loadout) {
    events.push({ key: `${key}:loadout`, day, kind: "workout_loadout", xp: Math.round(w.loadout * momentum), reason: `Loadout complete: ${d.loadout} (momentum ${m})` });
  }
  let beatXp = 0;
  for (const ex of d.beat) {
    const xp = Math.min(w.beatLastTime, w.beatLastTimeMax - beatXp);
    if (xp <= 0) break;
    beatXp += xp;
    events.push({ key: `${key}:beat:${ex}`, day, kind: "workout_beat_last_time", xp, reason: "Beat last time" });
  }
  let recordXp = 0;
  for (const ex of d.records) {
    const xp = Math.min(w.record, w.recordMax - recordXp);
    if (xp <= 0) break;
    recordXp += xp;
    events.push({ key: `${key}:record:${ex}`, day, kind: "workout_record", xp, reason: "New e1RM record" });
  }
  return events;
}

/**
 * SPEC §10b: cardio XP per local day. Done cardio blocks of finished sessions that last at least
 * `minMinutes` give `xpPerMinute` per whole minute, at most `maxPerDay` a day. Cardio is never a
 * workout: nothing here feeds Show up, momentum, the weekly target or decay.
 */
export function cardioByDay(snapshot: Snapshot, tz: string, rules: Rules): Map<string, { minutes: number; xp: number }> {
  const c = rules.cardio;
  const out = new Map<string, { minutes: number; xp: number }>();
  for (const s of finishedInOrder(snapshot)) {
    let minutes = 0;
    for (const b of s.cardio) {
      const min = Math.floor((b.durationS ?? 0) / 60);
      if (min >= c.minMinutes) minutes += min;
    }
    if (!minutes) continue;
    const day = localDay(s.startedAt, tz);
    const prev = out.get(day)?.minutes ?? 0;
    out.set(day, { minutes: prev + minutes, xp: Math.min(c.maxPerDay, (prev + minutes) * c.xpPerMinute) });
  }
  return out;
}
