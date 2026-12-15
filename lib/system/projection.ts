// SPEC §4 "Live view" and §14 Workout: what finishing a session adds, worked out by the engine
// itself. Pure: snapshot + config + today + a session → per-set XP, quest progress, momentum and the
// XP finishing adds. The XP is a diff of two engine runs, one with the session unfinished and one
// with it finished, so the projection can never disagree with what the ledger books. Taken right
// after a finish, the same diff is the finish tally.

import { localDay, safeTz } from "../tz";
import {
  countedDays, pausedDays, runEngine, weeklyTargetOf,
  type EngineResult, type LedgerEntry, type LedgerKind, type SystemConfig, type SystemState,
} from "./engine";
import { isWorking } from "./lifts";
import { RULES, type Rank, type Rules } from "./rules";
import type { Snapshot } from "./snapshot";
import { isLoaded, momentumOn, recentWorkouts, workoutDays, type WorkoutQuestKind } from "./workouts";

/** One ledger change: a new entry, or the difference on one that changed. */
export type LedgerGain = { key: string; day: string; kind: LedgerKind; xp: number; reason: string; level?: number; rank?: Rank };

/**
 * What `after` adds to `before`, by ledger key: entries that are new or whose XP changed (xp is the
 * difference), in `after`'s order, then entries with XP that `after` no longer has (xp negated). A new
 * entry counts even at 0 XP, since that is how a level-up, a trial or a rank change shows.
 */
export function ledgerGains(before: LedgerEntry[], after: LedgerEntry[]): LedgerGain[] {
  const old = new Map(before.map(e => [e.key, e]));
  const kept = new Set<string>();
  const out: LedgerGain[] = [];
  const gain = (e: LedgerEntry, xp: number): LedgerGain => ({
    key: e.key, day: e.day, kind: e.kind, xp, reason: e.reason,
    ...(e.level != null ? { level: e.level } : {}), ...(e.rank != null ? { rank: e.rank } : {}),
  });
  for (const e of after) {
    kept.add(e.key);
    const prev = old.get(e.key);
    if (prev && prev.xp === e.xp) continue;
    out.push(gain(e, e.xp - (prev?.xp ?? 0)));
  }
  for (const e of before) if (!kept.has(e.key) && e.xp !== 0) out.push(gain(e, -e.xp));
  return out;
}

export const WORKOUT_QUESTS: readonly WorkoutQuestKind[] = [
  "workout_show_up", "workout_effort", "workout_loadout", "workout_beat_last_time", "workout_record",
];

export type LiveQuest = {
  kind: WorkoutQuestKind;
  /** XP finishing now adds for this quest. */
  xp: number;
  /** XP the quest already banked today, from the day's earlier sessions. */
  banked: number;
  /**
   * Show up: loaded working sets of the day. Effort: set XP so far, up to the cap, before momentum.
   * Loadout complete: this session's done working sets. Beat last time, New record: exercises.
   */
  now: number;
  /** Sets the workout needs to count, the Effort cap, the loadout's working sets; null otherwise. */
  target: number | null;
  /** Earned if the session were finished now (or banked earlier today). */
  cleared: boolean;
};

/** Why nothing can be earned: the System is off, the day is before the start date, or it's paused. */
export type Blocked = "off" | "not_started" | "paused";

export type Projection = {
  sessionId: number;
  /** The workout's local day: the day the session started. */
  day: string;
  finished: boolean;
  blocked: Blocked | null;
  /** Loaded working sets of the day, and how many a workout needs to count (SPEC §4). */
  loadedSets: number;
  minLoadedSets: number;
  counts: boolean;
  momentum: number;
  /** Counted workouts in the momentum window before the day, and the weekly target. */
  recentWorkouts: number;
  weeklyTarget: number;
  /** INOL that earned XP so far, and the day's set XP before the cap and momentum (SPEC §4 Effort). */
  inol: number;
  effortRaw: number;
  /**
   * XP of each of this session's done working sets with a load, by set id: its set XP once the
   * workout's Effort cap is applied, times momentum, so the sets add up to Effort. Empty when blocked.
   */
  setXp: Record<number, number>;
  quests: LiveQuest[];
  /** The loadout this session was started from, if any. */
  loadout: { name: string; sets: number } | null;
  /** Exercises that beat last time and that set a record, by name, in order. */
  beat: string[];
  records: string[];
  /** Every other change finishing makes: cardio, weekly quests, streaks, trials, ranks, level-ups. */
  other: LedgerGain[];
  /** XP finishing adds in all. */
  total: number;
  /** Level and XP without and with the session finished, for the level bar. */
  before: SystemState;
  after: SystemState;
};

/**
 * Projects session `sessionId` as if it were finished at `endedAt` (a live session), or tallies it
 * (a finished one: the diff against it unfinished). `current`, when given, is the engine's result
 * on `snapshot` as it is, which saves one of the two runs. Null when the snapshot has no such session.
 */
export function projectSession(
  snapshot: Snapshot, sessionId: number, config: SystemConfig, today: string, endedAt: string,
  rules: Rules = RULES, current?: EngineResult,
): Projection | null {
  const session = snapshot.sessions.find(s => s.id === sessionId);
  if (!session) return null;
  const finished = session.endedAt != null;
  const withEnd = (end: string | null): Snapshot => ({
    ...snapshot, sessions: snapshot.sessions.map(s => (s.id === sessionId ? { ...s, endedAt: end } : s)),
  });
  const done = finished ? snapshot : withEnd(endedAt);
  const before = !finished && current ? current : runEngine(withEnd(null), config, today, rules);
  const after = finished && current ? current : runEngine(done, config, today, rules);

  const tz = safeTz(config.tz);
  const day = localDay(session.startedAt, tz);
  const paused = pausedDays(config.pauses, rules);
  const blocked: Blocked | null = !config.enabled ? "off" : day < config.startDate ? "not_started" : paused.has(day) ? "paused" : null;

  const days = workoutDays(done, tz, rules);
  const d = days.get(day)!; // the session is finished in `done`, so its day is there
  const target = weeklyTargetOf(config, rules);
  const counted = countedDays(days, config, today, paused);
  const momentum = momentumOn(day, counted, target, rules);
  const e = rules.workout.effort;

  const own = new Set(session.sets.map(s => s.id));
  const setXp: Record<number, number> = {};
  if (!blocked) {
    let used = 0;
    for (const x of d.effort) {
      const xp = Math.max(0, Math.min(x.xp, e.max - used));
      used += xp;
      if (own.has(x.set.id) && isLoaded(x.set) && (x.set.reps ?? 0) > 0) setXp[x.set.id] = xp * momentum;
    }
  }

  const gains = ledgerGains(before.ledger, after.ledger);
  const prefix = `workout:${day}`;
  const isQuest = (g: { key: string; kind: LedgerKind }) => (WORKOUT_QUESTS as readonly string[]).includes(g.kind) && g.key.startsWith(prefix);
  const sum = (list: { xp: number }[]) => list.reduce((n, x) => n + x.xp, 0);
  const routine = session.routineId != null ? snapshot.routines.find(r => r.id === session.routineId) ?? null : null;
  const earns = !blocked && d.workout.counts;
  const progress: Record<WorkoutQuestKind, { now: number; target: number | null; cleared: boolean }> = {
    workout_show_up: { now: d.workout.loadedSets, target: rules.workout.minLoadedSets, cleared: earns },
    workout_effort: { now: Math.min(e.max, d.effortRaw), target: e.max, cleared: earns && d.effortRaw > 0 },
    workout_loadout: { now: session.sets.filter(isWorking).length, target: routine ? routine.liftSets : null, cleared: earns && d.loadout != null },
    workout_beat_last_time: { now: d.beat.length, target: null, cleared: earns && d.beat.length > 0 },
    workout_record: { now: d.records.length, target: null, cleared: earns && d.records.length > 0 },
  };
  const quests: LiveQuest[] = WORKOUT_QUESTS.map(kind => {
    const xp = sum(gains.filter(g => g.kind === kind && isQuest(g)));
    const banked = sum(before.ledger.filter(g => g.kind === kind && isQuest(g)));
    const p = progress[kind];
    return { kind, xp, banked, now: p.now, target: p.target, cleared: p.cleared || banked > 0 };
  });

  const names = new Map(snapshot.exercises.map(x => [x.id, x.name]));
  const name = (id: number) => names.get(id) ?? `#${id}`;

  return {
    sessionId, day, finished, blocked,
    loadedSets: d.workout.loadedSets, minLoadedSets: rules.workout.minLoadedSets, counts: d.workout.counts,
    momentum, recentWorkouts: recentWorkouts(day, counted, rules), weeklyTarget: target,
    inol: d.inol, effortRaw: d.effortRaw,
    setXp, quests,
    loadout: routine ? { name: routine.name, sets: routine.liftSets } : null,
    beat: d.beat.map(name), records: d.records.map(name),
    other: gains.filter(g => !isQuest(g)),
    total: after.state.totalXp - before.state.totalXp,
    before: before.state, after: after.state,
  };
}
