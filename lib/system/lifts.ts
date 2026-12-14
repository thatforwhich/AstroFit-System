// Pure helpers over lifting history: working sets, top sets, "beat last time" and e1RM records.
// Comparisons use every finished session, including ones before the System start date (SPEC §2).

import { e1rm } from "../units";
import type { Snapshot, SnapshotSession, SnapshotSet } from "./snapshot";

/** A set that counts as work: done (the snapshot only holds done sets) and not a warm-up. */
export const isWorking = (s: SnapshotSet) => s.kind !== "warmup";

export const isFinished = (s: SnapshotSession) => s.endedAt != null;

export type TopSet = { weightKg: number; reps: number };

/** Heaviest working set (ties: most reps) for an exercise in a session. Needs reps > 0. */
export function topSet(session: SnapshotSession, exerciseId: number): TopSet | null {
  let best: TopSet | null = null;
  for (const s of session.sets) {
    if (s.exerciseId !== exerciseId || !isWorking(s) || !(s.reps && s.reps > 0)) continue;
    const w = s.weightKg ?? 0;
    if (!best || w > best.weightKg || (w === best.weightKg && s.reps > best.reps)) best = { weightKg: w, reps: s.reps };
  }
  return best;
}

/**
 * SPEC §4 "Beat last time": more weight at the same reps, or more reps at the same weight.
 * Read as "at least as good on both, better on one", so more weight at more reps also beats.
 */
export function beats(now: TopSet, last: TopSet): boolean {
  const eps = 1e-6;
  const heavier = now.weightKg > last.weightKg + eps;
  const sameOrHeavier = now.weightKg >= last.weightKg - eps;
  return (heavier && now.reps >= last.reps) || (sameOrHeavier && now.reps > last.reps);
}

/** Exercise ids in the order they first appear in a session. */
export function exercisesIn(session: SnapshotSession): number[] {
  const out: number[] = [];
  for (const s of session.sets) if (s.exerciseId != null && !out.includes(s.exerciseId)) out.push(s.exerciseId);
  return out;
}

/** Finished sessions in time order, earliest first (ties by id). */
export function finishedInOrder(snapshot: Snapshot): SnapshotSession[] {
  return snapshot.sessions.filter(isFinished).sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id - b.id);
}

/** True when `a` started before `b`, which is how "earlier" is defined for comparisons. */
const before = (a: SnapshotSession, b: SnapshotSession) => a.startedAt < b.startedAt;

/** Best working-set e1RM for an exercise in a session (weight > 0 and reps > 0; warm-ups never count). 0 if none. */
export function bestE1rm(session: SnapshotSession, exerciseId: number): number {
  let best = 0;
  for (const s of session.sets) {
    if (s.exerciseId !== exerciseId || !isWorking(s)) continue;
    if (!(s.weightKg && s.weightKg > 0 && s.reps && s.reps > 0)) continue;
    best = Math.max(best, e1rm(s.weightKg, s.reps));
  }
  return best;
}

export type LiftHistory = {
  /** Exercises in this session whose top working set beats the last earlier session of that exercise. */
  beatLastTime(session: SnapshotSession): number[];
  /** Exercises in this session that have an earlier session to compare with, and those of them that beat it. Cached per session. */
  lastTime(session: SnapshotSession): { compared: number[]; beat: number[] };
  /** Exercises with a new e1RM record in this session, as AstroFit's Records define it. */
  records(session: SnapshotSession): number[];
};

/**
 * Builds the comparison helpers for one snapshot. Records follow `recordsIn` in
 * `lib/repo/sessions.ts`: weight_reps exercises only, warm-ups never count, sets need
 * weight > 0 and reps > 0, compared against every earlier finished session, and the first
 * time an exercise is done is never a record.
 */
export function liftHistory(snapshot: Snapshot): LiftHistory {
  const sessions = finishedInOrder(snapshot);
  const weightReps = new Set(snapshot.exercises.filter(e => e.logType === "weight_reps").map(e => e.id));

  const cache = new Map<number, { compared: number[]; beat: number[] }>();
  const lastTime = (session: SnapshotSession) => {
    const hit = cache.get(session.id);
    if (hit) return hit;
    const compared: number[] = [];
    const beat: number[] = [];
    for (const ex of exercisesIn(session)) {
      const now = topSet(session, ex);
      if (!now) continue;
      let last: TopSet | null = null;
      for (const s of sessions) {
        if (!before(s, session)) break;
        if (s.id === session.id) continue;
        last = topSet(s, ex) ?? last;
      }
      if (!last) continue;
      compared.push(ex);
      if (beats(now, last)) beat.push(ex);
    }
    const out = { compared, beat };
    cache.set(session.id, out);
    return out;
  };

  return {
    lastTime,
    beatLastTime(session) {
      return [...lastTime(session).beat];
    },
    records(session) {
      const out: number[] = [];
      for (const ex of exercisesIn(session)) {
        if (!weightReps.has(ex)) continue;
        const now = bestE1rm(session, ex);
        if (now <= 0) continue;
        let prior = 0;
        for (const s of sessions) {
          if (!before(s, session)) break;
          if (s.id !== session.id) prior = Math.max(prior, bestE1rm(s, ex));
        }
        if (prior > 0 && now > prior + 1e-6) out.push(ex);
      }
      return out;
    },
  };
}
