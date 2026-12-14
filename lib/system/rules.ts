// The System's rules: every number the engine uses. SPEC.md says what they mean.
// Changing any value here means bumping RULES_VERSION so cached state is recomputed.

export const RULES_VERSION = 1;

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

export const RULES = {
  version: RULES_VERSION,
  dailyTargets: DAILY_TARGETS,
  dailyClearXp: DAILY_CLEAR_XP,
  weighInXp: WEIGH_IN_XP,
  dailyDefaults: DAILY_DEFAULT_EXERCISES,
};
export type Rules = typeof RULES;
