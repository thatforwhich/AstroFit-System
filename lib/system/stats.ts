// SPEC §9: derived stats, 0–100, over a rolling window ending on a day. Pure.
// Curves are linear starting points from rules.stats, tuned in M6.

import { addDays, localDay } from "../tz";
import { bestE1rm, finishedInOrder, isWorking, type LiftHistory } from "./lifts";
import type { PlanOutcome } from "./plan";
import { DAILY_PARTS, STAT_NAMES, STR_PATTERNS, type DailyPart, type Pattern, type Rank, type Rules, type StatName } from "./rules";
import type { Snapshot, SnapshotSession } from "./snapshot";

export type Stats = Record<StatName, number>;

export type StatsInput = {
  snapshot: Snapshot;
  tz: string;
  startDate: string;
  /** Planned days on non-paused days, matched to sessions. */
  plan: PlanOutcome[];
  totalsByDay: Map<string, Record<DailyPart, number>>;
  dailyExercises: Set<number>;
  history: LiftHistory;
  rules: Rules;
};

/** What the day loop knows so far; read when stats are computed. */
export type StatsProgress = {
  dailyCleared: Set<string>;
  paused: Set<string>;
  /** Rank at the start of each judged day, for daily targets. Days without one use E. */
  rankOn: Map<string, Rank>;
};

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const score = (n: number) => Math.round(clamp01(n) * 100);

/** Best e1RM per movement pattern over the given sessions (weight_reps exercises only). */
export function patternBests(sessions: SnapshotSession[], patternOf: Map<number, Pattern>): Map<Pattern, number> {
  const out = new Map<Pattern, number>();
  for (const s of sessions) {
    const seen = new Set<number>();
    for (const st of s.sets) {
      const ex = st.exerciseId;
      if (ex == null || seen.has(ex)) continue;
      seen.add(ex);
      const p = patternOf.get(ex);
      if (!p) continue;
      const best = bestE1rm(s, ex);
      if (best > (out.get(p) ?? 0)) out.set(p, best);
    }
  }
  return out;
}

/** Exercise id → movement pattern, for weight_reps exercises with one of the STR patterns. */
export function patternMap(snapshot: Snapshot): Map<number, Pattern> {
  const valid = new Set<string>(STR_PATTERNS);
  const out = new Map<number, Pattern>();
  for (const e of snapshot.exercises) if (e.logType === "weight_reps" && e.pattern && valid.has(e.pattern)) out.set(e.id, e.pattern as Pattern);
  return out;
}

export function statsCalculator(input: StatsInput) {
  const { snapshot, tz, startDate, plan, totalsByDay, dailyExercises, history, rules } = input;
  const r = rules.stats;
  const weeks = r.windowDays / 7;
  const sessions = finishedInOrder(snapshot).map(s => ({
    s, day: localDay(s.startedAt, tz),
    work: s.sets.filter(st => isWorking(st) && st.exerciseId != null && !dailyExercises.has(st.exerciseId)),
  }));
  const patternOf = patternMap(snapshot);
  const weights = snapshot.bodyEntries.filter(b => b.weightKg != null && b.weightKg > 0).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const weighInDays = [...new Set(snapshot.bodyEntries.map(b => b.date))];

  return (day: string, p: StatsProgress): Stats => {
    const from = addDays(day, -(r.windowDays - 1));
    const inWindow = (d: string) => d >= from && d <= day;
    const win = sessions.filter(w => inWindow(w.day));

    // STR: best e1RM per pattern ÷ latest body weight, against a fixed standard per pattern.
    let bw = 0;
    for (const b of weights) if (b.date <= day) bw = b.weightKg!;
    let str = 0;
    if (bw > 0) {
      const bests = patternBests(win.map(w => w.s), patternOf);
      str = STR_PATTERNS.reduce((n, pat) => n + clamp01((bests.get(pat) ?? 0) / bw / r.strStandards[pat]), 0) / STR_PATTERNS.length;
    }

    // VIT: share of planned sessions done + share of dailies cleared, over judged days.
    const judged = (d: string) => d >= startDate && inWindow(d) && !p.paused.has(d);
    const plannedHere = plan.filter(o => judged(o.day) && ((o.doneOn != null && o.doneOn <= day) || addDays(o.day, rules.makeupDays) < day));
    const planShare = plannedHere.length ? plannedHere.filter(o => o.doneOn != null && o.doneOn <= day).length / plannedHere.length : null;
    const dailyDays: string[] = [];
    for (let d = from > startDate ? from : startDate; d <= day; d = addDays(d, 1)) {
      if (p.paused.has(d)) continue;
      if (d < day || p.dailyCleared.has(d)) dailyDays.push(d);
    }
    const dailyShare = dailyDays.length ? dailyDays.filter(d => p.dailyCleared.has(d)).length / dailyDays.length : null;
    const vitParts = [planShare, dailyShare].filter((v): v is number => v != null);
    const vit = vitParts.length ? vitParts.reduce((a, b) => a + b, 0) / vitParts.length : 0;

    // END: weekly working sets vs target, plus daily-quest work vs that day's targets.
    const workSets = win.reduce((n, w) => n + w.work.length, 0);
    let dailyWork = 0;
    for (let d = from; d <= day; d = addDays(d, 1)) {
      const t = totalsByDay.get(d);
      if (!t) continue;
      const targets = rules.dailyTargets[p.rankOn.get(d) ?? "E"];
      dailyWork += DAILY_PARTS.reduce((n, part) => n + clamp01(t[part] / targets[part]), 0) / DAILY_PARTS.length;
    }
    const end = 0.5 * clamp01(workSets / weeks / r.endWeeklySets) + 0.5 * (dailyWork / r.windowDays);

    // INT: share of compared exercises whose top set beat last time.
    let compared = 0, beat = 0;
    for (const w of win) {
      const lt = history.lastTime(w.s);
      compared += lt.compared.length;
      beat += lt.beat.length;
    }
    const int = compared ? clamp01(beat / compared / r.intBeatShare) : 0;

    // SEN: weigh-in regularity + share of working sets logged with RPE.
    const weighIns = weighInDays.filter(inWindow).length;
    const rpeShare = workSets ? win.reduce((n, w) => n + w.work.filter(st => st.rpe != null).length, 0) / workSets : 0;
    const sen = 0.5 * clamp01(weighIns / (weeks * r.senWeighInsPerWeek)) + 0.5 * rpeShare;

    const out = { STR: score(str), VIT: score(vit), END: score(end), INT: score(int), SEN: score(sen) } as Stats;
    return out;
  };
}

export const statsSum = (s: Stats) => STAT_NAMES.reduce((n, k) => n + s[k], 0);
