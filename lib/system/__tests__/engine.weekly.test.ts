// SPEC §5: weekly quests and streaks. December 2026: Mon 7 … Sun 13, Mon 14 … Sun 20.
// ISO weeks: Dec 7 = 50 (wildcard "rpe"), Dec 14 = 51 ("extra"), Dec 21 = 52 ("record"), Dec 28 = 53 ("volume").
import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import { RULES, streakBonusXp } from "../rules";
import { isoWeek, wildcardFor } from "../weekly";
import { addDays } from "../../tz";
import { EX, benchSets, cfg, eDaily, lift, program, session, snap } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const weekly = (r: R) => r.ledger.filter(e => e.kind === "weekly_cleared").map(e => `${e.key}@${e.day}:${e.xp}`);
const dailies = (from: string, n: number, hourUtc = 10) => Array.from({ length: n }, (_, i) => {
  const d = addDays(from, i);
  const at = `${d}T${String(hourUtc).padStart(2, "0")}:00:00Z`;
  return session(at, eDaily(at));
});
const routine = (id: number, at: string, sets = benchSets(3, at)) => session(at, sets, { routineId: id });

describe("ISO weeks and the wildcard rotation", () => {
  it("numbers weeks by ISO-8601, including week 53 and the year boundary", () => {
    expect(isoWeek("2026-12-07")).toBe(50);
    expect(isoWeek("2026-12-28")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
    expect(isoWeek("2024-12-30")).toBe(1);
    expect(isoWeek("2025-12-29")).toBe(1);
  });

  it("rotates the wildcard by week number", () => {
    expect(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].map(w => wildcardFor(w, RULES))).toEqual(["rpe", "extra", "record", "volume"]);
  });

  it("reports today's week with each quest's status", () => {
    const r = runEngine(snap([]), cfg({ startDate: "2026-12-07" }), "2026-12-09");
    expect(r.week).toMatchObject({ week: "2026-12-07", isoWeek: 50, wildcard: "rpe" });
    expect(r.week?.quests.map(q => q.quest)).toEqual(["attendance", "seven_for_seven", "know_your_body", "wildcard", "clean_sweep"]);
  });
});

describe("weekly: Full attendance (300)", () => {
  const monThu = program([[1, 10], [4, 11]]);
  const start = cfg({ startDate: "2026-12-07" });

  it("clears on the day the last planned session of the week is done", () => {
    const r = runEngine(snap([routine(10, "2026-12-07T10:00:00Z"), routine(11, "2026-12-10T10:00:00Z")], [], { activeProgram: monThu }), start, "2026-12-13");
    expect(weekly(r)).toEqual(["weekly:2026-12-07:attendance@2026-12-10:300"]);
  });

  it("make-ups count, including a Sunday session made up on Monday of the next week", () => {
    const sun = program([[0, 10]]);
    const r = runEngine(snap([routine(10, "2026-12-14T10:00:00Z")], [], { activeProgram: sun }), start, "2026-12-14");
    expect(weekly(r)).toEqual(["weekly:2026-12-07:attendance@2026-12-14:300"]);
  });

  it("isn't cleared with a planned session missing", () => {
    const r = runEngine(snap([routine(10, "2026-12-07T10:00:00Z")], [], { activeProgram: monThu }), start, "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });

  it("isn't available in a week with no planned sessions", () => {
    const r = runEngine(snap([]), start, "2026-12-09");
    expect(r.week?.quests.find(q => q.quest === "attendance")).toMatchObject({ available: false, clearedOn: null });
  });
});

describe("weekly: Seven for seven (300)", () => {
  it("clears on Sunday when all 7 dailies are cleared", () => {
    const r = runEngine(snap(dailies("2026-12-07", 7)), cfg({ startDate: "2026-12-07" }), "2026-12-13");
    expect(weekly(r)).toEqual(["weekly:2026-12-07:seven_for_seven@2026-12-13:300"]);
  });

  it("isn't cleared with one daily missing", () => {
    const r = runEngine(snap(dailies("2026-12-08", 6)), cfg({ startDate: "2026-12-07" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });

  it("can't clear in the week that holds a mid-week start date", () => {
    const r = runEngine(snap(dailies("2026-12-07", 7)), cfg({ startDate: "2026-12-09" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
    expect(runEngine(snap([]), cfg({ startDate: "2026-12-09" }), "2026-12-09").week?.quests[1].available).toBe(false);
  });

  it("week rollover follows the user's time zone: 21:00 Sunday in Los Angeles is Monday in UTC", () => {
    const sessions = [...dailies("2026-12-07", 6, 20), session("2026-12-14T05:00:00Z", eDaily("2026-12-14T05:00:00Z"))];
    const la = runEngine(snap(sessions), cfg({ startDate: "2026-12-07", tz: "America/Los_Angeles" }), "2026-12-14");
    expect(weekly(la)).toEqual(["weekly:2026-12-07:seven_for_seven@2026-12-13:300"]);
    const utc = runEngine(snap(sessions), cfg({ startDate: "2026-12-07" }), "2026-12-14");
    expect(weekly(utc)).toEqual([]);
  });
});

describe("weekly: Know your body (150)", () => {
  it("clears on the third weigh-in day of the week", () => {
    const r = runEngine(snap([], ["2026-12-07", "2026-12-09", "2026-12-11", "2026-12-12"]), cfg({ startDate: "2026-12-07" }), "2026-12-13");
    expect(weekly(r)).toEqual(["weekly:2026-12-07:know_your_body@2026-12-11:150"]);
  });

  it("two weigh-ins on the same day count once", () => {
    const r = runEngine(snap([], ["2026-12-07", "2026-12-09", "2026-12-09"]), cfg({ startDate: "2026-12-07" }), "2026-12-13");
    expect(weekly(r)).toEqual([]);
  });

  it("weigh-ins don't carry over from the previous week", () => {
    const r = runEngine(snap([], ["2026-12-12", "2026-12-13", "2026-12-14"]), cfg({ startDate: "2026-12-07" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });
});

describe("weekly: Wildcard (200)", () => {
  it("rpe (week 50): every lifting session logged with RPE, settled once the week is over", () => {
    const s = [session("2026-12-08T10:00:00Z", benchSets(3, "2026-12-08T10:00:00Z", 8)), ...dailies("2026-12-09", 1)];
    const start = cfg({ startDate: "2026-12-07" });
    expect(weekly(runEngine(snap(s), start, "2026-12-13"))).toEqual([]);
    expect(weekly(runEngine(snap(s), start, "2026-12-14"))).toEqual(["weekly:2026-12-07:wildcard@2026-12-13:200"]);
  });

  it("rpe: one working set without RPE fails it; daily-quest sets don't matter", () => {
    const at = "2026-12-08T10:00:00Z";
    const r = runEngine(snap([session(at, [...benchSets(2, at, 8), lift(EX.bench, 60, 8, at)])]), cfg({ startDate: "2026-12-07" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });

  it("rpe: a week without lifting sessions doesn't clear it", () => {
    expect(weekly(runEngine(snap(dailies("2026-12-07", 2)), cfg({ startDate: "2026-12-07" }), "2026-12-14"))).toEqual([]);
  });

  it("extra (week 51): one lifting session that isn't a planned one", () => {
    const mon = program([[1, 10]]);
    const r = runEngine(snap([
      routine(10, "2026-12-14T10:00:00Z"), // planned: doesn't count as extra
      ...dailies("2026-12-15", 1), // daily quest only: not a lifting session
      session("2026-12-16T10:00:00Z", benchSets(2, "2026-12-16T10:00:00Z")),
    ], [], { activeProgram: mon }), cfg({ startDate: "2026-12-14" }), "2026-12-16");
    expect(weekly(r)).toEqual(["weekly:2026-12-14:attendance@2026-12-14:300", "weekly:2026-12-14:wildcard@2026-12-16:200"]);
  });

  it("record (week 52): any session with a new e1RM record", () => {
    const r = runEngine(snap([
      session("2026-12-01T10:00:00Z", [lift(EX.bench, 100, 5, "2026-12-01T10:00:00Z")]),
      session("2026-12-22T10:00:00Z", [lift(EX.bench, 105, 5, "2026-12-22T10:00:00Z")]),
    ]), cfg({ startDate: "2026-12-21" }), "2026-12-23");
    expect(weekly(r)).toEqual(["weekly:2026-12-21:wildcard@2026-12-22:200"]);
  });

  it("volume (week 53): +10% working sets vs the last 4 weeks' average, history before the start counts", () => {
    // 4 prior weeks × 10 sets → average 10, so 11 are needed.
    const prior = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"].map(d => session(`${d}T10:00:00Z`, benchSets(10, `${d}T10:00:00Z`)));
    const start = cfg({ startDate: "2026-12-28" });
    const hit = runEngine(snap([...prior,
      session("2026-12-28T10:00:00Z", benchSets(6, "2026-12-28T10:00:00Z")),
      session("2026-12-29T10:00:00Z", benchSets(5, "2026-12-29T10:00:00Z")),
    ]), start, "2026-12-30");
    expect(weekly(hit)).toEqual(["weekly:2026-12-28:wildcard@2026-12-29:200"]);
    const miss = runEngine(snap([...prior, session("2026-12-28T10:00:00Z", benchSets(10, "2026-12-28T10:00:00Z"))]), start, "2027-01-03");
    expect(weekly(miss)).toEqual([]);
  });

  it("volume: no history to compare against means it can't clear", () => {
    const r = runEngine(snap([session("2026-12-28T10:00:00Z", benchSets(10, "2026-12-28T10:00:00Z"))]), cfg({ startDate: "2026-12-28" }), "2026-12-30");
    expect(weekly(r)).toEqual([]);
    expect(r.week?.quests.find(q => q.quest === "wildcard")?.available).toBe(false);
  });
});

describe("weekly: Clean sweep (+200)", () => {
  it("clears when all four weekly quests are cleared, on the day the last one is", () => {
    const r = runEngine(snap([
      ...dailies("2026-12-14", 7),
      routine(10, "2026-12-14T12:00:00Z"),
      session("2026-12-15T12:00:00Z", benchSets(2, "2026-12-15T12:00:00Z")),
    ], ["2026-12-14", "2026-12-15", "2026-12-16"], { activeProgram: program([[1, 10]]) }), cfg({ startDate: "2026-12-14" }), "2026-12-20");
    expect(weekly(r)).toEqual([
      "weekly:2026-12-14:attendance@2026-12-14:300",
      "weekly:2026-12-14:wildcard@2026-12-15:200",
      "weekly:2026-12-14:know_your_body@2026-12-16:150",
      "weekly:2026-12-14:seven_for_seven@2026-12-20:300",
      "weekly:2026-12-14:clean_sweep@2026-12-20:200",
    ]);
  });

  it("isn't available in a week with no planned sessions", () => {
    const r = runEngine(snap(dailies("2026-12-14", 7), ["2026-12-14", "2026-12-15", "2026-12-16"]), cfg({ startDate: "2026-12-14" }), "2026-12-20");
    expect(weekly(r).some(w => w.includes("clean_sweep"))).toBe(false);
    expect(r.week?.quests.find(q => q.quest === "clean_sweep")?.available).toBe(false);
  });
});

describe("daily streak bonus", () => {
  const streaks = (r: R) => r.ledger.filter(e => e.kind === "streak_bonus").map(e => `${e.day}:${e.xp}`);

  it("+200 at 7 days, +1000 at 30, then +1000 every 30 days", () => {
    expect([1, 6, 7, 8, 29, 30, 31, 59, 60, 90, 97].map(n => streakBonusXp(n))).toEqual([0, 0, 200, 0, 0, 1000, 0, 0, 1000, 1000, 0]);
  });

  it("awards on the day the streak reaches 7 and 30, keyed by the streak's first day", () => {
    const r = runEngine(snap(dailies("2026-12-01", 30)), cfg(), "2026-12-30");
    expect(streaks(r)).toEqual(["2026-12-07:200", "2026-12-30:1000"]);
    expect(r.ledger.find(e => e.kind === "streak_bonus")?.key).toBe("streak:2026-12-01:7");
    expect(r.state.streak).toBe(30);
  });

  it("a missed daily breaks the streak", () => {
    const r = runEngine(snap([...dailies("2026-12-01", 6), ...dailies("2026-12-08", 7)]), cfg(), "2026-12-14");
    expect(streaks(r)).toEqual(["2026-12-14:200"]);
    expect(r.ledger.find(e => e.kind === "streak_bonus")?.key).toBe("streak:2026-12-08:7");
  });

  it("today still open doesn't break it; the streak counts through yesterday", () => {
    expect(runEngine(snap(dailies("2026-12-01", 3)), cfg(), "2026-12-04").state.streak).toBe(3);
    // M3: Dec 4 was missed, so Dec 5 has an open penalty quest that can still save the streak.
    expect(runEngine(snap(dailies("2026-12-01", 3)), cfg(), "2026-12-05").state.streak).toBe(3);
    expect(runEngine(snap(dailies("2026-12-01", 3)), cfg(), "2026-12-06").state.streak).toBe(0);
  });

  it("ledger keys stay unique across a long mixed history", () => {
    const r = runEngine(snap([
      ...dailies("2026-11-01", 75),
      routine(10, "2026-12-07T18:00:00Z"), routine(10, "2026-12-15T18:00:00Z"),
    ], ["2026-12-01", "2026-12-02", "2026-12-03"], { activeProgram: program([[1, 10]]) }), cfg({ startDate: "2026-11-01" }), "2027-01-20");
    const keys = r.ledger.map(e => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    // M3: level 10 and the rank D trial land on Nov 30, so the E-sized dailies stop clearing from
    // Dec 1 until rank decays back to E on Dec 29. A new streak starts Dec 30 and hits 7 days on Jan 5.
    expect(streaks(r)).toEqual(["2026-11-07:200", "2026-11-30:1000", "2027-01-05:200"]);
  });
});
