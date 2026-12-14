// SPEC §6: penalty quests, missed planned sessions, the XP floor and pause.
// December 2026: Tue 1 … Sun 6, Mon 7 … Sun 13, Mon 14.
import { describe, expect, it } from "vitest";
import { penaltyTargets, pausedDays, runEngine } from "../engine";
import { RULES } from "../rules";
import { benchSets, cfg, daily, eDaily, program, rankDaily, session, snap } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const entries = (r: R, ...kinds: string[]) => r.ledger.filter(e => kinds.includes(e.kind)).map(e => `${e.kind}:${e.day}:${e.xp}`);
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
/** A session on `day` with the penalty-quest-sized E daily (1.5×). */
const penaltyDay = (day: string) => session(at(day), rankDaily(at(day), "E", 1.5));
const eDay = (day: string) => session(at(day), eDaily(at(day)));

describe("penalty quest (SPEC §6.1)", () => {
  it("is the day's daily plus 50% of each target, rounded up", () => {
    expect(penaltyTargets(RULES.dailyTargets.E)).toMatchObject({ pushup: 30, situp: 30, squat: 45, plank: 90 });
    expect(penaltyTargets(RULES.dailyTargets.D)).toMatchObject({ pushup: 60, situp: 60, squat: 75, plank: 135 });
  });

  it("appears the day after a miss and is open until that day ends", () => {
    const r = runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-05");
    expect(r.penalty).toMatchObject({ day: "2026-12-05", missedDay: "2026-12-04", status: "open", targets: { pushup: 30, squat: 45, plank: 90 } });
    expect(entries(r, "penalty_cleared", "penalty_failed")).toEqual([]);
  });

  it("cleared the next day: no XP lost, the streak survives and keeps counting", () => {
    const sessions = [...daily("2026-12-01", 5), penaltyDay("2026-12-07")]; // Dec 6 missed
    const r = runEngine(snap(sessions), cfg(), "2026-12-08");
    expect(entries(r, "penalty_cleared", "penalty_failed")).toEqual(["penalty_cleared:2026-12-07:0"]);
    expect(r.ledger.find(e => e.kind === "penalty_cleared")?.reason).toMatch(/streak of 5 saved/);
    expect(r.state.streak).toBe(6);
    expect(r.state.totalXp).toBe(600);

    // The saved streak reaches 7 the next day and earns the 7-day bonus.
    const r2 = runEngine(snap([...sessions, eDay("2026-12-08")]), cfg(), "2026-12-08");
    expect(entries(r2, "streak_bonus")).toEqual(["streak_bonus:2026-12-08:200"]);
  });

  it("not cleared: −150 XP and the streak breaks", () => {
    // Dec 1–7: 700 + 200 (7-day streak) = 900, level 4 (750). Dec 8 missed, Dec 9 penalty fails.
    const r = runEngine(snap(daily("2026-12-01", 7)), cfg(), "2026-12-10");
    expect(entries(r, "penalty_failed")).toEqual(["penalty_failed:2026-12-09:-150"]);
    expect(r.state.totalXp).toBe(750);
    expect(r.state.streak).toBe(0);
    expect(r.penalty).toMatchObject({ day: "2026-12-10", missedDay: "2026-12-09", status: "open" });
  });

  it("a normal daily on the penalty day still fails the penalty quest but clears the daily", () => {
    const r = runEngine(snap([...daily("2026-12-01", 7), eDay("2026-12-09")]), cfg(), "2026-12-10");
    expect(entries(r, "penalty_failed", "daily_cleared").slice(-2)).toEqual(["penalty_failed:2026-12-09:-150", "daily_cleared:2026-12-09:100"]);
    expect(r.state.totalXp).toBe(850);
    expect(r.state.streak).toBe(1);
  });

  it("saves the streak at most once a week (by the missed day's week)", () => {
    const sessions = [
      eDay("2026-12-07"), penaltyDay("2026-12-09"), eDay("2026-12-10"), // Dec 8 missed → saved
      penaltyDay("2026-12-12"), eDay("2026-12-13"), // Dec 11 missed → cleared, but no save left
      penaltyDay("2026-12-15"), // Dec 14 missed, a new week → saved
    ];
    const r = runEngine(snap(sessions), cfg({ startDate: "2026-12-07" }), "2026-12-16");
    const reasons = r.ledger.filter(e => e.kind === "penalty_cleared").map(e => `${e.day}: ${e.reason}`);
    expect(reasons).toEqual([
      "2026-12-09: Penalty quest cleared: streak of 1 saved",
      "2026-12-12: Penalty quest cleared: no streak save left this week",
      "2026-12-15: Penalty quest cleared: streak of 2 saved",
    ]);
    expect(entries(r, "penalty_failed")).toEqual([]);
    expect(r.state.streak).toBe(3);
  });

  it("chains: a missed penalty day is itself a missed daily", () => {
    const r = runEngine(snap(daily("2026-12-01", 7)), cfg(), "2026-12-12");
    expect(entries(r, "penalty_failed").map(e => e.split(":")[1])).toEqual(["2026-12-09", "2026-12-10", "2026-12-11"]);
    expect(r.penalty?.missedDay).toBe("2026-12-11");
  });

  it("uses local days: a set at 23:30 local counts for the penalty day", () => {
    const tz = "America/New_York"; // UTC−5 in December
    const base = [session("2026-12-01T15:00:00Z", eDaily("2026-12-01T15:00:00Z"))]; // Dec 2 missed
    const late = session("2026-12-04T04:30:00Z", rankDaily("2026-12-04T04:30:00Z", "E", 1.5)); // Dec 3, 23:30 local
    const r = runEngine(snap([...base, late]), cfg({ tz }), "2026-12-04");
    expect(entries(r, "penalty_cleared")).toEqual(["penalty_cleared:2026-12-03:0"]);

    const tooLate = session("2026-12-04T05:30:00Z", rankDaily("2026-12-04T05:30:00Z", "E", 1.5)); // Dec 4, 00:30 local
    const r2 = runEngine(snap([...base, tooLate]), cfg({ tz }), "2026-12-05");
    expect(entries(r2, "penalty_cleared", "penalty_failed")[0]).toBe("penalty_failed:2026-12-03:-100"); // floor: 100 XP at level 1
  });
});

describe("missed planned session (SPEC §6.2)", () => {
  const MON = program([[1, 10]]);
  it("costs 100 XP once the make-up window has passed", () => {
    // Dec 1–8 dailies: 800 + 200 = 1000 (level 4) before the loss on Dec 8.
    const r = runEngine(snap(daily("2026-12-01", 10), [], { activeProgram: MON }), cfg(), "2026-12-10");
    expect(entries(r, "plan_missed")).toEqual(["plan_missed:2026-12-08:-100"]);
    expect(r.state.totalXp).toBe(1100);
  });

  it("isn't charged while the make-up window is still open", () => {
    const r = runEngine(snap(daily("2026-12-01", 8), [], { activeProgram: MON }), cfg(), "2026-12-08");
    expect(entries(r, "plan_missed")).toEqual([]);
  });

  it("a make-up the next day avoids it", () => {
    const makeUp = session(at("2026-12-08", 18), benchSets(3, at("2026-12-08", 18)), { routineId: 10 });
    const r = runEngine(snap([...daily("2026-12-01", 10), makeUp], [], { activeProgram: MON }), cfg(), "2026-12-10");
    expect(entries(r, "plan_missed")).toEqual([]);
    expect(entries(r, "plan_show_up")).toEqual(["plan_show_up:2026-12-08:150"]);
  });
});

describe("XP floor (SPEC §6.3)", () => {
  it("losses stop at the start of the current level, and the level never drops", () => {
    // Dec 1–2: 200 XP, level 2 (150). Dec 3 missed → Dec 4 penalty −150 clipped to −50, Dec 5 to 0.
    const r = runEngine(snap(daily("2026-12-01", 2)), cfg(), "2026-12-06");
    expect(entries(r, "penalty_failed")).toEqual(["penalty_failed:2026-12-04:-50", "penalty_failed:2026-12-05:0"]);
    expect(r.ledger.find(e => e.kind === "penalty_failed")?.reason).toMatch(/XP floor: -150 → -50/);
    expect(r.state).toMatchObject({ totalXp: 150, level: 2, xpIntoLevel: 0 });
  });
});

describe("pause (SPEC §6.5)", () => {
  it("allows at most 14 days per calendar quarter, counted in pause order", () => {
    const days = pausedDays([
      { start: "2027-01-01", end: "2027-01-20", declaredOn: "2026-12-20" },
      { start: "2027-03-25", end: "2027-04-05", declaredOn: "2026-12-20" },
    ]);
    expect([...days].filter(d => d < "2027-04-01")).toHaveLength(14);
    expect(days.has("2027-01-14")).toBe(true);
    expect(days.has("2027-01-15")).toBe(false);
    expect(days.has("2027-03-25")).toBe(false);
    expect([...days].filter(d => d >= "2027-04-01")).toEqual(["2027-04-01", "2027-04-02", "2027-04-03", "2027-04-04", "2027-04-05"]);
  });

  it("must be declared ahead: days before the declare date aren't paused", () => {
    const days = pausedDays([{ start: "2026-12-04", end: "2026-12-08", declaredOn: "2026-12-06" }]);
    expect([...days]).toEqual(["2026-12-06", "2026-12-07", "2026-12-08"]);
    expect(pausedDays([{ start: "2026-12-05", end: "2026-12-04", declaredOn: "2026-12-01" }]).size).toBe(0);
  });

  const pause = (start: string, end: string, declaredOn = "2026-12-01") => ({ pauses: [{ start, end, declaredOn }] });

  it("paused days give no XP and no penalties, and the streak waits across them", () => {
    const sessions = [...daily("2026-12-01", 3), eDay("2026-12-05"), ...daily("2026-12-07", 4)];
    const r = runEngine(snap(sessions, ["2026-12-05"]), cfg(pause("2026-12-04", "2026-12-06")), "2026-12-11");
    expect(r.ledger.filter(e => e.day >= "2026-12-04" && e.day <= "2026-12-06")).toEqual([]);
    expect(entries(r, "daily_missed", "penalty_failed")).toEqual([]);
    expect(entries(r, "streak_bonus")).toEqual(["streak_bonus:2026-12-10:200"]);
    expect(r.state.streak).toBe(7);
  });

  it("a penalty quest due on a paused day is void: no XP lost, but the streak breaks", () => {
    const r = runEngine(snap([...daily("2026-12-01", 3), eDay("2026-12-06")]), cfg(pause("2026-12-05", "2026-12-05", "2026-12-05")), "2026-12-07");
    expect(entries(r, "penalty_void", "penalty_failed")).toEqual(["penalty_void:2026-12-05:0"]);
    expect(r.state).toMatchObject({ totalXp: 400, streak: 1 });
  });

  it("a pause declared too late doesn't cover the days before", () => {
    const r = runEngine(snap(daily("2026-12-01", 3)), cfg(pause("2026-12-04", "2026-12-06", "2026-12-06")), "2026-12-07");
    expect(entries(r, "daily_missed")).toEqual(["daily_missed:2026-12-04:0", "daily_missed:2026-12-05:0"]);
  });

  it("planned sessions on paused days are dropped, and other XP on paused days is zeroed", () => {
    const r = runEngine(snap([], ["2026-12-07", "2026-12-08", "2026-12-09"], { activeProgram: program([[1, 10]]) }),
      cfg(pause("2026-12-07", "2026-12-09")), "2026-12-12");
    expect(entries(r, "plan_missed")).toEqual([]);
    expect(entries(r, "weekly_cleared")).toEqual(["weekly_cleared:2026-12-09:0"]);
    expect(r.ledger.find(e => e.kind === "weekly_cleared")?.reason).toMatch(/\(paused\)/);
  });

  it("today paused shows as paused", () => {
    const r = runEngine(snap([]), cfg(pause("2026-12-03", "2026-12-04")), "2026-12-03");
    expect(r.paused).toBe(true);
    expect(r.today.status).toBe("paused");
  });
});
