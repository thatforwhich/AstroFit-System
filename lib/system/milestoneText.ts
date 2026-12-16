// What the Milestones window on Quests says (SPEC §12): a name and a line of progress for each badge
// line, and each badge's label, state and words. Pure and client-safe: no DB, no React, no clock.
// Thresholds in kg show in the user's unit. Tested in __tests__/milestoneText.test.ts.

import { addDays } from "../tz";
import { kgTo, trim, type WeightUnit } from "../units";
import { fmtCount } from "./display";
import type { MilestoneLine, MilestoneProgress } from "./milestones";

/** A badge earned this many days ago or fewer (today is 0) is marked New, as new records are on Progress. */
export const NEW_DAYS = 6;

export const MILESTONE_NAMES: Record<MilestoneLine, string> = {
  attendance: "Attendance", dailies: "Dailies", sweeps: "Clean sweeps", workingSets: "Volume",
  streaks: "Streaks", records: "Records", bulk: "Bulk",
};

export type BadgeState = "earned" | "next" | "locked";

export type BadgeView = {
  threshold: number;
  /** The number on the medallion: "10", "1k", "+4.4". */
  label: string;
  /** Under the number for days and weight: "days", "kg", "lb". */
  sub: string | null;
  state: BadgeState;
  earnedOn: string | null;
  /** Earned in the last 7 days, today included. */
  isNew: boolean;
  /** How far the line is toward this badge, 0–100: 100 once earned, the ring on the next one, 0 after it. */
  pct: number;
  /** The badge in words: what it takes and where it stands. */
  text: string;
};

export type MilestoneRow = {
  line: MilestoneLine;
  name: string;
  /** Where the line stands and what the next badge needs: "12 counted workouts · 13 to the next". */
  text: string;
  earned: number;
  badges: BadgeView[];
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** A weight in the user's unit to at most one decimal, without trailing zeros: 2 kg → "2" kg, "4.4" lb. */
const weight = (kg: number, unit: WeightUnit) => trim(kgTo(kg, unit), 1);
/** "+0.5 kg", "−3 lb", "0 kg". */
function signedWeight(kg: number, unit: WeightUnit): string {
  const v = Number(weight(kg, unit));
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${trim(Math.abs(v), 1)} ${unit}`;
}

/** What one badge takes, in words: "25 counted workouts", "a 30-day streak", "+4.4 lb on the 7-day average". */
function needs(line: MilestoneLine, n: number, unit: WeightUnit): string {
  switch (line) {
    case "attendance": return `${fmtCount(n)} counted ${plural(n, "workout", "workouts")}`;
    case "dailies": return `${fmtCount(n)} ${plural(n, "daily", "dailies")} cleared`;
    case "sweeps": return `${fmtCount(n)} clean ${plural(n, "sweep", "sweeps")}`;
    case "workingSets": return `${fmtCount(n)} working ${plural(n, "set", "sets")}`;
    case "streaks": return `a ${fmtCount(n)}-day streak`;
    case "records": return `${fmtCount(n)} new ${plural(n, "record", "records")}`;
    case "bulk": return `+${weight(n, unit)} ${unit} on the 7-day average`;
  }
}

/** Where a line stands now, in words. */
function standing(line: MilestoneLine, value: number, unit: WeightUnit): string {
  if (line === "streaks") return `Streak: ${fmtCount(value)} ${plural(value, "day", "days")}`;
  if (line === "bulk") return `${signedWeight(value, unit)} on the 7-day average`;
  const text = needs(line, value, unit);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What is left to the next badge: "13", "4 days", "1.5 kg". */
function left(line: MilestoneLine, n: number, unit: WeightUnit): string {
  if (line === "streaks") return `${fmtCount(n)} ${plural(n, "day", "days")}`;
  if (line === "bulk") return `${weight(n, unit)} ${unit}`;
  return fmtCount(n);
}

/** The number on a medallion: thousands as "1k", "5k"; weight with its sign. */
function label(line: MilestoneLine, n: number, unit: WeightUnit): { label: string; sub: string | null } {
  if (line === "bulk") return { label: `+${weight(n, unit)}`, sub: unit };
  if (line === "streaks") return { label: String(n), sub: "days" };
  return { label: n >= 1000 && n % 1000 === 0 ? `${n / 1000}k` : fmtCount(n), sub: null };
}

const clampPct = (v: number) => Math.max(0, Math.min(100, v));

/** Every badge line, ready for the screen. */
export function milestoneRows(lines: MilestoneProgress[], today: string, unit: WeightUnit): MilestoneRow[] {
  const recent = addDays(today, -NEW_DAYS);
  return lines.map(m => {
    const next = m.badges.find(b => b.earnedOn == null) ?? null;
    const badges: BadgeView[] = m.badges.map(b => {
      const state: BadgeState = b.earnedOn ? "earned" : b === next ? "next" : "locked";
      const what = needs(m.line, b.threshold, unit);
      const toGo = b.threshold - m.value;
      const text = state === "earned" ? `${what}: earned`
        : state === "next" ? `${what}: ${left(m.line, toGo, unit)} to go`
        : what;
      return {
        threshold: b.threshold, ...label(m.line, b.threshold, unit), state, earnedOn: b.earnedOn,
        isNew: b.earnedOn != null && b.earnedOn >= recent && b.earnedOn <= today,
        pct: state === "earned" ? 100 : state === "next" ? clampPct((m.value / b.threshold) * 100) : 0,
        text: text.charAt(0).toUpperCase() + text.slice(1),
      };
    });
    const tail = next ? `${left(m.line, next.threshold - m.value, unit)} to the next` : "All earned";
    return {
      line: m.line, name: MILESTONE_NAMES[m.line], text: `${standing(m.line, m.value, unit)} · ${tail}`,
      earned: badges.filter(b => b.state === "earned").length, badges,
    };
  });
}

/** The window's meta: "4 of 25 earned". */
export function milestonesMeta(rows: MilestoneRow[]): string {
  const total = rows.reduce((n, r) => n + r.badges.length, 0);
  return `${rows.reduce((n, r) => n + r.earned, 0)} of ${total} earned`;
}
