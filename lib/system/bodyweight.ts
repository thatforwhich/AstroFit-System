// Bodyweight (SPEC §11, §14): weigh-ins, the 7-day average, the target lane, the trend and "at
// this pace". Pure and display only: no XP. Safe on the client (the snapshot import is types only).

import { addDays } from "../tz";
import { RULES, type Rules } from "./rules";
import type { SnapshotBodyEntry } from "./snapshot";

type BodyweightRules = Rules["bodyweight"];

/**
 * SPEC §11 config: a goal weight and a weekly rate in kg (positive to gain, negative to lose),
 * and the local day the target was set, where its lane starts.
 */
export type BodyweightTarget = { goalKg: number; ratePerWeek: number; setOn: string };

export type WeighIn = { date: string; kg: number };

const DAY_MS = 86_400_000;
/** Whole days from day `a` to day `b` (negative when b is earlier). */
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
/** Days rounded up to whole ones, without float noise (28.000000000000004 is 28). */
const wholeDays = (days: number) => Math.ceil(days - 1e-9);
const maxDay = (a: string, b: string) => (a > b ? a : b);
const minDay = (a: string, b: string) => (a < b ? a : b);

/** Weigh-ins on or before today, oldest first. Entries without a weight don't count. */
export function weighInsOf(entries: SnapshotBodyEntry[], today: string): WeighIn[] {
  return entries
    .filter((e): e is SnapshotBodyEntry & { weightKg: number } => e.weightKg != null && e.weightKg > 0 && e.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map(e => ({ date: e.date, kg: e.weightKg }));
}

/** Mean of the weigh-ins in the 7 days ending `day` (that day and the 6 before), or null if none. */
export function avg7On(weighIns: WeighIn[], day: string, rules: BodyweightRules = RULES.bodyweight): number | null {
  const from = addDays(day, -(rules.avgDays - 1));
  let n = 0;
  let sum = 0;
  for (const w of weighIns) if (w.date >= from && w.date <= day) { n++; sum += w.kg; }
  return n ? sum / n : null;
}

/** Every weigh-in with the 7-day average on its day: the dots and the average line (SPEC §11). */
export function averageSeries(weighIns: WeighIn[], rules: BodyweightRules = RULES.bodyweight): (WeighIn & { avg7: number })[] {
  const out: (WeighIn & { avg7: number })[] = [];
  let first = 0;
  for (let i = 0; i < weighIns.length; i++) {
    const from = addDays(weighIns[i].date, -(rules.avgDays - 1));
    while (weighIns[first].date < from) first++;
    let sum = 0;
    for (let j = first; j <= i; j++) sum += weighIns[j].kg;
    out.push({ ...weighIns[i], avg7: sum / (i - first + 1) });
  }
  return out;
}

export type Trend = {
  /** Slope of the least-squares line through the window's weigh-ins, in kg a week. */
  kgPerWeek: number;
  /** How many weigh-ins it rests on, and the first and last of their days. */
  weighIns: number;
  from: string;
  to: string;
};

/**
 * The trend over the `days` days ending today (SPEC §11: the last 4 weeks), as the slope of a
 * least-squares line through the weigh-ins in them. Null with fewer than `minTrendWeighIns`
 * weigh-ins, or when they span fewer than `minTrendSpanDays` days, where a slope means little.
 */
export function trendOf(weighIns: WeighIn[], today: string, days: number = RULES.bodyweight.trendDays, rules: BodyweightRules = RULES.bodyweight): Trend | null {
  const from = addDays(today, -(days - 1));
  const pts = weighIns.filter(w => w.date >= from && w.date <= today);
  if (pts.length < rules.minTrendWeighIns) return null;
  const xs = pts.map(p => daysBetween(from, p.date));
  if (xs[xs.length - 1] - xs[0] < rules.minTrendSpanDays) return null;
  const mx = xs.reduce((a, x) => a + x, 0) / xs.length;
  const my = pts.reduce((a, p) => a + p.kg, 0) / pts.length;
  let sxy = 0;
  let sxx = 0;
  pts.forEach((p, i) => { sxy += (xs[i] - mx) * (p.kg - my); sxx += (xs[i] - mx) ** 2; });
  return { kgPerWeek: (sxy / sxx) * 7, weighIns: pts.length, from: pts[0].date, to: pts[pts.length - 1].date };
}

export type Lane = {
  /** Where the lane's line starts: the day and the 7-day average on it. */
  startDay: string;
  startKg: number;
  /** The first day the line is at the goal; it stays there after. */
  goalDay: string;
};

/**
 * SPEC §11's target lane: it starts at the 7-day average on the day the target was set and moves
 * at the weekly rate until it reaches the goal, where it stays. With no weigh-in in the 7 days up
 * to that day it starts at the first weigh-in after it instead; null until there is one.
 */
export function laneOf(target: BodyweightTarget, weighIns: WeighIn[], rules: BodyweightRules = RULES.bodyweight): Lane | null {
  let startDay = target.setOn;
  let startKg = avg7On(weighIns, startDay, rules);
  if (startKg == null) {
    const next = weighIns.find(w => w.date > target.setOn);
    if (!next) return null;
    startDay = next.date;
    startKg = avg7On(weighIns, startDay, rules)!;
  }
  const days = ((target.goalKg - startKg) * 7) / target.ratePerWeek;
  return { startDay, startKg, goalDay: addDays(startDay, days > 0 && Number.isFinite(days) ? wholeDays(days) : 0) };
}

/** The lane's line on a day (kg), never past the goal; null before the lane starts. */
export function laneAt(lane: Lane, target: BodyweightTarget, day: string): number | null {
  if (day < lane.startDay) return null;
  const kg = lane.startKg + (target.ratePerWeek * daysBetween(lane.startDay, day)) / 7;
  return target.ratePerWeek >= 0 ? Math.min(kg, target.goalKg) : Math.max(kg, target.goalKg);
}

/** Where the 7-day average sits against the lane, in the target's direction: ahead means further along. */
export type LaneStatus = "ahead" | "in" | "behind";

export function laneStatusOf(target: BodyweightTarget, laneKg: number | null, avgKg: number | null, rules: BodyweightRules = RULES.bodyweight): LaneStatus | null {
  if (laneKg == null || avgKg == null) return null;
  const along = (avgKg - laneKg) * Math.sign(target.ratePerWeek);
  if (along > rules.laneHalfWidthKg) return "ahead";
  if (along < -rules.laneHalfWidthKg) return "behind";
  return "in";
}

/** SPEC §11's "at this pace: <goal> by <date>". */
export type Pace =
  /** The 7-day average is at the goal or past it, in the target's direction. */
  | { kind: "reached" }
  /** At the trend's pace the 7-day average reaches the goal on `day`, `days` from today. */
  | { kind: "date"; day: string; days: number }
  /** The trend is flat or heads away from the goal. */
  | { kind: "away" }
  /** Further than `maxPaceDays` away at this pace. */
  | { kind: "slow" }
  /** No weigh-in in the last 7 days, or too few in the last 4 weeks for a trend. */
  | { kind: "unknown" };

/** From today's 7-day average along the trend to the goal. */
export function paceOf(target: BodyweightTarget, avgKg: number | null, trend: Trend | null, today: string, rules: BodyweightRules = RULES.bodyweight): Pace {
  if (avgKg == null) return { kind: "unknown" };
  const dir = Math.sign(target.ratePerWeek);
  const toGo = target.goalKg - avgKg;
  if (toGo * dir <= 0) return { kind: "reached" };
  if (!trend) return { kind: "unknown" };
  if (trend.kgPerWeek * dir <= 0) return { kind: "away" };
  const days = wholeDays((toGo * 7) / trend.kgPerWeek);
  if (days > rules.maxPaceDays) return { kind: "slow" };
  return { kind: "date", day: addDays(today, days), days };
}

export type BodyweightSummary = {
  /** The latest weigh-in on or before today (kg), or null. */
  latest: { date: string; weightKg: number } | null;
  /** Mean of the weigh-ins in the 7 days ending today (today and the 6 before), in kg; null if none. */
  avg7: number | null;
  /** How many weigh-ins that average holds. */
  count7: number;
  /** The target, if one is set, with where today's average sits against its lane and the pace. */
  target: BodyweightTarget | null;
  laneStatus: LaneStatus | null;
  pace: Pace | null;
};

/** Home's bodyweight card (SPEC §14). `entries` are body entries (one per local day); only those with a weight count. */
export function bodyweightSummary(entries: SnapshotBodyEntry[], today: string, target: BodyweightTarget | null = null, rules: Rules = RULES): BodyweightSummary {
  const weighed = weighInsOf(entries, today);
  const last = weighed[weighed.length - 1];
  const from = addDays(today, -(rules.bodyweight.avgDays - 1));
  const count7 = weighed.filter(w => w.date >= from).length;
  const avg7 = avg7On(weighed, today, rules.bodyweight);
  const lane = target ? laneOf(target, weighed, rules.bodyweight) : null;
  return {
    latest: last ? { date: last.date, weightKg: last.kg } : null,
    avg7,
    count7,
    target,
    laneStatus: target && lane ? laneStatusOf(target, laneAt(lane, target, today), avg7, rules.bodyweight) : null,
    pace: target ? paceOf(target, avg7, trendOf(weighed, today, rules.bodyweight.trendDays, rules.bodyweight), today, rules.bodyweight) : null,
  };
}

/** A day and a weight in kg: one point of a line on the chart. */
export type DayKg = { date: string; kg: number };

export type BodyweightView = BodyweightSummary & {
  today: string;
  /** The chart's first and last day. The last can be after today, to show the lane and the projection. */
  from: string;
  to: string;
  /** Weigh-ins from `from` to today, each with the 7-day average on its day. */
  points: (WeighIn & { avg7: number })[];
  /** Every weigh-in so far, and the day of the first one. */
  total: number;
  firstDay: string | null;
  /** The last 4 weeks' trend (SPEC §11), or null. */
  trend: Trend | null;
  /** The lane's line inside the chart: where it starts (or `from`), the day it reaches the goal, `to`. Empty without one. */
  lane: DayKg[];
  /** The dashed projection, from today's 7-day average along the trend to the goal or the chart's end. */
  projection: [DayKg, DayKg] | null;
  /** Whether the goal falls inside the chart (the lane or the projection reaches it by `to`). */
  goalInView: boolean;
  /** The weights the chart has to show, in kg: dots, averages, the lane with its width, projection, goal. */
  range: [number, number] | null;
};

/**
 * The Progress screen's bodyweight chart (SPEC §11, §14) for the last `weeks` weeks (0: all of it).
 * It starts at the first weigh-in when that is later, but always shows at least the last 7 days.
 * With a target it runs on past today: to a little after the day "at this pace" gives, but no
 * further ahead than it looks back (or 4 weeks, if more); without such a day, a quarter as far
 * ahead as it looks back, and at least a week.
 */
export function bodyweightView(entries: SnapshotBodyEntry[], target: BodyweightTarget | null, today: string, weeks: number, rules: Rules = RULES): BodyweightView {
  const r = rules.bodyweight;
  const all = weighInsOf(entries, today);
  const summary = bodyweightSummary(entries, today, target, rules);
  const trend = trendOf(all, today, r.trendDays, r);
  const empty = { ...summary, today, from: today, to: today, points: [], total: 0, firstDay: null, trend, lane: [], projection: null, goalInView: false, range: null };
  if (!all.length) return empty;

  const firstDay = all[0].date;
  let from = weeks > 0 ? maxDay(addDays(today, -(7 * weeks - 1)), firstDay) : firstDay;
  from = minDay(from, addDays(today, -(r.avgDays - 1)));
  const span = daysBetween(from, today);
  const points = averageSeries(all, r).filter(p => p.date >= from);

  let to = today;
  const pace = summary.pace;
  if (target) {
    const ahead = Math.max(span, 28);
    to = pace?.kind === "date"
      ? minDay(addDays(pace.day, Math.max(3, Math.ceil(span / 10))), addDays(today, ahead))
      : addDays(today, Math.max(7, Math.round(span / 4)));
  }

  const laneInfo = target ? laneOf(target, all, r) : null;
  const lane: DayKg[] = [];
  if (target && laneInfo && laneInfo.startDay <= to) {
    const start = maxDay(laneInfo.startDay, from);
    lane.push({ date: start, kg: laneAt(laneInfo, target, start)! });
    if (laneInfo.goalDay > start && laneInfo.goalDay < to) lane.push({ date: laneInfo.goalDay, kg: target.goalKg });
    if (to > start) lane.push({ date: to, kg: laneAt(laneInfo, target, to)! });
  }

  let projection: [DayKg, DayKg] | null = null;
  if (target && trend && summary.avg7 != null && pace && pace.kind !== "reached" && to > today) {
    const end = pace.kind === "date" && pace.day <= to
      ? { date: pace.day, kg: target.goalKg }
      : { date: to, kg: summary.avg7 + (trend.kgPerWeek / 7) * daysBetween(today, to) };
    projection = [{ date: today, kg: summary.avg7 }, end];
  }

  const goalInView = !!target && ((laneInfo != null && laneInfo.goalDay <= to && lane.length > 0) || (pace?.kind === "date" && pace.day <= to));
  const ys = [
    ...points.flatMap(p => [p.kg, p.avg7]),
    ...lane.flatMap(p => [p.kg - r.laneHalfWidthKg, p.kg + r.laneHalfWidthKg]),
    ...(projection ? projection.map(p => p.kg) : []),
    ...(goalInView && target ? [target.goalKg] : []),
  ];

  return {
    ...summary, today, from, to, points, total: all.length, firstDay, trend, lane, projection, goalInView,
    range: ys.length ? [Math.min(...ys), Math.max(...ys)] : null,
  };
}
