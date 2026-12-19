import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import { RULES } from "../rules";
import { addDays } from "../../tz";
import { cfg, eDailyFull, session, snap } from "./fixtures";

function clearedDays(start: string, n: number) {
  return Array.from({ length: n }, (_, i) => {
    const d = addDays(start, i);
    return session(`${d}T10:00:00Z`, eDailyFull(`${d}T10:30:00Z`));
  });
}

describe("XP and levels (SPEC §7)", () => {
  it("starts at level 1 with 0 XP and rank E", () => {
    const r = runEngine(snap([]), cfg(), "2026-12-01");
    expect(r.state).toEqual({ totalXp: 0, level: 1, xpIntoLevel: 0, xpToNext: 150, levelStartXp: 0, nextLevelXp: 150, rank: "E", streak: 0 });
    expect(r.today.rank).toBe("E");
    expect(r.today.targets).toEqual(RULES.dailyTargets.E);
  });

  it("reaches level 2 at 150 XP, with a level_up entry on the day it happens", () => {
    const r = runEngine(snap(clearedDays("2026-12-01", 2)), cfg(), "2026-12-02");
    expect(r.ledger.map(e => e.key)).toEqual(["daily:2026-12-01", "daily:2026-12-02", "level:2"]);
    const up = r.ledger[2];
    expect(up).toMatchObject({ kind: "level_up", day: "2026-12-02", xp: 0, level: 2 });
    expect(r.state).toMatchObject({ totalXp: 200, level: 2, xpIntoLevel: 50, xpToNext: 200, levelStartXp: 150, nextLevelXp: 400 });
  });

  it("a weigh-in can be what tips you over a level", () => {
    // 100 (daily) + 4 weigh-ins = 140, and the 5th crosses 150. At most 2 weigh-ins per week, so
    // "Know your body" (3 in a week, SPEC §5) never adds to it.
    // Penalty losses are switched off here so the missed dailies (M3) and the week without
    // workouts (R2, SPEC §6.2) don't take XP back.
    const weighIns = ["2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"];
    const rules = { ...RULES, penalty: { ...RULES.penalty, dailyFailXp: 0, weekShortXp: 0 } };
    const r = runEngine(snap(clearedDays("2026-12-01", 1), weighIns), cfg(), "2026-12-14", rules);
    expect(r.state.totalXp).toBe(140);
    expect(r.state.level).toBe(1);
    const r2 = runEngine(snap(clearedDays("2026-12-01", 1), [...weighIns, "2026-12-14"]), cfg(), "2026-12-14", rules);
    expect(r2.state.totalXp).toBe(150);
    expect(r2.ledger.at(-1)).toMatchObject({ kind: "level_up", level: 2, day: "2026-12-14" });
  });

  it("one award that crosses several levels logs a level_up for each", () => {
    const rules = { ...RULES, dailyClearXp: 1000 };
    const r = runEngine(snap(clearedDays("2026-12-01", 1)), cfg(), "2026-12-01", rules);
    // T(4) = 750, T(5) = 1200: 1000 XP is level 4.
    expect(r.ledger.filter(e => e.kind === "level_up").map(e => e.level)).toEqual([2, 3, 4]);
    expect(r.state.level).toBe(4);
  });

  it("a month of dailies lands where the curve says", () => {
    // Dailies only, so the weekly shortfall (SPEC §6.2) is switched off here; the next test counts it.
    const rules = { ...RULES, penalty: { ...RULES.penalty, weekShortXp: 0 } };
    const r = runEngine(snap(clearedDays("2026-12-01", 31)), cfg(), "2026-12-31", rules);
    // 31 dailies (3100) + streak bonuses at 7 and 30 days (200 + 1000) + "Seven for seven" in the
    // three full weeks starting Dec 7, 14 and 21 (900). The week holding the start date can't clear it.
    // M3: level 10 is reached on Dec 30 with a 30-day streak, which clears the rank D trial. Dec 31
    // has rank D at level 10: Iron's row, the most E could ask, so the rank-up doesn't make the daily
    // jump and E's full sets still clear it: 5100 + 100.
    expect(r.state.totalXp).toBe(5200);
    expect(r.state.rank).toBe("D");
    expect(r.today).toMatchObject({ rank: "D", status: "cleared", targets: RULES.dailyTargets.D });
    // T(10) = 4950, T(11) = 6000.
    expect(r.state.level).toBe(10);
    expect(r.ledger.filter(e => e.kind === "level_up")).toHaveLength(9);
  });

  it("the same month without a workout: the weekly shortfall takes XP back, but never a level", () => {
    const r = runEngine(snap(clearedDays("2026-12-01", 31)), cfg(), "2026-12-31");
    // Each full week is 4 workouts short (−400), applied after that Sunday's Seven for seven and cut by
    // the XP floor: 1800 → 1750 (level 6), 2750 → 2400 (level 7), 3400 → 3150 (level 8).
    expect(r.ledger.filter(e => e.kind === "week_short").map(e => `${e.day}:${e.xp}`)).toEqual(["2026-12-13:-50", "2026-12-20:-350", "2026-12-27:-250"]);
    // Then 4 more dailies and the 30-day streak: 3150 + 400 + 1000 = 4550, level 9. Level 10 isn't
    // reached, so there is no rank D trial and Dec 31's E daily clears.
    expect(r.state).toMatchObject({ totalXp: 4550, level: 9, rank: "E", streak: 31 });
    expect(r.today).toMatchObject({ rank: "E", status: "cleared" });
    expect(r.ledger.filter(e => e.kind === "level_up").map(e => e.level)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("ledger entry keys are unique", () => {
    const r = runEngine(snap(clearedDays("2026-12-01", 20), ["2026-12-03", "2026-12-04"]), cfg(), "2026-12-25");
    const keys = r.ledger.map(e => e.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("reports the rules version", () => {
    expect(runEngine(snap([]), cfg(), "2026-12-01").rulesVersion).toBe(RULES.version);
  });
});
