// What the workout screen's live strip and the finish tally say (R4, SPEC §4 and §14), built from a
// Projection (lib/system/projection.ts). Pure and client-safe: it only imports types from the
// projection, so the engine never ships to the browser. Tested in __tests__/workoutView.test.ts.

import { fmtCount, joinAnd, signedXp } from "./display";
import type { LedgerKind } from "./engine";
import type { LedgerGain, Projection } from "./projection";
import { RULES, levelForXp, rankName, xpForLevel, type Rules } from "./rules";

/** Momentum as the ledger writes it: two decimals at most, no trailing zeros (×1, ×1.13, ×1.5). */
export const times = (m: number) => `×${Number(m.toFixed(2))}`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quest = (p: Projection, kind: Projection["quests"][number]["kind"]) => p.quests.find(q => q.kind === kind)!;

// ── The live strip ──────────────────────────────────────────────────────────

/** ok: earned if finished now (gold). live: in progress on a loadout. plain: not yet. */
export type Chip = { key: string; text: string; tone: "ok" | "live" | "plain" };

/** Short names for the other things finishing can add. */
const OTHER_NAMES: Partial<Record<LedgerKind, string>> = {
  cardio: "Cardio", weekly_cleared: "Weekly quest", streak_bonus: "Streak bonus", daily_cleared: "Daily quest", weigh_in: "Weigh-in",
  checkin: "Check-in",
};

function otherName(g: LedgerGain): string {
  if (g.kind === "level_up") return `Level ${g.level}`;
  if (g.kind === "trial_cleared") return "Trial cleared";
  if (g.kind === "rank_up" && g.rank) return `Rank up: ${rankName(g.rank)}`;
  if (g.kind.startsWith("workout_")) return "Workout";
  return OTHER_NAMES[g.kind] ?? "Bonus";
}

/** What finishing also brings, besides the workout quests: XP from other sources, and milestones. */
const shownOther = (p: Projection) =>
  p.other.filter(g => g.xp !== 0 || g.kind === "level_up" || g.kind === "trial_cleared" || g.kind === "rank_up");

/**
 * The chips under the projected total (SPEC §14 quest progress): Show up until the workout counts,
 * the loadout's sets when started from one, Beat last time and records, then anything else
 * finishing adds (cardio, a weekly quest, a level).
 */
export function liveChips(p: Projection): Chip[] {
  const show = quest(p, "workout_show_up");
  const chips: Chip[] = [
    show.cleared
      ? { key: "show", text: "Show up", tone: "ok" }
      : { key: "show", text: `Show up · ${Math.min(p.loadedSets, p.minLoadedSets)} / ${p.minLoadedSets} sets`, tone: "plain" },
  ];
  const loadout = quest(p, "workout_loadout");
  if (p.loadout) {
    chips.push({ key: "loadout", text: `Loadout · ${loadout.now} / ${p.loadout.sets}`, tone: loadout.cleared ? "ok" : "live" });
  }
  const beat = quest(p, "workout_beat_last_time");
  chips.push({ key: "beat", text: `Beat last time · ${beat.now}`, tone: beat.cleared ? "ok" : "plain" });
  const rec = quest(p, "workout_record");
  chips.push({ key: "record", text: `${rec.now === 1 ? "Record" : "Records"} · ${rec.now}`, tone: rec.cleared ? "ok" : "plain" });
  for (const g of shownOther(p)) {
    chips.push({ key: g.key, text: g.xp !== 0 ? `${otherName(g)} ${signedXp(g.xp)}` : otherName(g), tone: g.xp >= 0 ? "ok" : "plain" });
  }
  return chips;
}

/** Why this workout earns nothing, or null. "off" hides the strip, so it has no line. */
export function blockedNote(p: Pick<Projection, "blocked">): string | null {
  if (p.blocked === "paused") return "Paused today. This workout earns no XP.";
  if (p.blocked === "not_started") return "Before the System's start date. This workout earns no XP.";
  return null;
}

/** The XP shown on a ticked set: whole numbers, "+8". */
export const setXpText = (xp: number) => `+${fmtCount(xp)}`;

// ── The finish tally ────────────────────────────────────────────────────────

export type TallyLine = { key: string; name: string; xp: number; detail: string; miss: boolean };

/**
 * The tally's lines in order (SPEC §14): Show up, Effort, Loadout complete (when the workout came
 * from a loadout), Beat last time and New record, each with what earned it; then everything else
 * the finish added. A quest the day already banked says so; one that earned nothing is a miss.
 */
export function tallyLines(p: Projection, rules: Rules = RULES): TallyLine[] {
  const w = rules.workout;
  const m = times(p.momentum);
  const lines: TallyLine[] = [];
  const add = (key: string, name: string, xp: number, banked: number, earned: string, missed: string) =>
    lines.push({ key, name, xp, detail: xp !== 0 ? earned : banked > 0 ? "Earned earlier today" : missed, miss: xp === 0 });
  const notCounted = `Under ${p.minLoadedSets} working sets: not counted`;

  const show = quest(p, "workout_show_up");
  add("show", "Show up", show.xp, show.banked, `${plural(p.loadedSets, "working set")} · ${w.showUp} ${m}`, notCounted);

  const effort = quest(p, "workout_effort");
  add("effort", "Effort", effort.xp, effort.banked,
    `${p.inol.toFixed(2)} INOL · ${fmtCount(Math.min(w.effort.max, p.effortRaw))} ${m}`, p.counts ? "No loaded sets" : notCounted);

  const loadout = quest(p, "workout_loadout");
  if (p.loadout || loadout.xp !== 0 || loadout.banked > 0) {
    const sets = p.loadout ? `${loadout.now} of ${p.loadout.sets} sets` : "";
    add("loadout", "Loadout complete", loadout.xp, loadout.banked, [sets, `${w.loadout} ${m}`].filter(Boolean).join(" · "), sets || "Not this time");
  }

  const beat = quest(p, "workout_beat_last_time");
  add("beat", "Beat last time", beat.xp, beat.banked, joinAnd(p.beat), p.beat.length ? notCounted : "Not this time");
  const rec = quest(p, "workout_record");
  add("record", "New record", rec.xp, rec.banked, joinAnd(p.records), p.records.length ? notCounted : "Not this time");

  for (const g of p.other) if (g.xp !== 0) lines.push({ key: g.key, name: otherName(g), xp: g.xp, detail: g.reason, miss: false });
  return lines;
}

/** The level bar at one point of the tally. */
export type LevelStep = { totalXp: number; level: number; into: number; span: number; pct: number };

export function levelAt(totalXp: number): LevelStep {
  const level = levelForXp(totalXp);
  const start = xpForLevel(level);
  const span = xpForLevel(level + 1) - start;
  const into = totalXp - start;
  return { totalXp, level, into, span, pct: span > 0 ? Math.max(0, Math.min(100, (into / span) * 100)) : 0 };
}

/**
 * The level bar before the tally and after each line is counted in: step 0 is `startXp`, step i
 * adds the first i lines' XP. The engine's XP floor can make a penalty smaller than its line, so the
 * last step is pinned to `endXp`, the engine's own total.
 */
export function levelSteps(startXp: number, xps: number[], endXp: number): LevelStep[] {
  const steps = [levelAt(startXp)];
  let total = startXp;
  xps.forEach((xp, i) => {
    total = i === xps.length - 1 ? endXp : total + xp;
    steps.push(levelAt(total));
  });
  return steps;
}
