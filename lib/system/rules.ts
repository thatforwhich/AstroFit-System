// The System's rules: every number the engine uses. SPEC.md says what they mean.
// Changing any value here means bumping RULES_VERSION so cached state is recomputed.

export const RULES_VERSION = 4;

export type Rank = "E" | "D" | "C" | "B" | "A" | "S";
export const RANKS: readonly Rank[] = ["E", "D", "C", "B", "A", "S"];

/** The four parts of the daily quest. Plank is timed (seconds), the rest are reps. */
export type DailyPart = "pushup" | "situp" | "squat" | "plank";
export const DAILY_PARTS: readonly DailyPart[] = ["pushup", "situp", "squat", "plank"];

export type DailyTargets = Record<DailyPart, number> & {
  /** S rank adds one weighted variant of the player's choice (§3): see SystemConfig.weightedVariant. */
  weightedVariant: boolean;
};

/** SPEC §3: daily quest targets by rank. Plank is in seconds. */
export const DAILY_TARGETS: Record<Rank, DailyTargets> = {
  E: { pushup: 20, situp: 20, squat: 30, plank: 60, weightedVariant: false },
  D: { pushup: 40, situp: 40, squat: 50, plank: 90, weightedVariant: false },
  C: { pushup: 60, situp: 60, squat: 70, plank: 120, weightedVariant: false },
  B: { pushup: 80, situp: 80, squat: 90, plank: 150, weightedVariant: false },
  A: { pushup: 100, situp: 100, squat: 100, plank: 180, weightedVariant: false },
  S: { pushup: 100, situp: 100, squat: 100, plank: 180, weightedVariant: true },
};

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

/** SPEC §4: plan quests on training days. */
export const PLAN_XP = {
  showUp: 150,
  fullVolume: 50,
  /** Per exercise whose top working set beats the last session of it. */
  beatLastTime: 25,
  beatLastTimeMax: 100,
  /** Per exercise with a new e1RM record. */
  record: 50,
  recordMax: 150,
};
/** SPEC §4: a planned session done this many local days late still clears "Show up". */
export const MAKEUP_DAYS = 1;

/** SPEC §5: the wildcard weekly quest, rotating by ISO week number (week mod 4 picks the index). */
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
  /** XP lost when a planned session's make-up window passes with no session. */
  planMissedXp: -100,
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
  /** …and this many planned sessions. */
  comebackSessions: 2,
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
 * SPEC §11 (M5): System push notifications. Times are local wall-clock "HH:MM" in the user's zone.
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
  dailyClearXp: DAILY_CLEAR_XP,
  weighInXp: WEIGH_IN_XP,
  dailyDefaults: DAILY_DEFAULT_EXERCISES,
  plan: PLAN_XP,
  makeupDays: MAKEUP_DAYS,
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
