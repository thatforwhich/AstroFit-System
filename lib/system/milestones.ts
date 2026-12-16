// SPEC §12: milestones (badges). Derived from history like everything else and counted from the
// start date. They give no XP until M6 decides, and none depends on a particular lift or a strength
// standard. Pure: the engine hands over what it has already worked out.

import { addDays, localDay } from "../tz";
import { avg7On, weighInsOf } from "./bodyweight";
import type { LedgerEntry } from "./engine";
import { finishedInOrder, isWorking } from "./lifts";
import { RULES, type Rules } from "./rules";
import type { Snapshot } from "./snapshot";
import type { WorkoutDay } from "./workouts";

/** One line of badges. Quests has two: dailies cleared and clean sweeps. */
export type MilestoneLine = "attendance" | "dailies" | "sweeps" | "workingSets" | "streaks" | "records" | "bulk";
export type MilestoneFamily = "attendance" | "quests" | "volume" | "streaks" | "records" | "bulk";

export const MILESTONE_LINES: readonly MilestoneLine[] = ["attendance", "dailies", "sweeps", "workingSets", "streaks", "records", "bulk"];
export const MILESTONE_FAMILY: Record<MilestoneLine, MilestoneFamily> = {
  attendance: "attendance", dailies: "quests", sweeps: "quests", workingSets: "volume", streaks: "streaks", records: "records", bulk: "bulk",
};

export type Badge = {
  /** What it takes: a count, a streak length in days, or kg gained. */
  threshold: number;
  /** The local day it was reached, or null while it is still ahead. */
  earnedOn: string | null;
};

export type MilestoneProgress = {
  line: MilestoneLine;
  family: MilestoneFamily;
  /**
   * Where the line stands, which is what counts toward its next badge: counted workouts, dailies
   * cleared, clean sweeps, working sets, the current streak in days, new records, or kg the 7-day
   * average has gained since the start date (negative after a loss).
   */
  value: number;
  badges: Badge[];
};

export type MilestoneInput = {
  snapshot: Snapshot;
  tz: string;
  startDate: string;
  today: string;
  /** Counted workout days (SPEC §4) from the start date to today, paused days left out. */
  counted: Set<string>;
  /** Paused days (SPEC §6.5): records on them don't count, as for the weekly wildcard. */
  paused: Set<string>;
  /** Days the daily quest was cleared. */
  dailyCleared: Set<string>;
  /** The ledger; clean sweeps are its weekly entries. */
  ledger: LedgerEntry[];
  /** Each local day's workout, with its records. */
  days: Map<string, WorkoutDay>;
  /** The daily quest's exercises: their sets aren't working sets, as for the weekly volume wildcard. */
  dailyExercises: Set<number>;
  /** The first day each daily-quest streak length was reached. */
  streakReached: Map<number, string>;
  /** The daily-quest streak today. */
  streak: number;
};

const SWEEP_SUFFIX = ":clean_sweep";

/** Runs a total over days in order and dates each threshold by the day the total reached it. */
function reachedOn(perDay: [string, number][], thresholds: number[]): { total: number; badges: Badge[] } {
  let total = 0;
  const badges: Badge[] = thresholds.map(threshold => ({ threshold, earnedOn: null }));
  for (const [day, n] of [...perDay].sort(([a], [b]) => a.localeCompare(b))) {
    total += n;
    for (const b of badges) if (b.earnedOn == null && total >= b.threshold) b.earnedOn = day;
  }
  return { total, badges };
}

const line = (l: MilestoneLine, r: { total: number; badges: Badge[] }): MilestoneProgress =>
  ({ line: l, family: MILESTONE_FAMILY[l], value: r.total, badges: r.badges });

/**
 * Every badge line with its progress. `input` is null while the System isn't running (off, or
 * before its start date): every badge is then still ahead.
 */
export function milestonesOf(input: MilestoneInput | null, rules: Rules = RULES): MilestoneProgress[] {
  const m = rules.milestones;
  const thresholds: Record<MilestoneLine, number[]> = {
    attendance: m.attendance, dailies: m.dailies, sweeps: m.sweeps, workingSets: m.workingSets, streaks: m.streaks, records: m.records, bulk: m.bulkKg,
  };
  if (!input) return MILESTONE_LINES.map(l => line(l, reachedOn([], thresholds[l])));

  const { startDate, today } = input;
  const inRange = (d: string) => d >= startDate && d <= today;
  const once = (days: Iterable<string>) => [...days].filter(inRange).map(d => [d, 1] as [string, number]);

  // Volume: working sets of finished sessions, warm-ups and the daily quest's exercises left out
  // (the weekly volume wildcard's working sets).
  const sets = new Map<string, number>();
  for (const s of finishedInOrder(input.snapshot)) {
    const day = localDay(s.startedAt, input.tz);
    if (!inRange(day)) continue;
    const n = s.sets.filter(x => isWorking(x) && x.exerciseId != null && !input.dailyExercises.has(x.exerciseId)).length;
    if (n) sets.set(day, (sets.get(day) ?? 0) + n);
  }

  // Streaks: earned the first day a streak reached the length; the next one counts from today's streak.
  const streaks = { total: input.streak, badges: m.streaks.map(t => ({ threshold: t, earnedOn: input.streakReached.get(t) ?? null })) };
  // Records: new e1RM records (SPEC §4's definition) from the start date, paused days left out, as
  // for the weekly wildcard. They don't need the workout to count.
  const records = [...input.days].filter(([d, w]) => inRange(d) && !input.paused.has(d) && w.records.length > 0)
    .map(([d, w]) => [d, w.records.length] as [string, number]);

  return [
    line("attendance", reachedOn(once(input.counted), m.attendance)),
    line("dailies", reachedOn(once(input.dailyCleared), m.dailies)),
    line("sweeps", reachedOn(once(input.ledger.filter(e => e.kind === "weekly_cleared" && e.key.endsWith(SWEEP_SUFFIX)).map(e => e.day)), m.sweeps)),
    line("workingSets", reachedOn([...sets], m.workingSets)),
    line("streaks", streaks),
    line("records", reachedOn(records, m.records)),
    line("bulk", bulkOf(input, m.bulkKg, rules)),
  ];
}

/**
 * Bulk: the 7-day average against the 7-day average on the start date (or, with no weigh-in in
 * the 7 days up to it, the first weigh-in after it). The average is taken every day, so a badge is
 * earned the first day it is that much higher; the line's value is the gain on the latest day that
 * has an average (today, unless the last weigh-in is more than 6 days old).
 */
function bulkOf(input: MilestoneInput, kg: number[], rules: Rules): { total: number; badges: Badge[] } {
  const badges: Badge[] = kg.map(threshold => ({ threshold, earnedOn: null }));
  const weighed = weighInsOf(input.snapshot.bodyEntries, input.today);
  let baseDay = input.startDate;
  let base = avg7On(weighed, baseDay, rules.bodyweight);
  if (base == null) {
    const next = weighed.find(w => w.date > input.startDate);
    if (!next) return { total: 0, badges };
    baseDay = next.date;
    base = avg7On(weighed, baseDay, rules.bodyweight)!;
  }
  // The same mean as avg7On, over a window that slides one day at a time.
  let latest = base;
  let lo = 0;
  let hi = 0;
  for (let day = baseDay; day <= input.today; day = addDays(day, 1)) {
    const from = addDays(day, -(rules.bodyweight.avgDays - 1));
    while (hi < weighed.length && weighed[hi].date <= day) hi++;
    while (lo < hi && weighed[lo].date < from) lo++;
    if (lo === hi) continue;
    let sum = 0;
    for (let i = lo; i < hi; i++) sum += weighed[i].kg;
    const avg = sum / (hi - lo);
    latest = avg;
    for (const b of badges) if (b.earnedOn == null && avg - base >= b.threshold - 1e-9) b.earnedOn = day;
  }
  return { total: Math.round((latest - base) * 100) / 100, badges };
}
