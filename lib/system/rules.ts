// The System's rules: every number the engine uses. SPEC.md says what they mean.
// Changing any value here means bumping RULES_VERSION so cached state is recomputed.

export const RULES_VERSION = 2;

export type Rank = "E" | "D" | "C" | "B" | "A" | "S";
export const RANKS: readonly Rank[] = ["E", "D", "C", "B", "A", "S"];

/** The four parts of the daily quest. Plank is timed (seconds), the rest are reps. */
export type DailyPart = "pushup" | "situp" | "squat" | "plank";
export const DAILY_PARTS: readonly DailyPart[] = ["pushup", "situp", "squat", "plank"];

export type DailyTargets = Record<DailyPart, number> & {
  /** S rank adds one weighted variant of the player's choice (§3). Not judged before M3. */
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
};
export type Rules = typeof RULES;
