import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import { RULES } from "../rules";
import { addDays } from "../../tz";
import { cfg, eDaily, session, snap } from "./fixtures";

function clearedDays(start: string, n: number) {
  return Array.from({ length: n }, (_, i) => {
    const d = addDays(start, i);
    return session(`${d}T10:00:00Z`, eDaily(`${d}T10:30:00Z`));
  });
}

describe("XP and levels (SPEC §7)", () => {
  it("starts at level 1 with 0 XP and rank E", () => {
    const r = runEngine(snap([]), cfg(), "2026-12-01");
    expect(r.state).toEqual({ totalXp: 0, level: 1, xpIntoLevel: 0, xpToNext: 150, levelStartXp: 0, nextLevelXp: 150, rank: "E" });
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
    // 100 (daily) + 10 (weigh-in) + 40 more needed: 4 weigh-ins over 4 days = 140; the 5th day's daily crosses 150.
    const r = runEngine(snap(clearedDays("2026-12-01", 1), ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]), cfg(), "2026-12-05");
    expect(r.state.totalXp).toBe(140);
    expect(r.state.level).toBe(1);
    const r2 = runEngine(snap(clearedDays("2026-12-01", 1), ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"]), cfg(), "2026-12-05");
    expect(r2.state.totalXp).toBe(150);
    expect(r2.ledger.at(-1)).toMatchObject({ kind: "level_up", level: 2, day: "2026-12-05" });
  });

  it("one award that crosses several levels logs a level_up for each", () => {
    const rules = { ...RULES, dailyClearXp: 1000 };
    const r = runEngine(snap(clearedDays("2026-12-01", 1)), cfg(), "2026-12-01", rules);
    // T(4) = 750, T(5) = 1200: 1000 XP is level 4.
    expect(r.ledger.filter(e => e.kind === "level_up").map(e => e.level)).toEqual([2, 3, 4]);
    expect(r.state.level).toBe(4);
  });

  it("a month of dailies lands where the curve says", () => {
    const r = runEngine(snap(clearedDays("2026-12-01", 31)), cfg(), "2026-12-31");
    expect(r.state.totalXp).toBe(3100);
    // T(7) = 2400, T(8) = 3150.
    expect(r.state.level).toBe(7);
    expect(r.ledger.filter(e => e.kind === "level_up")).toHaveLength(6);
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
