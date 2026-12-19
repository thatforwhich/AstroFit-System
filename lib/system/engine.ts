// The System engine: a pure function of history.
//   engine(snapshot, config, today, rules) → ledger + state
// No DB, no clock, no randomness. Same input, same output. See SPEC.md §2.
// M1: daily quest (§3), XP and levels (§7). M2: weekly quests and streaks (§5).
// M3: penalties, XP floor, decay, Comeback and pause (§6), ranks and trials (§8), stats (§9).
// R2 (spec v2): workout quests, effort and momentum on free-form workouts (§4), the weekly target
// and its shortfall penalty (§5, §6.2), cardio XP (§10b).
//
// The day loop is sequential because rank feeds back into the daily quest: each day's targets
// use the rank at the start of that day, which depends on XP and trials up to the day before.

import { addDays, localDay, mondayOf, safeTz } from "../tz";
import { weighInsOf, type BodyweightTarget } from "./bodyweight";
import { checkinDays, checkinEvents, mobilityToday, type CheckinDay, type ConfirmedCheckin } from "./checkins";
import { finishedInOrder, liftHistory } from "./lifts";
import { milestonesOf, type MilestoneProgress } from "./milestones";
import { DAILY_PARTS, RANKS, RULES, dailyTargetsFor, levelForXp, rankName, streakBonusXp, xpForLevel, type DailyPart, type DailyTargets, type Rank, type Rules } from "./rules";
import type { Snapshot, SnapshotExercise } from "./snapshot";
import { patternMap, statsCalculator, type Stats, type StatsProgress } from "./stats";
import { attendanceByWeek, rankForLevel, trialMet, trialText, type TrialContext, type TrialRank } from "./trials";
import { weeklyEvaluator, type WeekStatus, type WeeklyEvent } from "./weekly";
import { cardioByDay, momentumOn, recentWorkouts, workoutDays, workoutEvents, type WorkoutDay, type WorkoutQuestKind } from "./workouts";

export type DailyMapping = Record<DailyPart, number[]>;

/** SPEC §6.5: a pause, declared ahead of time. Days before `declaredOn` are never paused. */
export type Pause = { start: string; end: string; declaredOn: string };

export type SystemConfig = {
  enabled: boolean;
  /** First local day (YYYY-MM-DD) that can give XP. Earlier days never do. */
  startDate: string;
  /** IANA time zone for day boundaries. Unknown zones fall back to UTC. */
  tz: string;
  /** Per-part override of which exercise ids count toward the daily quest. */
  dailyMap?: Partial<DailyMapping>;
  /** SPEC §6.5: declared pauses. */
  pauses?: Pause[];
  /**
   * SPEC §3: exercise ids that count as the S-rank "weighted variant". A done working set with
   * weight > 0 of one of them that day meets it. Defaults to the four daily exercises.
   */
  weightedVariant?: number[];
  /** SPEC §5: counted workouts a week, 1–7. Defaults to rules.weeklyTarget.default. */
  weeklyTarget?: number;
  /** SPEC §11: the bodyweight target. No XP of its own; the Eat check-in (§10a) reads it. */
  bodyweightTarget?: BodyweightTarget;
  /**
   * SPEC §2, §10a: the check-ins the user confirmed (`system_checkins`). They come in with the
   * config so every run, and the cache stamp, sees them.
   */
  checkins?: ConfirmedCheckin[];
};

export type LedgerKind =
  | "daily_cleared" | "daily_missed" | "weigh_in" | "level_up"
  | WorkoutQuestKind | "cardio" | WeeklyEvent["kind"] | "week_short" | "streak_bonus"
  | "penalty_cleared" | "penalty_failed" | "penalty_void"
  | "decay_warning" | "rank_decay" | "comeback"
  | "trial_cleared" | "rank_up" | "rank_down" | "checkin";

export type LedgerEntry = {
  /** Stable id for this event, e.g. "daily:2026-12-14" or "level:5". */
  key: string;
  day: string;
  kind: LedgerKind;
  xp: number;
  reason: string;
  /** Set on level_up entries. */
  level?: number;
  /** Set on trial_cleared, rank_up, rank_down and rank_decay entries: the rank reached or trialled. */
  rank?: Rank;
};

export type DailyTotals = Record<DailyPart, number>;

export type DailyStatus = "cleared" | "missed" | "open" | "paused" | "not_started" | "disabled";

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

/** SPEC §4: today's workout as the System shows it. */
export type WorkoutToday = {
  day: string;
  /** Working sets with a load in today's finished sessions. */
  loadedSets: number;
  /** Working sets with a load a workout needs to count. */
  minLoadedSets: number;
  /** True once today's workout counts (never on a paused day). */
  counts: boolean;
  /** Momentum for a workout today (SPEC §4): 1 to 1.5. */
  momentum: number;
  /** Counted workouts in the momentum window before today. */
  recentWorkouts: number;
  /** XP today's workout quests gave so far. */
  xp: number;
};

/** SPEC §6.1: today's penalty quest, after a missed daily yesterday. */
export type PenaltyQuest = {
  day: string;
  missedDay: string;
  targets: DailyTargets;
  totals: DailyTotals;
  status: "open" | "cleared";
};

export type TrialStatus = {
  rank: TrialRank;
  level: number;
  text: string;
  /** locked: level not reached or the previous trial not cleared. */
  status: "locked" | "open" | "cleared";
  clearedOn: string | null;
};

export type DecayStatus = {
  /** Inactive days in a row, not counting today or paused days. */
  inactiveDays: number;
  /** Rank tiers currently lost to decay. */
  tiers: number;
  /** True from the warning day on, while inactive. */
  warning: boolean;
};

export type EngineResult = {
  rulesVersion: number;
  ledger: LedgerEntry[];
  state: SystemState;
  today: DailyDay;
  /** Today's workout, or null before the start date or when disabled. */
  workout: WorkoutToday | null;
  /** SPEC §5: the weekly target in effect. */
  weeklyTarget: number;
  /** The weekly quests of today's week, or null before the start date or when disabled. */
  week: WeekStatus | null;
  /** Today's penalty quest, if yesterday's daily was missed. */
  penalty: PenaltyQuest | null;
  trials: TrialStatus[];
  stats: Stats;
  decay: DecayStatus;
  /** Whether today is a paused day. */
  paused: boolean;
  /** SPEC §12: every badge line, counted from the start date. No XP yet. */
  milestones: MilestoneProgress[];
  /** SPEC §10a: today's check-in, offered or confirmed; null when none is due today. */
  checkin: CheckinDay | null;
  /** SPEC §10a advice: today is a rest day after a counted workout, so light mobility work. */
  mobility: boolean;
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

/** SPEC §6.1: the penalty quest's targets: the day's daily plus `extra` of each target, rounded up. */
export function penaltyTargets(t: DailyTargets, rules: Rules = RULES): DailyTargets {
  const out = { ...t };
  for (const p of DAILY_PARTS) out[p] = Math.ceil(t[p] * (1 + rules.penalty.dailyExtra));
  return out;
}

const quarterOf = (day: string) => `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;

/**
 * SPEC §6.5: the set of paused days. Pauses count in start order; days before a pause was
 * declared don't count, and once a calendar quarter has its maximum, later days in it aren't paused.
 */
export function pausedDays(pauses: Pause[] = [], rules: Rules = RULES): Set<string> {
  const out = new Set<string>();
  const used = new Map<string, number>();
  const valid = pauses.filter(p => isDay(p.start) && isDay(p.end) && isDay(p.declaredOn) && p.start <= p.end)
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  for (const p of valid) {
    for (let d = p.start > p.declaredOn ? p.start : p.declaredOn; d <= p.end; d = addDays(d, 1)) {
      if (out.has(d)) continue;
      const q = quarterOf(d);
      const n = used.get(q) ?? 0;
      if (n >= rules.pause.maxDaysPerQuarter) continue;
      used.set(q, n + 1);
      out.add(d);
    }
  }
  return out;
}

/** SPEC §5: the weekly target from config, a whole number from rules.weeklyTarget.min to max. */
export function weeklyTargetOf(config: Pick<SystemConfig, "weeklyTarget">, rules: Rules = RULES): number {
  const t = rules.weeklyTarget;
  const v = config.weeklyTarget;
  if (typeof v !== "number" || !Number.isFinite(v)) return t.default;
  return Math.min(t.max, Math.max(t.min, Math.round(v)));
}

const rankIdx = (r: Rank) => RANKS.indexOf(r);
const TRIAL_RANKS: TrialRank[] = ["D", "C", "B", "A", "S"];

/**
 * SPEC §4: the days whose workout counts for XP, momentum, attendance and activity: a counted
 * workout on or after the start date, not after today, on a day that isn't paused. None while the
 * System is off or before it starts.
 */
export function countedDays(days: Map<string, WorkoutDay>, config: SystemConfig, today: string, paused: Set<string>): Set<string> {
  const counted = new Set<string>();
  if (!config.enabled || config.startDate > today) return counted;
  for (const [day, d] of days) if (d.workout.counts && day >= config.startDate && day <= today && !paused.has(day)) counted.add(day);
  return counted;
}

export function runEngine(snapshot: Snapshot, config: SystemConfig, today: string, rules: Rules = RULES): EngineResult {
  if (!isDay(today)) throw new Error(`today must be YYYY-MM-DD, got ${today}`);
  if (!isDay(config.startDate)) throw new Error(`startDate must be YYYY-MM-DD, got ${config.startDate}`);
  const tz = safeTz(config.tz);

  const mapping = resolveDailyMapping(snapshot.exercises, config.dailyMap, rules);
  const dailyExercises = new Set(DAILY_PARTS.flatMap(p => mapping[p]));
  const totalsByDay = dailyTotalsByDay(snapshot, mapping, tz);
  const weighInDays = new Set(snapshot.bodyEntries.map(b => b.date));
  const paused = pausedDays(config.pauses, rules);
  const history = liftHistory(snapshot);

  // Days with a weighted working set of the S-rank variant exercises.
  const variant = new Set(config.weightedVariant ?? [...dailyExercises]);
  const weightedDays = new Set<string>();
  for (const s of snapshot.sessions) for (const st of s.sets) {
    if (st.kind !== "warmup" && st.exerciseId != null && variant.has(st.exerciseId) && (st.weightKg ?? 0) > 0) weightedDays.add(localDay(st.doneAt ?? s.startedAt, tz));
  }
  const meetsOn = (day: string, t: DailyTargets) => meets(totalsByDay.get(day) ?? ZERO, t) && (!t.weightedVariant || weightedDays.has(day));

  const running = config.enabled && config.startDate <= today;
  const target = weeklyTargetOf(config, rules);

  // SPEC §4: one workout per local day. Days before the start date are history only; workouts on
  // paused days count for nothing (no XP, momentum, attendance or activity).
  const days = workoutDays(snapshot, tz, rules);
  const counted = countedDays(days, config, today, paused);
  const recordDays = new Set<string>();
  for (const [day, d] of days) if (d.records.length > 0 && day >= config.startDate && day <= today && !paused.has(day)) recordDays.add(day);

  const progress: StatsProgress = { dailyCleared: new Set(), paused, rankOn: new Map(), targetsOn: new Map() };
  const statsAt = statsCalculator({ snapshot, tz, startDate: config.startDate, counted, target, totalsByDay, dailyExercises, history, rules });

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
  // SPEC §6.3: XP never drops below the start of the current level, so levels never go down.
  const lose = (entry: LedgerEntry) => {
    const floor = xpForLevel(level);
    const applied = Math.min(0, Math.max(entry.xp, floor - totalXp));
    if (applied !== entry.xp) entry = { ...entry, xp: applied, reason: `${entry.reason} (XP floor: ${entry.xp} → ${applied})` };
    ledger.push(entry);
    totalXp += entry.xp;
  };
  const apply = (e: LedgerEntry) => {
    if (paused.has(e.day) && e.xp !== 0) e = { ...e, xp: 0, reason: `${e.reason} (paused)` };
    if (e.xp > 0) gain(e);
    else if (e.xp < 0) lose(e);
    else ledger.push(e);
  };

  let rank: Rank = "E";
  let streak = 0;
  let streakStart = "";
  const streakReached = new Map<number, string>(); // first day each streak length was reached (SPEC §12)
  let checkins = new Map<string, CheckinDay>();
  let workout: WorkoutToday | null = null;
  let week: WeekStatus | null = null;
  let penalty: PenaltyQuest | null = null;
  let inactive = 0;
  let tiers = 0;
  let daysWithoutTier = 0;
  let trialsCleared = 0;
  let reachedC: string | null = null;
  const trialDays = new Map<TrialRank, string>();

  if (running) {
    const scheduled = new Map<string, LedgerEntry[]>();
    const schedule = (e: LedgerEntry) => scheduled.set(e.day, [...(scheduled.get(e.day) ?? []), e]);
    const effortByDay = new Map<string, number>();
    for (const day of [...counted].sort()) {
      for (const e of workoutEvents(days.get(day)!, momentumOn(day, counted, target, rules), rules)) {
        schedule(e);
        if (e.kind === "workout_effort") effortByDay.set(day, (effortByDay.get(day) ?? 0) + e.xp);
      }
    }
    // SPEC §10a: check-ins. They read workouts and weigh-ins, never rank, so they're settled here.
    checkins = checkinDays({
      startDate: config.startDate, today, paused, counted, effortByDay,
      weighIns: weighInsOf(snapshot.bodyEntries, today), target: config.bodyweightTarget ?? null, confirmed: config.checkins ?? [],
    }, rules);
    for (const e of checkinEvents(checkins, rules)) schedule(e);
    // SPEC §10b: cardio XP. Never a workout; paused days give nothing.
    for (const [day, c] of cardioByDay(snapshot, tz, rules)) {
      if (day < config.startDate || day > today || paused.has(day) || c.xp <= 0) continue;
      schedule({ key: `cardio:${day}`, day, kind: "cardio", xp: c.xp, reason: `Cardio: ${c.minutes} min` });
    }

    const evalWeek = weeklyEvaluator({ snapshot, tz, startDate: config.startDate, counted, target, recordDays, paused, dailyExercises, rules });
    const weeklyDone = new Set<string>();
    const attendance = attendanceByWeek(counted, target);
    const sessions = finishedInOrder(snapshot).map(s => ({ s, day: localDay(s.startedAt, tz) }));
    const patternOf = patternMap(snapshot);
    const savesUsed = new Map<string, number>();
    let missed: string | null = null; // a missed daily whose penalty quest is due the next day

    for (let day = config.startDate; day <= today; day = addDays(day, 1)) {
      const startRank = rank;
      progress.rankOn.set(day, startRank);
      const targets = dailyTargetsFor(level, startRank, rules);
      progress.targetsOn.set(day, targets);
      const isPaused = paused.has(day);
      const over = day < today;
      let penaltyOpen = false;

      if (isPaused) {
        // SPEC §6.5: no XP, penalties or decay. A penalty quest due today is void; the miss still breaks the streak.
        if (missed) {
          ledger.push({ key: `penalty:${day}`, day, kind: "penalty_void", xp: 0, reason: "Penalty quest void: paused day" });
          streak = 0;
          missed = null;
        }
      } else {
        // SPEC §6.1: yesterday's missed daily gives today's penalty quest.
        if (missed) {
          const pt = penaltyTargets(targets, rules);
          if (meetsOn(day, pt)) {
            const wk = mondayOf(missed);
            const used = savesUsed.get(wk) ?? 0;
            let reason = "Penalty quest cleared";
            if (streak > 0 && used < rules.penalty.savesPerWeek) {
              savesUsed.set(wk, used + 1);
              reason += `: streak of ${streak} saved`;
            } else if (streak > 0) {
              streak = 0;
              reason += ": no streak save left this week";
            }
            ledger.push({ key: `penalty:${day}`, day, kind: "penalty_cleared", xp: 0, reason });
            if (day === today) penalty = { day, missedDay: missed, targets: pt, totals: { ...(totalsByDay.get(day) ?? ZERO) }, status: "cleared" };
            missed = null;
          } else if (over) {
            lose({ key: `penalty:${day}`, day, kind: "penalty_failed", xp: rules.penalty.dailyFailXp, reason: "Penalty quest failed" });
            streak = 0;
            missed = null;
          } else {
            penaltyOpen = true;
            penalty = { day, missedDay: missed, targets: pt, totals: { ...(totalsByDay.get(day) ?? ZERO) }, status: "open" };
          }
        }

        if (meetsOn(day, targets)) {
          progress.dailyCleared.add(day);
          gain({ key: `daily:${day}`, day, kind: "daily_cleared", xp: rules.dailyClearXp, reason: `Daily quest cleared (${rankName(startRank)})` });
          // While today's penalty quest is open, the streak waits for it.
          if (!penaltyOpen) {
            if (streak === 0) streakStart = day;
            streak++;
            if (!streakReached.has(streak)) streakReached.set(streak, day);
            const bonus = streakBonusXp(streak, rules.streakBonus);
            if (bonus > 0) gain({ key: `streak:${streakStart}:${streak}`, day, kind: "streak_bonus", xp: bonus, reason: `Daily streak: ${streak} days` });
          }
        } else if (over) {
          ledger.push({ key: `daily:${day}`, day, kind: "daily_missed", xp: 0, reason: `Daily quest not cleared (${rankName(startRank)})` });
          missed = day;
        }

        if (weighInDays.has(day)) gain({ key: `weigh_in:${day}`, day, kind: "weigh_in", xp: rules.weighInXp, reason: "Weigh-in logged" });
      }

      for (const e of scheduled.get(day) ?? []) apply(e);

      // Weekly quests of this week and last week (the RPE wildcard settles after Sunday).
      const thisWeek = mondayOf(day);
      for (const w of [addDays(thisWeek, -7), thisWeek]) {
        if (w < mondayOf(config.startDate)) continue;
        const { status, events } = evalWeek(w, day, progress.dailyCleared);
        for (const { quest: _q, ...e } of events) {
          if (weeklyDone.has(e.key)) continue;
          weeklyDone.add(e.key);
          apply(e);
        }
        // SPEC §6.2: at the end of Sunday, −100 XP per counted workout short of the weekly target.
        const short = status.target - status.workouts;
        if (w === thisWeek && day === addDays(w, 6) && over && !status.shortfallExempt && short > 0) {
          apply({
            key: `week_short:${w}`, day, kind: "week_short", xp: short * rules.penalty.weekShortXp,
            reason: `Weekly target missed: ${status.workouts} of ${status.target} workout${status.target === 1 ? "" : "s"}`,
          });
        }
      }

      // SPEC §6.4: activity, decay and Comeback.
      if (!isPaused) {
        // A cleared penalty quest also clears the day's daily (its targets are higher), so it counts here.
        const active = progress.dailyCleared.has(day) || counted.has(day);
        const base = Math.min(rankIdx(rankForLevel(level, rules)), trialsCleared);
        if (active) inactive = 0;
        else if (over) {
          inactive++;
          if (inactive === rules.decay.warnDays) {
            ledger.push({ key: `decay_warning:${day}`, day, kind: "decay_warning", xp: 0, reason: `${inactive} inactive days: rank decay at ${rules.decay.tierDays}` });
          }
          if (inactive % rules.decay.tierDays === 0 && base - tiers > 0) {
            tiers++;
            ledger.push({ key: `rank_decay:${day}`, day, kind: "rank_decay", xp: 0, rank: RANKS[base - tiers], reason: `${inactive} inactive days: rank decays to ${rankName(RANKS[base - tiers])}` });
          }
        }
        if (tiers > 0) {
          let dailies = 0, workouts = 0;
          for (let i = 0; i < rules.decay.comebackDays; i++) {
            const d = addDays(day, -i);
            if (paused.has(d)) continue;
            if (progress.dailyCleared.has(d)) dailies++;
            if (counted.has(d)) workouts++;
          }
          if (dailies >= rules.decay.comebackDailies && workouts >= rules.decay.comebackWorkouts) {
            ledger.push({ key: `comeback:${day}`, day, kind: "comeback", xp: 0, reason: `Comeback: ${tiers} decay tier${tiers > 1 ? "s" : ""} removed` });
            tiers = 0;
            inactive = 0;
          }
        }
      }
      daysWithoutTier = tiers > 0 ? 0 : daysWithoutTier + 1;

      // SPEC §8: trials, in order, once their level is reached.
      let stats: Stats | null = null;
      const ctx: TrialContext = {
        day, streak, attendance, reachedC, sessions, patternOf, daysWithoutTier,
        stats: () => (stats ??= statsAt(day, progress)),
      };
      while (trialsCleared < TRIAL_RANKS.length) {
        const next = TRIAL_RANKS[trialsCleared];
        if (level < rules.rankLevels[next] || !trialMet(next, ctx, rules)) break;
        trialsCleared++;
        trialDays.set(next, day);
        ledger.push({ key: `trial:${next}`, day, kind: "trial_cleared", xp: 0, rank: next, reason: `Trial cleared: ${rankName(next)}` });
      }

      // SPEC §8: rank = lower of level rank and trial rank, minus decay tiers.
      const base = Math.min(rankIdx(rankForLevel(level, rules)), trialsCleared);
      const next = RANKS[Math.max(0, base - tiers)];
      if (next !== rank) {
        const up = rankIdx(next) > rankIdx(rank);
        ledger.push({ key: `rank:${day}:${next}`, day, kind: up ? "rank_up" : "rank_down", xp: 0, rank: next, reason: up ? `Rank up: ${rankName(next)}` : `Rank down: ${rankName(next)}` });
        rank = next;
        if (!reachedC && rankIdx(rank) >= rankIdx("C")) reachedC = day;
      }
    }

    workout = {
      day: today,
      loadedSets: days.get(today)?.workout.loadedSets ?? 0,
      minLoadedSets: rules.workout.minLoadedSets,
      counts: counted.has(today),
      momentum: momentumOn(today, counted, target, rules),
      recentWorkouts: recentWorkouts(today, counted, rules),
      xp: ledger.filter(e => e.day === today && e.key.startsWith(`workout:${today}`)).reduce((n, e) => n + e.xp, 0),
    };
    week = evalWeek(mondayOf(today), today, progress.dailyCleared).status;
  }

  const todayRank = progress.rankOn.get(today) ?? "E";
  const todayDaily: DailyDay = {
    day: today,
    rank: todayRank,
    targets: { ...(progress.targetsOn.get(today) ?? dailyTargetsFor(1, todayRank, rules)) },
    totals: { ...(totalsByDay.get(today) ?? ZERO) },
    status: !config.enabled ? "disabled" : today < config.startDate ? "not_started"
      : paused.has(today) ? "paused" : progress.dailyCleared.has(today) ? "cleared" : "open",
  };

  const trials: TrialStatus[] = TRIAL_RANKS.map((r, i) => ({
    rank: r, level: rules.rankLevels[r], text: trialText(r, rules),
    status: trialDays.has(r) ? "cleared" : running && i === trialsCleared && level >= rules.rankLevels[r] ? "open" : "locked",
    clearedOn: trialDays.get(r) ?? null,
  }));

  return {
    rulesVersion: rules.version, ledger, state: stateFor(totalXp, rank, streak), today: todayDaily, workout, weeklyTarget: target, week,
    penalty, trials, stats: statsAt(today, progress),
    decay: { inactiveDays: inactive, tiers, warning: inactive >= rules.decay.warnDays },
    paused: paused.has(today),
    checkin: checkins.get(today) ?? null,
    mobility: running && mobilityToday(today, counted),
    milestones: milestonesOf(running
      ? { snapshot, tz, startDate: config.startDate, today, counted, paused, dailyCleared: progress.dailyCleared, ledger, days, dailyExercises, streakReached, streak }
      : null, rules),
  };
}
