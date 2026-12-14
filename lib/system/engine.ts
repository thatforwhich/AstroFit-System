// The System engine: a pure function of history.
//   engine(snapshot, config, today, rules) → ledger + state
// No DB, no clock, no randomness. Same input, same output. See SPEC.md §2.
// M1 covers the daily quest (§3) and XP and levels (§7).

import { addDays, localDay, safeTz } from "../tz";
import { DAILY_PARTS, RULES, levelForXp, xpForLevel, type DailyPart, type DailyTargets, type Rank, type Rules } from "./rules";
import type { Snapshot, SnapshotExercise } from "./snapshot";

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

export type LedgerKind = "daily_cleared" | "daily_missed" | "weigh_in" | "level_up";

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
};

export type EngineResult = {
  rulesVersion: number;
  ledger: LedgerEntry[];
  state: SystemState;
  today: DailyDay;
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

function stateFor(totalXp: number, rank: Rank): SystemState {
  const level = levelForXp(totalXp);
  const levelStartXp = xpForLevel(level);
  const nextLevelXp = xpForLevel(level + 1);
  return { totalXp, level, xpIntoLevel: totalXp - levelStartXp, xpToNext: nextLevelXp - totalXp, levelStartXp, nextLevelXp, rank };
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

  if (config.enabled) {
    for (let day = config.startDate; day <= today; day = addDays(day, 1)) {
      const rank = rankOn(day);
      const targets = rules.dailyTargets[rank];
      const totals = totalsByDay.get(day) ?? ZERO;

      if (meets(totals, targets)) {
        gain({ key: `daily:${day}`, day, kind: "daily_cleared", xp: rules.dailyClearXp, reason: `Daily quest cleared (rank ${rank})` });
        if (day === today) todayDaily.status = "cleared";
      } else if (day < today) {
        // The penalty for a missed daily arrives in M3; M1 only records the miss.
        ledger.push({ key: `daily:${day}`, day, kind: "daily_missed", xp: 0, reason: `Daily quest not cleared (rank ${rank})` });
      }

      if (weighInDays.has(day)) {
        gain({ key: `weigh_in:${day}`, day, kind: "weigh_in", xp: rules.weighInXp, reason: "Weigh-in logged" });
      }
    }
  }

  return { rulesVersion: rules.version, ledger, state: stateFor(totalXp, todayRank), today: todayDaily };
}
