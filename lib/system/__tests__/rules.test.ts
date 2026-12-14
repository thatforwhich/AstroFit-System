import { describe, expect, it } from "vitest";
import { DAILY_TARGETS, RANKS, RULES, RULES_VERSION, levelForXp, xpForLevel } from "../rules";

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
      [20, 20, 30, 60], [40, 40, 50, 90], [60, 60, 70, 120], [80, 80, 90, 150], [100, 100, 100, 180], [100, 100, 100, 180],
    ]);
    expect(RANKS.filter(r => DAILY_TARGETS[r].weightedVariant)).toEqual(["S"]);
  });

  it("has the spec's XP values and a version", () => {
    expect(RULES.dailyClearXp).toBe(100);
    expect(RULES.weighInXp).toBe(10);
    expect(RULES.version).toBe(RULES_VERSION);
    expect(RULES_VERSION).toBeGreaterThanOrEqual(1);
  });
});
