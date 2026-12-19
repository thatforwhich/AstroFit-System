import { describe, expect, it } from "vitest";
import { DAILY_TARGETS, RANK_NAMES, RANKS, RULES, RULES_VERSION, levelForXp, rankName, xpForLevel } from "../rules";

describe("rules: levels (SPEC §7)", () => {
  it("T(n) = 50·(n² − 1)", () => {
    expect(xpForLevel(1)).toBe(0);
    expect(xpForLevel(2)).toBe(150);
    expect(xpForLevel(10)).toBe(4950);
    expect(xpForLevel(30)).toBe(44950);
    expect(xpForLevel(50)).toBe(124950);
    expect(xpForLevel(100)).toBe(499950);
  });

  it("levelForXp is the highest level whose threshold has been reached", () => {
    expect(levelForXp(-50)).toBe(1);
    expect(levelForXp(0)).toBe(1);
    expect(levelForXp(149)).toBe(1);
    expect(levelForXp(150)).toBe(2);
    expect(levelForXp(4949)).toBe(9);
    expect(levelForXp(4950)).toBe(10);
    for (let n = 1; n <= 300; n++) {
      expect(levelForXp(xpForLevel(n))).toBe(n);
      expect(levelForXp(xpForLevel(n + 1) - 1)).toBe(n);
    }
  });
});

describe("rules: daily targets (SPEC §3)", () => {
  it("matches the spec table", () => {
    expect(RANKS.map(r => [DAILY_TARGETS[r].pushup, DAILY_TARGETS[r].situp, DAILY_TARGETS[r].squat, DAILY_TARGETS[r].plank])).toEqual([
      [10, 10, 15, 30], [25, 25, 35, 60], [45, 45, 55, 90], [65, 65, 75, 120], [85, 85, 90, 150], [100, 100, 100, 180],
    ]);
    expect(RANKS.filter(r => DAILY_TARGETS[r].weightedVariant)).toEqual(["S"]);
  });

  it("starts light at E and never drops from one rank to the next", () => {
    for (let i = 1; i < RANKS.length; i++) {
      const lo = DAILY_TARGETS[RANKS[i - 1]], hi = DAILY_TARGETS[RANKS[i]];
      for (const p of ["pushup", "situp", "squat", "plank"] as const) expect(hi[p]).toBeGreaterThanOrEqual(lo[p]);
    }
    expect(DAILY_TARGETS.E.pushup).toBeLessThanOrEqual(10);
  });

  it("has the spec's XP values and a version", () => {
    expect(RULES.dailyClearXp).toBe(100);
    expect(RULES.weighInXp).toBe(10);
    expect(RULES.version).toBe(RULES_VERSION);
    expect(RULES_VERSION).toBeGreaterThanOrEqual(1);
  });
});

describe("rules: spec v2 (SPEC §4, §5, §10b)", () => {
  it("is rules version 8 (R7 milestones §12, R8 check-ins §10a, then the lighter rank-scaled dailies §3)", () => {
    expect(RULES_VERSION).toBe(8);
  });

  it("workout quests and effort match SPEC §4", () => {
    expect(RULES.workout).toEqual({
      minLoadedSets: 4, showUp: 40, loadout: 25,
      effort: { perInol: 25, max: 150, maxIntensity: 95, exerciseInolCap: 2.0, muscleInolCap: 3.0 },
      beatLastTime: 25, beatLastTimeMax: 100, record: 50, recordMax: 150,
    });
  });

  it("momentum matches SPEC §4: 1 + 0.5 × min(1, W ÷ (2 × target)) over the 14 days before", () => {
    expect(RULES.momentum).toEqual({ days: 14, bonus: 0.5 });
  });

  it("the weekly target is 1–7, default 4 (SPEC §5)", () => {
    expect(RULES.weeklyTarget).toEqual({ min: 1, max: 7, default: 4 });
  });

  it("cardio gives 1 XP a minute for blocks of 10 minutes or more, at most 45 a day (SPEC §10b)", () => {
    expect(RULES.cardio).toEqual({ minMinutes: 10, xpPerMinute: 1, maxPerDay: 45 });
  });
});

describe("rules: rank names (SPEC §8, §13)", () => {
  it("names every rank, lowest to highest; the letters stay in code", () => {
    expect(RANKS.map(rankName)).toEqual(["Ash", "Iron", "Steel", "Silver", "Gold", "Obsidian"]);
    expect(Object.keys(RANK_NAMES)).toEqual([...RANKS]);
    expect(new Set(Object.values(RANK_NAMES)).size).toBe(RANKS.length);
  });
});

describe("rules: bodyweight target (SPEC §11)", () => {
  it("averages 7 days and takes the trend over the last 4 weeks", () => {
    expect(RULES.bodyweight).toMatchObject({ avgDays: 7, trendDays: 28 });
  });

  it("bounds a target's goal and weekly rate", () => {
    const { goalKg, ratePerWeek } = RULES.bodyweight;
    expect(goalKg.min).toBeLessThan(goalKg.max);
    expect(ratePerWeek.min).toBeGreaterThan(0);
    expect(ratePerWeek.min).toBeLessThan(ratePerWeek.max);
  });
});

describe("rules: milestones (SPEC §12)", () => {
  it("matches the spec table", () => {
    expect(RULES.milestones).toEqual({
      attendance: [10, 25, 50, 100, 250],
      dailies: [10, 50, 100, 365],
      sweeps: [1, 10, 25],
      workingSets: [100, 500, 1000, 5000],
      streaks: [7, 30, 100],
      records: [10, 50, 100],
      bulkKg: [2, 5, 10],
    });
  });
});
