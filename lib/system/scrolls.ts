// The System's announcements as scrolls (SPEC §13): which wax seal each kind wears, and what the
// scroll says. Pure and client-safe: ledger entries in, scroll specs out. `Popups.tsx` draws them.
// Wording is original, short and blunt, and names ranks, never letters. Tested in
// __tests__/scrolls.test.ts.

import { addDays } from "../tz";
import { dayText, fmtCount, signedXp, targetsText } from "./display";
import type { LedgerEntry, LedgerKind } from "./engine";
import { RULES, dailyTargetsFor, rankName, type Rank, type Rules } from "./rules";

/** Ember gold for rewards, blood red for penalties and warnings, arcane verdigris for rank changes. */
export type SealKind = "ember" | "blood" | "arcane";

const ARCANE: readonly LedgerKind[] = ["rank_up", "rank_down", "rank_decay", "trial_cleared", "comeback"];
const BLOOD: readonly LedgerKind[] = ["decay_warning", "daily_missed", "penalty_failed", "week_short"];

export function sealFor(kind: LedgerKind): SealKind {
  return ARCANE.includes(kind) ? "arcane" : BLOOD.includes(kind) ? "blood" : "ember";
}

export type ScrollEmblem = { kind: "level"; level: number } | { kind: "rank"; rank: Rank; name: string };

export type ScrollSpec = {
  /** Stable while the scroll is up (React key, play its sound once). */
  id: string;
  /** Ledger keys this scroll answers for: acknowledging marks them seen. Empty for local scrolls. */
  keys: string[];
  /** The day it happened (local), or null for a scroll about right now. */
  day: string | null;
  seal: SealKind;
  /** Gothic headline: "Level up", "Rank up", "Penalty", … */
  headline: string;
  /** The blunt line under it. */
  message: string;
  meta: string | null;
  /** Level-up, rank-up and trial scrolls break out in rays. */
  rays: "ember" | "arcane" | null;
  /** The medallion or shield shown above the scroll. */
  emblem: ScrollEmblem | null;
  /** Penalties, warnings and losses: the backdrop runs red. */
  threat: boolean;
  sound: "quest" | "levelUp" | null;
};

export type ScrollContext = {
  /** Today in the System's zone. */
  today: string;
  /** Current level and XP to the next, for the level-up scroll. */
  level: number;
  xpToNext: number;
};

const shield = (rank: Rank): ScrollEmblem => ({ kind: "rank", rank, name: rankName(rank) });

/**
 * Scrolls for unseen ledger entries (oldest first, as GET /api/system gives them). Events that
 * belong together become one scroll: several level-ups show the highest; a trial cleared or a
 * Comeback shows with the rank-up it brings; a decay tier with the rank it costs.
 */
export function scrollsFor(entries: LedgerEntry[], ctx: ScrollContext, rules: Rules = RULES): ScrollSpec[] {
  const joined = new Map<number, LedgerEntry[]>();
  const taken = new Set<number>();
  const join = (host: number, j: number) => {
    taken.add(j);
    joined.set(host, [...(joined.get(host) ?? []), entries[j]]);
  };

  let lastLevel = -1;
  entries.forEach((e, i) => { if (e.kind === "level_up") lastLevel = i; });
  entries.forEach((e, i) => {
    if (e.kind === "level_up" && i !== lastLevel) join(lastLevel, i);
    if (e.kind === "rank_up" || e.kind === "rank_down") {
      entries.forEach((o, j) => {
        if (j === i || taken.has(j) || o.day !== e.day) return;
        const fits = e.kind === "rank_up"
          ? (o.kind === "trial_cleared" && o.rank === e.rank) || o.kind === "comeback"
          : o.kind === "rank_decay" && o.rank === e.rank;
        if (fits) join(i, j);
      });
    }
  });

  const out: ScrollSpec[] = [];
  entries.forEach((e, i) => {
    if (taken.has(i)) return;
    const with_ = joined.get(i) ?? [];
    out.push(scrollFor(e, with_, ctx, rules));
  });
  return out;
}

function scrollFor(e: LedgerEntry, with_: LedgerEntry[], ctx: ScrollContext, rules: Rules): ScrollSpec {
  const keys = [e.key, ...with_.map(w => w.key)];
  const base: Omit<ScrollSpec, "headline" | "message"> = {
    id: keys.join("|"), keys, day: e.day, seal: sealFor(e.kind), meta: null, rays: null, emblem: null, threat: false, sound: null,
  };
  const d = rules.decay;

  switch (e.kind) {
    case "level_up": {
      const top = Math.max(e.level ?? 0, ...with_.map(w => w.level ?? 0));
      const parts = [
        with_.length > 0 ? `${with_.length + 1} levels at once.` : "",
        top === ctx.level ? `Next level in ${fmtCount(ctx.xpToNext)} XP.` : "",
      ].filter(Boolean);
      return {
        ...base, headline: "Level up", message: `Level ${top} reached.`, meta: parts.join(" ") || null,
        rays: "ember", emblem: { kind: "level", level: top }, sound: "levelUp",
      };
    }
    case "rank_up": {
      const rank = e.rank ?? "E";
      const name = rankName(rank);
      const lead = with_.some(w => w.kind === "trial_cleared") ? `${name} trial cleared. ` : with_.some(w => w.kind === "comeback") ? "Comeback complete. " : "";
      const when = e.day >= ctx.today ? "from tomorrow" : "now";
      return {
        ...base, headline: "Rank up", message: `${lead}Rank: ${name}.`, meta: `Daily quest ${when}: ${targetsText(dailyTargetsFor(ctx.level, rank, rules))}.`,
        rays: "arcane", emblem: shield(rank), sound: "levelUp",
      };
    }
    case "trial_cleared": {
      const rank = e.rank ?? "D";
      return { ...base, headline: "Trial cleared", message: `${rankName(rank)} trial cleared.`, rays: "arcane", emblem: shield(rank), sound: "levelUp" };
    }
    case "comeback":
      return { ...base, headline: "Comeback", message: "Decay lifted.", meta: "Your rank is restored." };
    case "rank_down":
    case "rank_decay":
      return {
        ...base, headline: "Rank lost", message: `Decay. Rank: ${rankName(e.rank ?? "E")}.`, threat: true,
        meta: `Comeback: ${d.comebackDailies} dailies and ${d.comebackWorkouts} workouts within ${d.comebackDays} days restores it.`,
      };
    case "decay_warning":
      return {
        ...base, headline: "Warning", message: `${d.warnDays} days without a quest.`, threat: true,
        meta: `At ${d.tierDays}, your rank drops. Clear a daily or train.`,
      };
    case "daily_missed":
      return {
        ...base, headline: "Penalty quest", message: "Daily quest not cleared.", threat: true,
        meta: `Next day: the daily plus half. Miss it: ${signedXp(rules.penalty.dailyFailXp)} XP.`,
      };
    case "penalty_failed":
      return {
        ...base, headline: "Penalty", message: e.xp < 0 ? `Penalty quest failed. ${signedXp(e.xp)} XP.` : "Penalty quest failed.",
        meta: "Streak broken.", threat: true,
      };
    case "week_short":
      return {
        ...base, headline: "Penalty", message: e.xp < 0 ? `Weekly target missed. ${signedXp(e.xp)} XP.` : "Weekly target missed.",
        meta: `Week of ${dayText(addDays(e.day, -6))}. ${signedXp(rules.penalty.weekShortXp)} XP for each workout short.`, threat: true,
      };
    default:
      return { ...base, headline: "Notice", message: e.reason };
  }
}

/** The scroll after a quick log clears today's quest (SPEC §13: "Daily quest cleared. +100 XP."). */
export function questClearedScroll(v: { today: string; penalty: boolean; streak: number }, rules: Rules = RULES): ScrollSpec {
  const streak = v.streak > 0 ? `Streak: ${v.streak} ${v.streak === 1 ? "day" : "days"}.` : "";
  const xp = `${signedXp(rules.dailyClearXp)} XP.`;
  return {
    id: `quest:${v.today}`, keys: [], day: null, seal: "ember", headline: "Quest cleared",
    message: v.penalty ? "Penalty quest cleared." : `Daily quest cleared. ${xp}`,
    meta: (v.penalty ? `The daily counts too. ${xp} ${streak}` : streak).trim() || null,
    rays: null, emblem: null, threat: false, sound: "quest",
  };
}
