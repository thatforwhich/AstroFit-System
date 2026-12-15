// What the System's screens say (Home, Quests): labels, progress rows and short lines, built from
// GET /api/system's data. Pure and client-safe: no DB, no React, no clock. Wording is original,
// short and blunt; ranks always by name, never by letter (SPEC §8, §13). Tested in
// __tests__/display.test.ts.

import { addDays } from "../tz";
import type { DailyDay, DailyTotals, DecayStatus, PenaltyQuest, TrialStatus } from "./engine";
import { DAILY_PARTS, RULES, rankName, xpForLevel, type DailyPart, type Rank, type Rules, type Wildcard } from "./rules";
import { WEEKLY_NAMES, type WeekStatus, type WeeklyQuest } from "./weekly";

// ── Numbers ─────────────────────────────────────────────────────────────────

/** Whole number with thousands separators: 2380 → "2,380". */
export function fmtCount(n: number): string {
  const s = String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return n < 0 && Math.round(n) !== 0 ? `−${s}` : s;
}

/** XP with its sign, minus as a real minus sign: "+100", "−150", "0". */
export function signedXp(n: number): string {
  return n > 0 ? `+${fmtCount(n)}` : fmtCount(n);
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "a", "a and b", "a, b and c". */
export function joinAnd(items: string[]): string {
  return items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const pct = (done: number, of: number) => (of > 0 ? Math.max(0, Math.min(100, (done / of) * 100)) : 0);

// ── Days (a bare local YYYY-MM-DD, never shifted by a time zone) ───────────

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const parts = (day: string) => day.split("-").map(Number) as [number, number, number];
const weekday = (day: string) => {
  const [y, m, d] = parts(day);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

/** "2026-12-07" → "7 December". */
export function dayText(day: string): string {
  const [, m, d] = parts(day);
  return `${d} ${MONTHS[m - 1]}`;
}

/** "2026-12-07" → "7 Dec" (the log). */
export function dayShort(day: string): string {
  const [, m, d] = parts(day);
  return `${d} ${MONTHS[m - 1].slice(0, 3)}`;
}

/** "2026-12-17" → "Thu 17 Dec". */
export function dayWeekday(day: string): string {
  return `${weekday(day).slice(0, 3)} ${dayShort(day)}`;
}

/** "2026-12-17" → "Thursday 17 December". */
export function dayLong(day: string): string {
  return `${weekday(day)} ${dayText(day)}`;
}

/** XP between the start of `level` and the next one (SPEC §7). */
export const levelSpan = (level: number) => xpForLevel(level + 1) - xpForLevel(level);

// ── Momentum (SPEC §4) ──────────────────────────────────────────────────────

export type MomentumView = {
  /** "×1.38" */
  label: string;
  /** Position on the ×1.0 to ×1.5 scale, 0–100. */
  pct: number;
  /** At the top of the scale: earned, so it burns gold. */
  full: boolean;
  /** Counted workouts in the window that light it fully: twice the weekly target. */
  needed: number;
  note: string;
};

export function momentumView(momentum: number, recent: number, target: number, rules: Rules = RULES): MomentumView {
  const m = rules.momentum;
  const p = pct(momentum - 1, m.bonus);
  const needed = 2 * target;
  const full = p >= 100 - 1e-9;
  const n = recent === 0 ? "No workouts" : plural(recent, "workout");
  return {
    label: `×${momentum.toFixed(2)}`,
    pct: p,
    full,
    needed,
    note: `${n} in the last ${m.days} days. ${full ? "Fully lit." : `${needed} lights it fully.`}`,
  };
}

/** The scale under the momentum meter: ×1.0, ×1.1 … ×1.5. */
export function momentumScale(rules: Rules = RULES): string[] {
  const steps = Math.round(rules.momentum.bonus * 10);
  return Array.from({ length: steps + 1 }, (_, i) => `×${(1 + i / 10).toFixed(1)}`);
}

// ── Daily quest and penalty quest (SPEC §3, §6.1) ───────────────────────────

export const PART_LABELS: Record<DailyPart, string> = { pushup: "Push-ups", situp: "Sit-ups", squat: "Squats", plank: "Plank" };

const LEFT_TEXT: Record<DailyPart, (n: number) => string> = {
  pushup: n => plural(n, "push-up"),
  situp: n => plural(n, "sit-up"),
  squat: n => plural(n, "squat"),
  plank: n => `${n} s of plank`,
};

/** What's still to do: "15 sit-ups and 30 s of plank". Empty when nothing is left. */
export function leftText(left: Record<DailyPart, number>): string {
  return joinAnd(DAILY_PARTS.filter(p => left[p] > 0).map(p => LEFT_TEXT[p](left[p])));
}

/** A day's targets in words: "40 push-ups, 40 sit-ups, 50 squats and 90 s of plank". */
export function targetsText(rank: Rank, rules: Rules = RULES): string {
  const t = rules.dailyTargets[rank];
  const parts = DAILY_PARTS.map(p => LEFT_TEXT[p](t[p]));
  if (t.weightedVariant) parts.push("one weighted set");
  return joinAnd(parts);
}

export type PartRow = { part: DailyPart; label: string; done: number; target: number; pct: number; full: boolean; text: string };

export function partRows(targets: Record<DailyPart, number>, totals: DailyTotals): PartRow[] {
  return DAILY_PARTS.map(part => {
    const done = totals[part];
    const target = targets[part];
    return { part, label: PART_LABELS[part], done, target, pct: pct(done, target), full: done >= target, text: `${done} / ${target}${part === "plank" ? " s" : ""}` };
  });
}

export type DailyScrollView = {
  kind: "daily" | "penalty";
  title: string;
  sub: string;
  rows: PartRow[];
  /** "2 of 4" while open; null once cleared (the seal says it) or when there is nothing to judge. */
  state: string | null;
  cleared: boolean;
  /** An open penalty quest: a live threat. */
  threat: boolean;
  /** The S-rank weighted set is part of today's quest. */
  weighted: boolean;
  foot: string;
  /** Show the quick-log action. */
  canLog: boolean;
};

/**
 * Today's quest scroll. On a penalty day the penalty quest takes the daily's place: it includes the
 * daily (its targets are the daily's plus half), so clearing it clears both.
 */
export function dailyScroll(
  v: { daily: DailyDay; penalty: PenaltyQuest | null; quickLog: Record<DailyPart, number>; streak: number },
  rules: Rules = RULES,
): DailyScrollView {
  const { daily, penalty } = v;
  const pen = penalty && penalty.day === daily.day ? penalty : null;
  const targets = pen ? pen.targets : daily.targets;
  const rows = partRows(targets, pen ? pen.totals : daily.totals);
  const done = rows.filter(r => r.full).length;
  const left = leftText(v.quickLog);
  const weighted = targets.weightedVariant;
  const fail = Math.abs(rules.penalty.dailyFailXp);

  if (pen) {
    const cleared = pen.status === "cleared";
    return {
      kind: "penalty", title: "Penalty quest", sub: "Yesterday's daily was missed. Today's targets, plus half.",
      rows, state: cleared ? null : "Open", cleared, threat: !cleared, weighted,
      foot: cleared ? "Penalty quest cleared. Today's daily counts too." : `${left || "One weighted set"} left. Miss it: ${signedXp(-fail)} XP.`,
      canLog: !cleared,
    };
  }
  const base = { kind: "daily" as const, title: "Daily quest", sub: "Body conditioning · resets at midnight", rows, threat: false, weighted };
  switch (daily.status) {
    case "cleared":
      return { ...base, state: null, cleared: true, canLog: false, foot: `Daily quest cleared. ${signedXp(rules.dailyClearXp)} XP. Streak: ${plural(v.streak, "day")}.` };
    case "paused":
      return { ...base, state: "Paused", cleared: false, canLog: false, foot: "Paused today. No quest, no penalty." };
    case "not_started":
    case "disabled":
      return { ...base, state: null, cleared: false, canLog: false, foot: "The System hasn't started yet." };
    default:
      return {
        ...base, state: `${done} of ${rows.length}`, cleared: false, canLog: true,
        foot: `${left || "One weighted set"} left. Clear it for ${signedXp(rules.dailyClearXp)} XP.`,
      };
  }
}

// ── Weekly quests (SPEC §5) ─────────────────────────────────────────────────

const WILDCARD_TEXT: Record<Wildcard, (target: number) => string> = {
  record: () => "Set a new e1RM record",
  volume: () => "10% more working sets than your 4-week average",
  rpe: () => "Log RPE on every working set",
  extra: t => `One workout more than your target: ${t + 1}`,
};

export type WeeklyRow = {
  quest: WeeklyQuest;
  name: string;
  sub: string;
  progress: { done: number; of: number; pct: number; text: string } | null;
  xp: number;
  cleared: boolean;
  /** Can't be cleared any more this week. */
  missed: boolean;
  available: boolean;
  chip: string;
};

const progress = (done: number, of: number, one: string, many?: string) =>
  ({ done, of, pct: pct(done, of), text: `${done} / ${of} ${of === 1 ? one : many ?? `${one}s`}` });

/**
 * The week's quests with their progress. `todayCleared`: today's daily is cleared (it's in
 * week.dailies then), so Seven for seven knows whether an earlier day was missed.
 */
export function weeklyRows(w: WeekStatus, today: string, todayCleared: boolean, rules: Rules = RULES): WeeklyRow[] {
  const dayIndex = Array.from({ length: 7 }, (_, i) => addDays(w.week, i)).indexOf(today);
  const sevenMissed = dayIndex > 0 && w.dailies - (todayCleared ? 1 : 0) < dayIndex;
  const rows: WeeklyRow[] = [];
  for (const q of w.quests) {
    const cleared = q.clearedOn != null;
    const name = WEEKLY_NAMES[q.quest];
    let sub = "", prog: WeeklyRow["progress"] = null, missed = false;
    switch (q.quest) {
      case "attendance":
        sub = `Your weekly target: ${plural(w.target, "workout")}`;
        prog = progress(w.workouts, w.target, "workout");
        break;
      case "seven_for_seven":
        sub = "The daily quest all 7 days";
        prog = progress(w.dailies, 7, "day");
        missed = q.available && sevenMissed;
        break;
      case "know_your_body":
        sub = `${plural(rules.weeklyWeighIns, "weigh-in")} this week`;
        prog = progress(w.weighIns, rules.weeklyWeighIns, "weigh-in");
        break;
      case "wildcard":
        sub = WILDCARD_TEXT[w.wildcard](w.target);
        if (w.wildcard === "extra") prog = progress(w.workouts, w.target + 1, "workout");
        else if (w.wildcard === "record") prog = progress(cleared ? 1 : 0, 1, "record");
        break;
      case "clean_sweep": {
        sub = "All four above";
        const parts = rows.slice(0, 4);
        prog = progress(parts.filter(r => r.cleared).length, 4, "cleared", "cleared");
        missed = q.available && parts.some(r => r.missed);
        break;
      }
    }
    missed = missed && !cleared;
    rows.push({
      quest: q.quest, name, sub, progress: prog, xp: q.xp, cleared, missed, available: q.available,
      chip: cleared ? "Cleared" : missed ? "Missed" : !q.available ? "Not this week" : `${signedXp(q.xp)} XP`,
    });
  }
  return rows;
}

/** The line under Full attendance: what falling short costs (SPEC §6.2). Null once the target is met. */
export function shortfallNote(w: WeekStatus, rules: Rules = RULES): string | null {
  if (w.shortfallExempt) return "No shortfall penalty this week.";
  const short = w.target - w.workouts;
  if (short <= 0) return null;
  return `${short} short: ${signedXp(short * rules.penalty.weekShortXp)} XP at the end of Sunday.`;
}

// ── Trials (SPEC §8) ────────────────────────────────────────────────────────

export type TrialRow = {
  rank: Rank;
  /** "Iron" */
  name: string;
  status: TrialStatus["status"];
  text: string;
  clearedOn: string | null;
  chip: string;
  /** For a trial whose level is reached but that waits for the one before it. */
  waitsFor: string | null;
};

export function trialRows(trials: TrialStatus[], level: number): TrialRow[] {
  return trials.map((t, i) => {
    const levelReached = level >= t.level;
    const prev = i > 0 ? trials[i - 1] : null;
    return {
      rank: t.rank, name: rankName(t.rank), status: t.status, text: t.text, clearedOn: t.clearedOn,
      chip: t.status === "cleared" ? "Cleared" : t.status === "open" ? "Open" : levelReached ? "Locked" : `Level ${t.level}`,
      waitsFor: t.status === "locked" && levelReached && prev && prev.status !== "cleared" ? `${rankName(prev.rank)} trial` : null,
    };
  });
}

// ── Decay (SPEC §6.4) ───────────────────────────────────────────────────────

/** Home's warning while decay threatens or has struck; null when all is well. */
export function decayNote(d: DecayStatus, rules: Rules = RULES): { title: string; text: string } | null {
  const c = rules.decay;
  if (d.tiers > 0) {
    return {
      title: "Rank lost",
      text: `Decay took ${plural(d.tiers, "tier")}. Comeback: ${c.comebackDailies} dailies and ${c.comebackWorkouts} workouts within ${c.comebackDays} days.`,
    };
  }
  if (!d.warning) return null;
  const left = c.tierDays - (d.inactiveDays % c.tierDays);
  return { title: "Warning", text: `${d.inactiveDays} days without a quest. ${plural(left, "more day")} and your rank drops. Clear the daily or train.` };
}

// ── The log ─────────────────────────────────────────────────────────────────

/** A log entry's XP: signed, or nothing for entries that move no XP. */
export const ledgerXp = (xp: number) => (xp === 0 ? "" : signedXp(xp));
