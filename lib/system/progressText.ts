// What the Progress screen says (R6, SPEC §11, §14) and where its bodyweight chart puts things.
// Pure and client-safe: no DB, no React, no clock. Weights arrive in kg and are shown in the user's
// unit. Tested in __tests__/progressText.test.ts.

import { kgTo, mTo, type DistanceUnit, type WeightUnit } from "../units";
import { addDays } from "../tz";
import type { BodyweightTarget, LaneStatus, Pace, Trend } from "./bodyweight";
import { dayShort, dayWeekday } from "./display";
import type { HistoryDay } from "./history";
import { RULES, type Rules } from "./rules";

// ── Words ───────────────────────────────────────────────────────────────────

/** A bodyweight in the user's unit, always with one decimal: "78.2". */
export const kgText = (kg: number, unit: WeightUnit) => kgTo(kg, unit).toFixed(1);

/** "+0.25 kg a week", "−0.5 lb a week". */
export function rateText(kgPerWeek: number, unit: WeightUnit): string {
  const v = Math.round(kgTo(kgPerWeek, unit) * 100) / 100;
  const n = Math.abs(v).toFixed(2).replace(/\.?0+$/, "");
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${n} ${unit} a week`;
}

/** "Target 80.0 kg · +0.25 kg a week". */
export const targetText = (t: BodyweightTarget, unit: WeightUnit) => `Target ${kgText(t.goalKg, unit)} ${unit} · ${rateText(t.ratePerWeek, unit)}`;

/** A sentence with one strong part, for "At this pace: **80.0 kg by 26 Jan**". */
export type Strong = { before: string; strong: string; after: string };

/** SPEC §11's "at this pace: <goal> by <date>", or what stands in for it. Null without a target. */
export function paceText(
  v: { target: BodyweightTarget | null; pace: Pace | null; avg7: number | null },
  unit: WeightUnit,
  rules: Rules = RULES,
): Strong | null {
  if (!v.target || !v.pace) return null;
  const goal = `${kgText(v.target.goalKg, unit)} ${unit}`;
  switch (v.pace.kind) {
    case "reached": return { before: "Goal reached: ", strong: goal, after: ". Set the next one." };
    case "date": return { before: "At this pace: ", strong: `${goal} by ${dayShort(v.pace.day)}`, after: "" };
    case "away": return { before: "At this pace: ", strong: "never", after: `. The trend runs away from ${goal}.` };
    case "slow": return { before: "At this pace: ", strong: `more than ${Math.round(rules.bodyweight.maxPaceDays / 365)} years`, after: ` to ${goal}.` };
    case "unknown": return v.avg7 == null
      ? { before: "", strong: "No weigh-in in the last 7 days.", after: " Weigh in to see the pace." }
      : { before: "", strong: "Too few weigh-ins to judge the pace.", after: ` It needs ${rules.bodyweight.minTrendWeighIns} over a week or more.` };
  }
}

const LANE_WORDS: Record<LaneStatus, string> = { ahead: "ahead of the lane", in: "in the lane", behind: "behind the lane" };

/** "Last 4 weeks: +0.32 kg a week, ahead of the lane." Null without a trend. */
export function trendText(trend: Trend | null, laneStatus: LaneStatus | null, unit: WeightUnit, rules: Rules = RULES): string | null {
  if (!trend) return null;
  const lane = laneStatus ? `, ${LANE_WORDS[laneStatus]}` : "";
  return `Last ${Math.round(rules.bodyweight.trendDays / 7)} weeks: ${rateText(trend.kgPerWeek, unit)}${lane}.`;
}

/** Home's line under the bodyweight card: "Target 80.0 kg · ahead of the lane", or null without a target. */
export function laneLine(target: BodyweightTarget | null, laneStatus: LaneStatus | null, pace: Pace | null, unit: WeightUnit): string | null {
  if (!target) return null;
  const goal = `Target ${kgText(target.goalKg, unit)} ${unit}`;
  if (pace?.kind === "reached") return `${goal} · reached`;
  return laneStatus ? `${goal} · ${LANE_WORDS[laneStatus]}` : goal;
}

/** A history row's title and line: "Upper A + Run", "Sat 12 Dec · 16 sets · 5.2 km · 58 min". */
export function historyText(d: HistoryDay, distanceUnit: DistanceUnit): { title: string; sub: string } {
  const min = Math.round(d.durationS / 60);
  const time = min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
  const km = Math.round(mTo(d.distanceM, distanceUnit) * 10) / 10;
  const parts = [
    dayWeekday(d.day),
    d.sets > 0 ? `${d.sets} ${d.sets === 1 ? "set" : "sets"}` : null,
    d.distanceM > 0 ? `${km} ${distanceUnit}` : null,
    d.durationS >= 60 ? time : null,
  ];
  return { title: d.sessions.map(s => s.name).join(" + "), sub: parts.filter(Boolean).join(" · ") };
}

// ── Chart geometry ──────────────────────────────────────────────────────────

/** Days since 1970-01-01 for a YYYY-MM-DD day: the chart's x. */
export const dayNumber = (day: string) => Math.round(Date.parse(`${day}T00:00:00Z`) / 86_400_000);

/** The tick step for `span`: 1, 2 or 5 times a power of ten, giving at most `maxTicks` gaps. */
export function niceStep(span: number, maxTicks: number): number {
  const raw = span / Math.max(1, maxTicks);
  const pow = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map(m => m * pow).find(s => s >= raw - 1e-12)!;
}

/**
 * The y axis for weights from `lo` to `hi` (already in the display unit): widened to `minSpan` so
 * a flat stretch isn't blown up, padded a little, then rounded out to whole ticks.
 */
export function yScale(lo: number, hi: number, minSpan: number, maxTicks = 4): { min: number; max: number; ticks: number[] } {
  if (hi - lo < minSpan) {
    const mid = (lo + hi) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const pad = (hi - lo) * 0.08;
  const step = niceStep(hi - lo + 2 * pad, maxTicks);
  const min = Math.floor((lo - pad) / step) * step;
  const max = Math.ceil((hi + pad) / step) * step;
  const ticks: number[] = [];
  for (let i = 0; min + i * step <= max + step / 1000; i++) ticks.push(Math.round((min + i * step) * 1000) / 1000);
  return { min, max, ticks };
}

const MONTHS3 = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Labels along the x axis between `from` and `to`: the first of each month ("Oct"), keeping at
 * most `max` of them; for a span of 8 weeks or less, Mondays instead ("7 Dec"), every one or two.
 */
export function xTicks(from: string, to: string, max = 6): { day: string; label: string }[] {
  const span = dayNumber(to) - dayNumber(from);
  const out: { day: string; label: string }[] = [];
  if (span <= 56) {
    const every = span > 28 ? 14 : 7;
    let d = from;
    while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1);
    for (; d <= to; d = addDays(d, every)) if (d > from) out.push({ day: d, label: dayShort(d) });
    return out;
  }
  const [y0, m0] = from.split("-").map(Number);
  for (let y = y0, m = m0; ; m++) {
    if (m > 12) { m = 1; y++; }
    const day = `${y}-${String(m).padStart(2, "0")}-01`;
    if (day > to) break;
    if (day > from) out.push({ day, label: MONTHS3[m - 1] });
  }
  const every = Math.ceil(out.length / max);
  return out.filter((_, i) => i % every === 0);
}
