// SPEC §10a: honour-system check-ins. Advice the System gives only on days your data calls for it:
// Rest, Eat or Stretch, at most one a day and three a week, +10 XP when you confirm it that day.
// Pure: the engine hands over what it has worked out, and the confirmed check-ins (the one thing
// the System records itself, `system_checkins`) come in with the config.

import { addDays, mondayOf } from "../tz";
import { avg7On, trendOf, type BodyweightTarget, type WeighIn } from "./bodyweight";
import { CHECKIN_NAMES } from "./checkinText";
import { RULES, type Rules } from "./rules";

export type CheckinKind = "rest" | "eat" | "stretch";
/** In priority order: when several trigger on one day, the first wins. */
export const CHECKIN_KINDS: readonly CheckinKind[] = ["rest", "eat", "stretch"];

export const isCheckinKind = (v: unknown): v is CheckinKind => typeof v === "string" && (CHECKIN_KINDS as readonly string[]).includes(v);

/** A confirmed check-in: the local day it was for, and when it was confirmed. */
export type ConfirmedCheckin = { day: string; kind: CheckinKind; at: string };

/** The check-in of one day: offered, or confirmed (which gave its XP). */
export type CheckinDay = { day: string; kind: CheckinKind; confirmed: boolean };

export type CheckinInput = {
  startDate: string;
  today: string;
  paused: Set<string>;
  /** Counted workout days (SPEC §4) from the start date to today, paused days left out. */
  counted: Set<string>;
  /** Effort XP (SPEC §4, the ledger's workout_effort) by day. */
  effortByDay: Map<string, number>;
  weighIns: WeighIn[];
  target: BodyweightTarget | null;
  confirmed: readonly ConfirmedCheckin[];
};

export type CheckinEvent = { key: string; day: string; kind: "checkin"; xp: number; reason: string };

/**
 * Rest by effort: this week's Effort XP before `day` against the weekly average of the weeks before
 * it. Needs all of those weeks on or after the start date, and some effort in them.
 */
function heavyWeek(day: string, input: CheckinInput, rules: Rules): boolean {
  const c = rules.checkins;
  const monday = mondayOf(day);
  const first = addDays(monday, -7 * c.restEffortWeeks);
  if (first < input.startDate) return false;
  let before = 0;
  for (let d = first; d < monday; d = addDays(d, 1)) before += input.effortByDay.get(d) ?? 0;
  const average = before / c.restEffortWeeks;
  if (average <= 0) return false;
  let week = 0;
  for (let d = monday; d < day; d = addDays(d, 1)) week += input.effortByDay.get(d) ?? 0;
  return week >= c.restEffortFactor * average;
}

/** Eat: a gain target set on or before `day`, the 7-day average still under the goal, and the trend behind the rate. */
function behindTarget(day: string, input: CheckinInput, rules: Rules): boolean {
  const t = input.target;
  if (!t || t.ratePerWeek <= 0 || day < t.setOn) return false;
  const avg = avg7On(input.weighIns, day, rules.bodyweight);
  if (avg == null || avg >= t.goalKg) return false;
  const trend = trendOf(input.weighIns.filter(w => w.date <= day), day, rules.checkins.eatTrendDays, rules.bodyweight);
  return trend != null && trend.kgPerWeek < t.ratePerWeek;
}

/** The check-ins whose trigger fires on `day`, in priority order. */
export function triggersOn(day: string, input: CheckinInput, rules: Rules = RULES): CheckinKind[] {
  const c = rules.checkins;
  const out: CheckinKind[] = [];
  let streak = true;
  for (let i = 1; i <= c.restStreakDays; i++) if (!input.counted.has(addDays(day, -i))) streak = false;
  if (streak || heavyWeek(day, input, rules)) out.push("rest");
  if (behindTarget(day, input, rules)) out.push("eat");
  if (input.counted.has(day)) out.push("stretch");
  return out;
}

/**
 * Every day's check-in from the start date to today. Paused days have none. A confirmed check-in
 * keeps its day and its place in the week (the first three of a week); the week's other places go
 * to the first trigger of each day, in day order, until the week has three.
 */
export function checkinDays(input: CheckinInput, rules: Rules = RULES): Map<string, CheckinDay> {
  const perWeek = rules.checkins.perWeek;
  const inRange = (d: string) => d >= input.startDate && d <= input.today && !input.paused.has(d);

  const confirmed = new Map<string, ConfirmedCheckin>();
  for (const c of [...input.confirmed].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at))) {
    if (isCheckinKind(c.kind) && inRange(c.day) && !confirmed.has(c.day)) confirmed.set(c.day, c);
  }
  const kept = new Set<string>();
  const keptInWeek = new Map<string, number>();
  for (const day of confirmed.keys()) {
    const w = mondayOf(day);
    const n = keptInWeek.get(w) ?? 0;
    if (n < perWeek) { kept.add(day); keptInWeek.set(w, n + 1); }
  }

  const out = new Map<string, CheckinDay>();
  const offeredInWeek = new Map<string, number>();
  for (let day = input.startDate; day <= input.today; day = addDays(day, 1)) {
    if (!inRange(day)) continue;
    if (kept.has(day)) {
      out.set(day, { day, kind: confirmed.get(day)!.kind, confirmed: true });
      continue;
    }
    const w = mondayOf(day);
    const offered = offeredInWeek.get(w) ?? 0;
    if ((keptInWeek.get(w) ?? 0) + offered >= perWeek) continue;
    const kind = triggersOn(day, input, rules)[0];
    if (!kind) continue;
    offeredInWeek.set(w, offered + 1);
    out.set(day, { day, kind, confirmed: false });
  }
  return out;
}

/** The ledger entries: +10 XP for each check-in confirmed on its day. */
export function checkinEvents(days: Map<string, CheckinDay>, rules: Rules = RULES): CheckinEvent[] {
  return [...days.values()].filter(d => d.confirmed).map(d => ({
    key: `checkin:${d.day}`, day: d.day, kind: "checkin" as const, xp: rules.checkins.xp, reason: `Check-in: ${CHECKIN_NAMES[d.kind]}`,
  }));
}

/** SPEC §10a advice: a rest day (no counted workout today, so far) after a counted workout yesterday. */
export const mobilityToday = (today: string, counted: Set<string>) => counted.has(addDays(today, -1)) && !counted.has(today);
