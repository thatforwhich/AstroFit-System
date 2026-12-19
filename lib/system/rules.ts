// The System's rules: every number the engine uses. SPEC.md says what they mean.
// Changing any value here means bumping RULES_VERSION so cached state is recomputed.

export const RULES_VERSION = 8;

export type Rank = "E" | "D" | "C" | "B" | "A" | "S";
export const RANKS: readonly Rank[] = ["E", "D", "C", "B", "A", "S"];

/**
 * SPEC §8, §13: the name each rank shows on screen, in its colour. The letters stay in code and
 * rules; the screen never shows them. Words, not numbers: changing one doesn't need a version bump.
 */
export const RANK_NAMES: Readonly<Record<Rank, string>> = { E: "Ash", D: "Iron", C: "Steel", B: "Silver", A: "Gold", S: "Obsidian" };

/** The on-screen name of a rank: "D" → "Iron". */
export const rankName = (r: Rank): string => RANK_NAMES[r];

/** The four parts of the daily quest. Plank is timed (seconds), the rest are reps. */
export type DailyPart = "pushup" | "situp" | "squat" | "plank";
export const DAILY_PARTS: readonly DailyPart[] = ["pushup", "situp", "squat", "plank"];

export type DailyTargets = Record<DailyPart, number> & {
  /** S rank adds one weighted variant of the player's choice (§3): see SystemConfig.weightedVariant. */
  weightedVariant: boolean;
};

/**
 * SPEC §3: the daily quest at the level each rank starts at (RANK_LEVELS; E at level 1). Plank is in
 * seconds. Between two of these the targets climb in a straight line with level (dailyTargetsFor).
 */
export const DAILY_TARGETS: Record<Rank, DailyTargets> = {
  E: { pushup: 10, situp: 10, squat: 15, plank: 30, weightedVariant: false },
  D: { pushup: 15, situp: 15, squat: 25, plank: 60, weightedVariant: false },
  C: { pushup: 25, situp: 25, squat: 35, plank: 75, weightedVariant: false },
  B: { pushup: 40, situp: 40, squat: 55, plank: 90, weightedVariant: false },
  A: { pushup: 55, situp: 55, squat: 75, plank: 120, weightedVariant: false },
  S: { pushup: 75, situp: 75, squat: 100, plank: 150, weightedVariant: true },
};

/** SPEC §3: daily targets round to the nearest step: reps to 5, plank to 15 s. */
export const DAILY_STEP: Record<DailyPart, number> = { pushup: 5, situp: 5, squat: 5, plank: 15 };

/** SPEC §3: XP for clearing the daily quest. */
export const DAILY_CLEAR_XP = 100;
/** SPEC §3: XP for a weigh-in (a body_entries row) on a day. */
export const WEIGH_IN_XP = 10;

/**
 * Default exercise mapping for the daily quest, by built-in exercise (name + equipment).
 * `customNames` also matches the user's own exercises by name, case-insensitively,
 * e.g. a custom "Sit Up". Config overrides by exercise id replace this per part.
 */
export const DAILY_DEFAULT_EXERCISES: Record<DailyPart, { builtin: { name: string; equipment: string }[]; customNames: string[] }> = {
  pushup: { builtin: [{ name: "Push Up", equipment: "bodyweight" }], customNames: [] },
  situp: { builtin: [{ name: "Crunch", equipment: "bodyweight" }], customNames: ["sit up"] },
  squat: { builtin: [{ name: "Squat", equipment: "bodyweight" }], customNames: [] },
  plank: { builtin: [{ name: "Plank", equipment: "bodyweight" }], customNames: [] },
};

/** SPEC §7: total XP needed to reach level n. T(1) = 0. */
export function xpForLevel(n: number): number {
  return 50 * (n * n - 1);
}

/** The level a total XP amount reaches (at least 1). */
export function levelForXp(xp: number): number {
  if (xp <= 0) return 1;
  // Invert T(n) = 50(n² − 1), then correct for floating point at the edges.
  let n = Math.max(1, Math.floor(Math.sqrt(xp / 50 + 1)));
  while (xpForLevel(n + 1) <= xp) n++;
  while (n > 1 && xpForLevel(n) > xp) n--;
  return n;
}

/** SPEC §4: workout quests. A workout is all of one local day's finished sessions. */
export const WORKOUT = {
  /** A workout counts with at least this many working sets with a load (weight > 0, warm-ups excluded). */
  minLoadedSets: 4,
  /** Show up and Loadout complete, before momentum. */
  showUp: 40,
  loadout: 25,
  /** Effort: set XP = perInol × INOL, summed, capped at `max`, then × momentum and rounded once. */
  effort: {
    perInol: 25,
    max: 150,
    /** Intensity (% of the reference e1RM) never counts above this. */
    maxIntensity: 95,
    /** Once an exercise reaches this much INOL in a workout, its further sets earn nothing. */
    exerciseInolCap: 2.0,
    /** The same for a primary muscle (an exercise's first primary muscle). */
    muscleInolCap: 3.0,
  },
  /** Per exercise whose top working set beats the last workout with it. Not scaled by momentum. */
  beatLastTime: 25,
  beatLastTimeMax: 100,
  /** Per exercise with a new e1RM record. Not scaled by momentum. */
  record: 50,
  recordMax: 150,
};

/** SPEC §4: momentum m = 1 + bonus × min(1, W ÷ (2 × weekly target)), W = counted workouts in the `days` days before. */
export const MOMENTUM = { days: 14, bonus: 0.5 };

/** SPEC §5: the weekly target (counted workouts a week), set per user. */
export const WEEKLY_TARGET = { min: 1, max: 7, default: 4 };

/** SPEC §10b: finished cardio blocks of at least `minMinutes` give `xpPerMinute`, at most `maxPerDay` a local day. */
export const CARDIO = { minMinutes: 10, xpPerMinute: 1, maxPerDay: 45 };

/**
 * SPEC §10a: honour-system check-ins. One is offered on a day its trigger fires, at most `perWeek`
 * a week (Monday–Sunday); confirming it that day gives `xp`.
 * - Rest: the `restStreakDays` days before today all had a counted workout, or this week's Effort
 *   XP before today is at least `restEffortFactor` × the weekly average of the `restEffortWeeks`
 *   weeks before it (all of them on or after the start date).
 * - Eat: a gain target is set and the trend over the last `eatTrendDays` days is below its rate.
 * - Stretch: a counted workout today.
 */
export const CHECKINS = {
  xp: 10,
  perWeek: 3,
  restStreakDays: 3,
  restEffortFactor: 1.5,
  restEffortWeeks: 4,
  eatTrendDays: 14,
};

/**
 * SPEC §12: milestones (badges), counted from the start date. Each list is the thresholds of one
 * badge line, lowest first. `bulkKg` is the 7-day average's gain over the one at the start date.
 * No XP until M6 decides; no badge may depend on a particular lift or a strength standard.
 */
export const MILESTONES = {
  attendance: [10, 25, 50, 100, 250],
  dailies: [10, 50, 100, 365],
  sweeps: [1, 10, 25],
  workingSets: [100, 500, 1000, 5000],
  streaks: [7, 30, 100],
  records: [10, 50, 100],
  bulkKg: [2, 5, 10],
};

/**
 * SPEC §11: the bodyweight target, display only (no XP). The 7-day average is today and the 6 days
 * before. "At this pace" extrapolates a least-squares line through the weigh-ins of the last
 * `trendDays` days, which needs `minTrendWeighIns` of them spanning `minTrendSpanDays` or more.
 * The lane is drawn `laneHalfWidthKg` either side of its line; a 7-day average inside that is "in
 * the lane". A goal more than `maxPaceDays` away at the current pace isn't given a date. `goalKg`
 * and `ratePerWeek` (its size, either sign) bound what the config accepts.
 */
export const BODYWEIGHT = {
  avgDays: 7,
  trendDays: 28,
  minTrendWeighIns: 3,
  minTrendSpanDays: 7,
  laneHalfWidthKg: 0.25,
  maxPaceDays: 730,
  goalKg: { min: 30, max: 300 },
  ratePerWeek: { min: 0.05, max: 1.5 },
};

/** SPEC §5: the wildcard weekly quest, rotating by ISO week number (week mod 4 picks the index). "extra": one counted workout more than the weekly target. */
export type Wildcard = "record" | "volume" | "rpe" | "extra";
export const WILDCARDS: readonly Wildcard[] = ["record", "volume", "rpe", "extra"];

/** SPEC §5: weekly quests. */
export const WEEKLY_XP = {
  attendance: 300,
  sevenForSeven: 300,
  knowYourBody: 150,
  wildcard: 200,
  cleanSweep: 200,
};
/** SPEC §5: "Know your body" needs this many weigh-in days in the week. */
export const WEEKLY_WEIGH_INS = 3;
/** SPEC §5: the volume wildcard needs this many times the last 4 weeks' average working sets. */
export const WILDCARD_VOLUME_FACTOR = 1.1;
export const WILDCARD_VOLUME_WEEKS = 4;

/** SPEC §5: daily-quest streak bonuses. Fixed milestones, then `every` days after the last one. */
export const STREAK_BONUS = {
  milestones: [{ days: 7, xp: 200 }, { days: 30, xp: 1000 }] as { days: number; xp: number }[],
  every: 30,
  everyXp: 1000,
};

/** XP for a streak reaching `days`, or 0 if that length isn't a bonus. */
export function streakBonusXp(days: number, b: typeof STREAK_BONUS = STREAK_BONUS): number {
  const hit = b.milestones.find(m => m.days === days);
  if (hit) return hit.xp;
  const last = Math.max(...b.milestones.map(m => m.days));
  return days > last && (days - last) % b.every === 0 ? b.everyXp : 0;
}

/** SPEC §6: penalties. */
export const PENALTY = {
  /** The penalty quest is the next day's daily plus this share of each target on top (rounded up). */
  dailyExtra: 0.5,
  /** XP lost when the penalty quest isn't cleared. */
  dailyFailXp: -150,
  /** XP lost at the end of a week for each counted workout short of the weekly target. */
  weekShortXp: -100,
  /** Streak saves (a cleared penalty quest keeps the streak) allowed per Monday-start week. */
  savesPerWeek: 1,
};

/** SPEC §6.4: rank decay and Comeback. */
export const DECAY = {
  /** Inactive days before the warning. */
  warnDays: 7,
  /** Every this many inactive days in a row drops one rank tier. */
  tierDays: 14,
  /** Comeback: within this many days (rolling, inclusive)… */
  comebackDays: 7,
  /** …clear this many dailies… */
  comebackDailies: 5,
  /** …and this many counted workouts. */
  comebackWorkouts: 2,
};

/** SPEC §6.5: pause. */
export const PAUSE = {
  /** Paused days allowed per calendar quarter. Days beyond this aren't paused. */
  maxDaysPerQuarter: 14,
};

/** SPEC §8: the level each rank needs. */
export const RANK_LEVELS: Record<Rank, number> = { E: 1, D: 10, C: 25, B: 45, A: 70, S: 100 };

/** SPEC §8: rank trials. */
export const TRIALS = {
  D: { streakDays: 14 },
  C: { attendanceWeeks: 4 },
  B: { e1rmGain: 0.1, patterns: 3 },
  /** statsSum is a placeholder until M6 sets it. */
  A: { weeks: 12, attendanceWeeks: 10, statsSum: 350 },
  /** "6 consecutive months" read as 182 days. */
  S: { noDecayDays: 182, minStat: 70 },
};

export type Pattern = "squat" | "hinge" | "h_push" | "v_push" | "h_pull" | "v_pull";
export const STR_PATTERNS: readonly Pattern[] = ["squat", "hinge", "h_push", "v_push", "h_pull", "v_pull"];

export type StatName = "STR" | "VIT" | "END" | "INT" | "SEN";
export const STAT_NAMES: readonly StatName[] = ["STR", "VIT", "END", "INT", "SEN"];

/** SPEC §9: stats, rolling window, 0–100. Curves are linear starting points, tuned in M6. */
export const STATS = {
  windowDays: 56,
  /** STR: e1RM ÷ body weight that scores 100 for each pattern. */
  strStandards: { squat: 2.0, hinge: 2.5, h_push: 1.5, v_push: 1.0, h_pull: 1.5, v_pull: 1.2 } as Record<Pattern, number>,
  /** END: weekly working sets that score full marks for the volume half. */
  endWeeklySets: 15,
  /** INT: share of compared exercises that beat last time that scores 100. */
  intBeatShare: 0.5,
  /** SEN: weigh-ins a week that score full marks for the weigh-in half. */
  senWeighInsPerWeek: 3,
};

/**
 * SPEC §16 M5: System push notifications. Times are local wall-clock "HH:MM" in the user's zone.
 * They only decide when a push goes out; they never change the ledger.
 */
export const PUSH = {
  /** Daily reminder if today's daily (or penalty quest) isn't cleared yet. */
  reminderAt: "20:00",
  /** Penalty quest notice, the day after a missed daily. */
  penaltyAt: "00:05",
  /** Level-ups and rank-ups older than this many days before today are never pushed. */
  eventLookbackDays: 1,
  /** How long a push service keeps trying to deliver each kind, in seconds. */
  ttl: { reminder: 4 * 60 * 60, penalty: 12 * 60 * 60, event: 24 * 60 * 60 },
};

export const RULES = {
  version: RULES_VERSION,
  dailyTargets: DAILY_TARGETS,
  dailyStep: DAILY_STEP,
  dailyClearXp: DAILY_CLEAR_XP,
  weighInXp: WEIGH_IN_XP,
  dailyDefaults: DAILY_DEFAULT_EXERCISES,
  workout: WORKOUT,
  momentum: MOMENTUM,
  weeklyTarget: WEEKLY_TARGET,
  cardio: CARDIO,
  bodyweight: BODYWEIGHT,
  checkins: CHECKINS,
  milestones: MILESTONES,
  wildcards: WILDCARDS,
  weekly: WEEKLY_XP,
  weeklyWeighIns: WEEKLY_WEIGH_INS,
  wildcardVolumeFactor: WILDCARD_VOLUME_FACTOR,
  wildcardVolumeWeeks: WILDCARD_VOLUME_WEEKS,
  streakBonus: STREAK_BONUS,
  penalty: PENALTY,
  decay: DECAY,
  pause: PAUSE,
  rankLevels: RANK_LEVELS,
  trials: TRIALS,
  stats: STATS,
  push: PUSH,
};
export type Rules = typeof RULES;

/**
 * SPEC §3: the daily quest for a day that starts at `level` and `rank`. Targets climb in a straight
 * line between the rank rows of DAILY_TARGETS, but never past the row of the next rank: until its
 * trial is cleared (or after a decay tier) the targets wait there. Rounded to DAILY_STEP.
 */
export function dailyTargetsFor(level: number, rank: Rank, rules: Rules = RULES): DailyTargets {
  const at = (i: number) => rules.rankLevels[RANKS[i]];
  const top = Math.min(RANKS.indexOf(rank) + 1, RANKS.length - 1); // the row the targets wait at
  const lv = Math.max(at(0), Math.min(level, at(top)));
  let j = 0;
  while (j < top && at(j + 1) <= lv) j++;
  const lo = rules.dailyTargets[RANKS[j]];
  const out: DailyTargets = { ...lo, weightedVariant: rules.dailyTargets[rank].weightedVariant };
  if (j < top) {
    const hi = rules.dailyTargets[RANKS[j + 1]];
    const f = (lv - at(j)) / (at(j + 1) - at(j));
    for (const p of DAILY_PARTS) {
      const step = rules.dailyStep[p];
      out[p] = Math.floor((lo[p] + (hi[p] - lo[p]) * f) / step + 0.5) * step;
    }
  }
  return out;
}
