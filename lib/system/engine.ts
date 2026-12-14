// The System engine: a pure function of history.
//   engine(snapshot, config, today, rules) → ledger + state
// No DB, no clock, no randomness. Same input, same output. See SPEC.md §2.
// M1: daily quest (§3), XP and levels (§7). M2: plan quests (§4), weekly quests and streaks (§5).

import { addDays, localDay, mondayOf, safeTz } from "../tz";
import { liftHistory } from "./lifts";
import { matchPlan, planEvents, plannedDays, type PlanEvent, type PlanOutcome } from "./plan";
import { DAILY_PARTS, RULES, levelForXp, streakBonusXp, xpForLevel, type DailyPart, type DailyTargets, type Rank, type Rules } from "./rules";
import type { Snapshot, SnapshotExercise } from "./snapshot";
import { evaluateWeeks, type WeekStatus, type WeeklyEvent } from "./weekly";

export type DailyMapping = Record<DailyPart, number[]>;

export type SystemConfig = {
  enabled: boolean;
  /** First local day (YYYY-MM-DD) that can give XP. Earlier days never do. */
  startDate: string;
  /** IANA time zone for day boundaries. Unknown zones fall back to UTC. */
  tz: string;
  /** Per-part override of which exercise ids count toward the daily quest. */
  dailyMap?: Partial<DailyMapping>;
};

export type LedgerKind =
  | "daily_cleared" | "daily_missed" | "weigh_in" | "level_up"
  | PlanEvent["kind"] | WeeklyEvent["kind"] | "streak_bonus";

export type LedgerEntry = {
  /** Stable id for this event, e.g. "daily:2026-12-14" or "level:5". */
  key: string;
  day: string;
  kind: LedgerKind;
  xp: number;
  reason: string;
  /** Set on level_up entries. */
  level?: number;
};

export type DailyTotals = Record<DailyPart, number>;

export type DailyStatus = "cleared" | "missed" | "open" | "not_started" | "disabled";

export type DailyDay = {
  day: string;
  rank: Rank;
  targets: DailyTargets;
  totals: DailyTotals;
  status: DailyStatus;
};

export type SystemState = {
  totalXp: number;
  level: number;
  /** XP gained since the current level began. */
  xpIntoLevel: number;
  /** XP still needed to reach the next level. */
  xpToNext: number;
  /** T(level) and T(level + 1), for drawing the XP bar. */
  levelStartXp: number;
  nextLevelXp: number;
  rank: Rank;
  /** Consecutive cleared dailies, ending today if today is cleared, else yesterday. */
  streak: number;
};

export type PlanStatus = "cleared" | "open" | "missed";

/** A planned session as the System page shows it. */
export type PlanDay = PlanOutcome & { status: PlanStatus };

export type EngineResult = {
  rulesVersion: number;
  ledger: LedgerEntry[];
  state: SystemState;
  today: DailyDay;
  /** Today's planned session, or null on a rest day. */
  plan: PlanDay | null;
  /** Yesterday's planned session if it is still open: it can be made up today. */
  makeUp: PlanDay | null;
  /** The weekly quests of today's week, or null before the start date or when disabled. */
  week: WeekStatus | null;
};

const ZERO: DailyTotals = { pushup: 0, situp: 0, squat: 0, plank: 0 };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD string that is also a real calendar day (rejects e.g. 2026-02-30). */
function isDay(s: string) {
  return DAY_RE.test(s) && addDays(s, 0) === s;
}

/**
 * Which exercise ids count for each part of the daily quest. Defaults come from the rules
 * (built-ins by name + equipment, plus custom exercises by name); a config override for a
 * part replaces that part's default list entirely.
 */
export function resolveDailyMapping(
  exercises: SnapshotExercise[],
  overrides: Partial<DailyMapping> = {},
  rules: Rules = RULES,
): DailyMapping {
  const out = {} as DailyMapping;
  for (const part of DAILY_PARTS) {
    const o = overrides[part];
    if (o) { out[part] = [...o]; continue; }
    const def = rules.dailyDefaults[part];
    const custom = new Set(def.customNames.map(n => n.toLowerCase()));
    out[part] = exercises
      .filter(e => e.isBuiltin
        ? def.builtin.some(b => b.name === e.name && b.equipment === e.equipment)
        : custom.has(e.name.trim().toLowerCase()))
      .map(e => e.id);
  }
  return out;
}

/** Daily-quest totals per local day, from done, non-warm-up sets of the mapped exercises. */
export function dailyTotalsByDay(snapshot: Snapshot, mapping: DailyMapping, tz: string): Map<string, DailyTotals> {
  const partOf = new Map<number, DailyPart>();
  for (const part of DAILY_PARTS) for (const id of mapping[part]) if (!partOf.has(id)) partOf.set(id, part);

  const byDay = new Map<string, DailyTotals>();
  for (const session of snapshot.sessions) {
    for (const set of session.sets) {
      if (set.kind === "warmup" || set.exerciseId == null) continue;
      const part = partOf.get(set.exerciseId);
      if (!part) continue;
      const amount = part === "plank" ? set.durationS ?? 0 : set.reps ?? 0;
      if (amount <= 0) continue;
      const day = localDay(set.doneAt ?? session.startedAt, tz);
      const t = byDay.get(day) ?? { ...ZERO };
      t[part] += amount;
      byDay.set(day, t);
    }
  }
  return byDay;
}

function meets(totals: DailyTotals, targets: DailyTargets) {
  return DAILY_PARTS.every(p => totals[p] >= targets[p]);
}

function stateFor(totalXp: number, rank: Rank, streak: number): SystemState {
  const level = levelForXp(totalXp);
  const levelStartXp = xpForLevel(level);
  const nextLevelXp = xpForLevel(level + 1);
  return { totalXp, level, xpIntoLevel: totalXp - levelStartXp, xpToNext: nextLevelXp - totalXp, levelStartXp, nextLevelXp, rank, streak };
}

/**
 * Rank on a given day. SPEC §8: rank is capped by the highest trial cleared, and trials
 * arrive in M3, so every player is E until then.
 */
function rankOn(_day: string): Rank {
  return "E";
}

export function runEngine(snapshot: Snapshot, config: SystemConfig, today: string, rules: Rules = RULES): EngineResult {
  if (!isDay(today)) throw new Error(`today must be YYYY-MM-DD, got ${today}`);
  if (!isDay(config.startDate)) throw new Error(`startDate must be YYYY-MM-DD, got ${config.startDate}`);
  const tz = safeTz(config.tz);

  const mapping = resolveDailyMapping(snapshot.exercises, config.dailyMap, rules);
  const totalsByDay = dailyTotalsByDay(snapshot, mapping, tz);
  const weighInDays = new Set(snapshot.bodyEntries.map(b => b.date));

  const ledger: LedgerEntry[] = [];
  let totalXp = 0;
  let level = 1;

  const gain = (entry: LedgerEntry) => {
    ledger.push(entry);
    totalXp += entry.xp;
    const reached = levelForXp(totalXp);
    while (level < reached) {
      level++;
      ledger.push({ key: `level:${level}`, day: entry.day, kind: "level_up", xp: 0, level, reason: `Reached level ${level}` });
    }
  };

  const todayRank = rankOn(today);
  const todayDaily: DailyDay = {
    day: today,
    rank: todayRank,
    targets: { ...rules.dailyTargets[todayRank] },
    totals: { ...(totalsByDay.get(today) ?? ZERO) },
    status: !config.enabled ? "disabled" : today < config.startDate ? "not_started" : "open",
  };

  let streak = 0;
  let streakStart = "";
  let plan: PlanDay | null = null;
  let makeUp: PlanDay | null = null;
  let week: WeekStatus | null = null;

  if (config.enabled && config.startDate <= today) {
    const dailyCleared = new Set<string>();
    for (let day = config.startDate; day <= today; day = addDays(day, 1)) {
      if (meets(totalsByDay.get(day) ?? ZERO, rules.dailyTargets[rankOn(day)])) dailyCleared.add(day);
    }

    const history = liftHistory(snapshot);
    const outcomes = matchPlan(snapshot, plannedDays(snapshot, config.startDate, today, tz), tz, rules);
    const weekly = evaluateWeeks({
      snapshot, tz, startDate: config.startDate, today, dailyCleared, plan: outcomes,
      dailyExercises: new Set(DAILY_PARTS.flatMap(p => mapping[p])), history, rules,
    });

    const later = new Map<string, LedgerEntry[]>();
    const push = (e: LedgerEntry) => later.set(e.day, [...(later.get(e.day) ?? []), e]);
    for (const e of planEvents(snapshot, outcomes, history, today, rules)) push(e);
    for (const { quest: _q, ...e } of weekly.events) push(e);

    for (let day = config.startDate; day <= today; day = addDays(day, 1)) {
      const rank = rankOn(day);

      if (dailyCleared.has(day)) {
        gain({ key: `daily:${day}`, day, kind: "daily_cleared", xp: rules.dailyClearXp, reason: `Daily quest cleared (rank ${rank})` });
        if (day === today) todayDaily.status = "cleared";
        if (streak === 0) streakStart = day;
        streak++;
        const bonus = streakBonusXp(streak, rules.streakBonus);
        if (bonus > 0) gain({ key: `streak:${streakStart}:${streak}`, day, kind: "streak_bonus", xp: bonus, reason: `Daily streak: ${streak} days` });
      } else if (day < today) {
        // The penalty for a missed daily (and the streak save) arrive in M3; M2 only records the miss.
        ledger.push({ key: `daily:${day}`, day, kind: "daily_missed", xp: 0, reason: `Daily quest not cleared (rank ${rank})` });
        streak = 0;
      }

      if (weighInDays.has(day)) {
        gain({ key: `weigh_in:${day}`, day, kind: "weigh_in", xp: rules.weighInXp, reason: "Weigh-in logged" });
      }

      for (const e of later.get(day) ?? []) {
        if (e.xp > 0) gain(e);
        else ledger.push(e);
      }
    }

    const statusOf = (o: PlanOutcome, open: boolean): PlanDay => ({ ...o, status: o.doneOn ? "cleared" : open ? "open" : "missed" });
    const t = outcomes.find(o => o.day === today);
    if (t) plan = statusOf(t, true);
    const y = outcomes.find(o => o.day === addDays(today, -1));
    if (y && (!y.doneOn || y.madeUp)) makeUp = statusOf(y, true);
    week = weekly.weeks.find(w => w.week === mondayOf(today)) ?? null;
  }

  return { rulesVersion: rules.version, ledger, state: stateFor(totalXp, todayRank, streak), today: todayDaily, plan, makeUp, week };
}
