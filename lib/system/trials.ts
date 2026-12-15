// SPEC §8: rank trials. Pure. Each check reads what the engine's day loop knows on a day.
// Trials are taken in order: a rank's trial opens once its level is reached and the previous
// rank's trial is cleared.

import { addDays, mondayOf } from "../tz";
import { RANKS, STAT_NAMES, rankName, type Pattern, type Rank, type Rules } from "./rules";
import { patternBests } from "./stats";
import type { Stats } from "./stats";
import type { SnapshotSession } from "./snapshot";

/**
 * Monday → the local day that week's Full attendance cleared (its `target`-th counted workout), or
 * null. Weeks without a counted workout are absent. `counted` holds days with a counted workout.
 */
export function attendanceByWeek(counted: Iterable<string>, target: number): Map<string, string | null> {
  const byWeek = new Map<string, string[]>();
  for (const d of [...counted].sort()) {
    const w = mondayOf(d);
    byWeek.set(w, [...(byWeek.get(w) ?? []), d]);
  }
  const out = new Map<string, string | null>();
  for (const [w, days] of byWeek) out.set(w, days[target - 1] ?? null);
  return out;
}

const clearedBy = (weeks: Map<string, string | null>, week: string, day: string) => {
  const c = weeks.get(week);
  return c != null && c <= day;
};

/** Consecutive weeks of Full attendance cleared by `day`, ending with this week (or last week if this one isn't cleared yet). */
export function attendanceRun(weeks: Map<string, string | null>, day: string): number {
  let w = mondayOf(day);
  if (!clearedBy(weeks, w, day)) w = addDays(w, -7);
  let n = 0;
  while (clearedBy(weeks, w, day)) { n++; w = addDays(w, -7); }
  return n;
}

/** Weeks with Full attendance cleared by `day` among the `span` weeks ending with this week. */
export function attendanceIn(weeks: Map<string, string | null>, day: string, span: number): number {
  let n = 0;
  for (let i = 0, w = mondayOf(day); i < span; i++, w = addDays(w, -7)) if (clearedBy(weeks, w, day)) n++;
  return n;
}

export type TrialContext = {
  day: string;
  streak: number;
  attendance: Map<string, string | null>;
  /** Day the player's rank first reached C, or null. */
  reachedC: string | null;
  /** Finished sessions with their local day, in time order. */
  sessions: { s: SnapshotSession; day: string }[];
  patternOf: Map<number, Pattern>;
  /** Days in a row (ending `day`) with no decay tier in effect, counted from the start date. */
  daysWithoutTier: number;
  stats: () => Stats;
};

export type TrialRank = Exclude<Rank, "E">;

/** Patterns whose best e1RM after `reachedC` beats the best up to and including it by the trial's margin. */
export function patternsImproved(ctx: TrialContext, rules: Rules): number {
  if (!ctx.reachedC) return 0;
  const c = ctx.reachedC;
  const base = patternBests(ctx.sessions.filter(w => w.day <= c).map(w => w.s), ctx.patternOf);
  const now = patternBests(ctx.sessions.filter(w => w.day > c && w.day <= ctx.day).map(w => w.s), ctx.patternOf);
  let n = 0;
  for (const [p, b] of base) if (b > 0 && (now.get(p) ?? 0) >= b * (1 + rules.trials.B.e1rmGain) - 1e-9) n++;
  return n;
}

export function trialMet(rank: TrialRank, ctx: TrialContext, rules: Rules): boolean {
  const t = rules.trials;
  switch (rank) {
    case "D": return ctx.streak >= t.D.streakDays;
    case "C": return attendanceRun(ctx.attendance, ctx.day) >= t.C.attendanceWeeks;
    case "B": return patternsImproved(ctx, rules) >= t.B.patterns;
    case "A": {
      if (attendanceIn(ctx.attendance, ctx.day, t.A.weeks) < t.A.attendanceWeeks) return false;
      const s = ctx.stats();
      return STAT_NAMES.reduce((n, k) => n + s[k], 0) >= t.A.statsSum;
    }
    case "S": {
      if (ctx.daysWithoutTier < t.S.noDecayDays) return false;
      const s = ctx.stats();
      return STAT_NAMES.every(k => s[k] >= t.S.minStat);
    }
  }
}

/** What each trial asks, for the quest log. */
export function trialText(rank: TrialRank, rules: Rules): string {
  const t = rules.trials;
  switch (rank) {
    case "D": return `Hold a ${t.D.streakDays}-day daily-quest streak`;
    case "C": return `${t.C.attendanceWeeks} weeks in a row hitting your weekly target`;
    case "B": return `e1RM +${Math.round(t.B.e1rmGain * 100)}% on ${t.B.patterns} movement patterns since reaching ${rankName("C")}`;
    case "A": return `Your weekly target in ${t.A.attendanceWeeks} of the last ${t.A.weeks} weeks, and stats totalling ${t.A.statsSum}+`;
    case "S": return `${t.S.noDecayDays} days without a decay tier, and every stat at ${t.S.minStat}+`;
  }
}

/** The highest rank a level allows. */
export function rankForLevel(level: number, rules: Rules): Rank {
  let out: Rank = "E";
  for (const r of RANKS) if (level >= rules.rankLevels[r]) out = r;
  return out;
}
