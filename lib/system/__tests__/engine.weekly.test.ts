// SPEC §5: weekly quests on the weekly target, and streaks. December 2026: Tue 1, Mon 7 … Sun 13,
// Mon 14 … Sun 20, Mon 21 … Sun 27, Mon 28 … Sun Jan 3 2027, Mon Jan 4.
// ISO weeks: Dec 7 = 50 (wildcard "rpe"), Dec 14 = 51 ("extra"), Dec 21 = 52 ("record"), Dec 28 = 53 ("volume"),
// Jan 4 2027 = 1 ("volume").
import { describe, expect, it } from "vitest";
import { runEngine, weeklyTargetOf } from "../engine";
import { RULES, streakBonusXp } from "../rules";
import { isoWeek, wildcardFor } from "../weekly";
import { addDays } from "../../tz";
import { EX, benchSets, cardioBlock, cfg, daily, eDaily, lift, session, snap, workout, workoutsOn } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const weekly = (r: R) => r.ledger.filter(e => e.kind === "weekly_cleared").map(e => `${e.key}@${e.day}:${e.xp}`);
const quest = (r: R, q: string) => r.week?.quests.find(x => x.quest === q);
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
/** The 7 days of the week starting on Monday `week`. */
const weekOf = (week: string) => Array.from({ length: 7 }, (_, i) => addDays(week, i));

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

  it("reports today's week with each quest's status, the workouts so far and the target", () => {
    const r = runEngine(snap([]), cfg({ startDate: "2026-12-07" }), "2026-12-09");
    expect(r.week).toMatchObject({ week: "2026-12-07", isoWeek: 50, wildcard: "rpe", workouts: 0, target: 4, shortfallExempt: true });
    expect(r.week?.quests.map(q => q.quest)).toEqual(["attendance", "seven_for_seven", "know_your_body", "wildcard", "clean_sweep"]);
    // Every week has a target, so Full attendance is always available (v1 needed planned sessions).
    expect(quest(r, "attendance")).toMatchObject({ available: true, clearedOn: null });
  });

  it("counts this week's cleared dailies and weigh-in days so far, from the start date (R3: quest progress)", () => {
    // Start Wednesday Dec 9; dailies Mon–Fri and weigh-ins Tue, Thu and Fri (Mon and Tue are before the start).
    const s = snap(daily("2026-12-07", 5), ["2026-12-08", "2026-12-10", "2026-12-11"]);
    const r = runEngine(s, cfg({ startDate: "2026-12-09" }), "2026-12-11");
    expect(r.week).toMatchObject({ week: "2026-12-07", dailies: 3, weighIns: 2 });
    // Today counts once it's cleared; nothing after today does.
    expect(runEngine(s, cfg({ startDate: "2026-12-09" }), "2026-12-10").week).toMatchObject({ dailies: 2, weighIns: 1 });
    expect(runEngine(snap([], []), cfg({ startDate: "2026-12-09" }), "2026-12-13").week).toMatchObject({ dailies: 0, weighIns: 0 });
  });
});

describe("weekly: Full attendance (300)", () => {
  const start = cfg({ startDate: "2026-12-07" });

  it("clears on the day of the week's 4th counted workout with the default target", () => {
    const r = runEngine(snap(workoutsOn(["2026-12-07", "2026-12-08", "2026-12-10", "2026-12-12", "2026-12-13"])), start, "2026-12-13");
    expect(weekly(r)).toEqual(["weekly:2026-12-07:attendance@2026-12-12:300"]);
    expect(r.weeklyTarget).toBe(4);
    expect(r.week).toMatchObject({ workouts: 5, target: 4 });
  });

  it("isn't cleared one counted workout short", () => {
    const r = runEngine(snap(workoutsOn(["2026-12-07", "2026-12-09", "2026-12-11"])), start, "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5, 6, 7])("with a weekly target of %i, clears on that counted workout of the week", target => {
    const days = weekOf("2026-12-07");
    const r = runEngine(snap(workoutsOn(days)), cfg({ startDate: "2026-12-07", weeklyTarget: target }), "2026-12-13");
    expect(weekly(r)).toEqual([`weekly:2026-12-07:attendance@${days[target - 1]}:300`]);
    expect(r.week).toMatchObject({ workouts: 7, target });
  });

  it("the target is clamped to 1–7 and rounded; a missing or broken value means the default 4", () => {
    const values = [0, -2, 1, 2.4, 2.6, 7, 9, NaN, undefined, "3" as unknown as number];
    expect(values.map(v => weeklyTargetOf({ weeklyTarget: v }))).toEqual([1, 1, 1, 2, 3, 7, 7, 4, 4, 4]);
    expect(weeklyTargetOf({})).toBe(4);
    expect(runEngine(snap([]), cfg({ weeklyTarget: 9 }), "2026-12-01").weeklyTarget).toBe(7);
    expect(runEngine(snap([]), cfg({ weeklyTarget: 0 }), "2026-12-01").week?.target).toBe(1);
  });

  it("uses the current target for every week, past weeks included", () => {
    const s = snap(workoutsOn(["2026-12-08", "2026-12-10"]));
    expect(weekly(runEngine(s, cfg({ weeklyTarget: 2 }), "2026-12-20"))).toEqual(["weekly:2026-12-07:attendance@2026-12-10:300"]);
    expect(weekly(runEngine(s, cfg({ weeklyTarget: 3 }), "2026-12-20"))).toEqual([]);
  });

  it("only counted workouts count: not 3 loaded sets, cardio, the bodyweight daily, warm-ups or 0 kg sets", () => {
    const r = runEngine(snap([
      session(at("2026-12-14"), benchSets(3, at("2026-12-14"))),
      session(at("2026-12-15"), [], { cardio: [cardioBlock(40)] }),
      session(at("2026-12-16"), eDaily(at("2026-12-16"))),
      session(at("2026-12-17"), [...benchSets(3, at("2026-12-17")), lift(EX.bench, 40, 8, at("2026-12-17"), { kind: "warmup" })]),
      session(at("2026-12-18"), [...benchSets(3, at("2026-12-18")), lift(EX.row, 0, 10, at("2026-12-18"))]),
    ]), cfg({ startDate: "2026-12-14", weeklyTarget: 1 }), "2026-12-20");
    expect(weekly(r)).toEqual([]);
    expect(r.week).toMatchObject({ workouts: 0, target: 1 });
  });

  it("a day's sessions are one workout: two halves add up, two full sessions count once", () => {
    const halves = [session(at("2026-12-14", 8), benchSets(2, at("2026-12-14", 8))), session(at("2026-12-14", 18), benchSets(2, at("2026-12-14", 18)))];
    const one = runEngine(snap(halves), cfg({ startDate: "2026-12-14", weeklyTarget: 1 }), "2026-12-14");
    expect(weekly(one)).toEqual(["weekly:2026-12-14:attendance@2026-12-14:300"]);

    const twice = runEngine(snap([workout(at("2026-12-14", 8)), workout(at("2026-12-14", 18))]), cfg({ startDate: "2026-12-14", weeklyTarget: 2 }), "2026-12-14");
    expect(weekly(twice)).toEqual([]);
    expect(twice.week?.workouts).toBe(1);
  });

  it("the week runs Monday 00:00 to Sunday 23:59 local (Athens is UTC+2)", () => {
    const athens = cfg({ startDate: "2026-12-07", tz: "Europe/Athens", weeklyTarget: 1 });
    // Sunday Dec 13, 23:30 local: that week.
    const sunday = runEngine(snap([workout("2026-12-13T21:30:00Z")]), athens, "2026-12-14");
    expect(weekly(sunday)).toEqual(["weekly:2026-12-07:attendance@2026-12-13:300"]);
    // Monday Dec 14, 00:30 local: the next week.
    const monday = runEngine(snap([workout("2026-12-13T22:30:00Z")]), athens, "2026-12-14");
    expect(weekly(monday)).toEqual(["weekly:2026-12-14:attendance@2026-12-14:300"]);
    expect(monday.week).toMatchObject({ week: "2026-12-14", workouts: 1 });
    // The same session is still Sunday in UTC.
    expect(weekly(runEngine(snap([workout("2026-12-13T22:30:00Z")]), { ...athens, tz: "UTC" }, "2026-12-14")))
      .toEqual(["weekly:2026-12-07:attendance@2026-12-13:300"]);
  });

  it("rolls over across the year end, from ISO week 53 into week 1", () => {
    const r = runEngine(snap(workoutsOn(["2026-12-31", "2027-01-02", "2027-01-04"])), cfg({ startDate: "2026-12-28", weeklyTarget: 2 }), "2027-01-04");
    expect(weekly(r)).toEqual([
      "weekly:2026-12-28:attendance@2027-01-02:300",
      // Week 1's wildcard is volume: 4 sets beat 1.1 × the last 4 weeks' average (8 ÷ 4 = 2).
      "weekly:2027-01-04:wildcard@2027-01-04:200",
    ]);
    expect(r.week).toMatchObject({ week: "2027-01-04", isoWeek: 1, wildcard: "volume", workouts: 1, target: 2 });
  });

  it("in the week of a mid-week start date, only days from the start date count", () => {
    const s = snap(workoutsOn(["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"]));
    const r = runEngine(s, cfg({ startDate: "2026-12-09", weeklyTarget: 3 }), "2026-12-13");
    expect(weekly(r)).toEqual([]);
    expect(r.week?.workouts).toBe(2);
    expect(weekly(runEngine(s, cfg({ startDate: "2026-12-09", weeklyTarget: 2 }), "2026-12-13"))).toEqual(["weekly:2026-12-07:attendance@2026-12-10:300"]);
  });
});

describe("weekly: Seven for seven (300)", () => {
  it("clears on Sunday when all 7 dailies are cleared", () => {
    const r = runEngine(snap(daily("2026-12-07", 7)), cfg({ startDate: "2026-12-07" }), "2026-12-13");
    expect(weekly(r)).toEqual(["weekly:2026-12-07:seven_for_seven@2026-12-13:300"]);
  });

  it("isn't cleared with one daily missing", () => {
    const r = runEngine(snap(daily("2026-12-08", 6)), cfg({ startDate: "2026-12-07" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });

  it("can't clear in the week that holds a mid-week start date", () => {
    const r = runEngine(snap(daily("2026-12-07", 7)), cfg({ startDate: "2026-12-09" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
    expect(runEngine(snap([]), cfg({ startDate: "2026-12-09" }), "2026-12-09").week?.quests[1].available).toBe(false);
  });

  it("week rollover follows the user's time zone: 21:00 Sunday in Los Angeles is Monday in UTC", () => {
    const sessions = [...daily("2026-12-07", 6, eDaily, 20), session("2026-12-14T05:00:00Z", eDaily("2026-12-14T05:00:00Z"))];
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

  it("in the week of a mid-week start date, weigh-ins before it don't count", () => {
    const weighIns = ["2026-12-07", "2026-12-08", "2026-12-10"];
    expect(weekly(runEngine(snap([], weighIns), cfg({ startDate: "2026-12-09" }), "2026-12-13"))).toEqual([]);
    expect(weekly(runEngine(snap([], weighIns), cfg({ startDate: "2026-12-07" }), "2026-12-13"))).toEqual(["weekly:2026-12-07:know_your_body@2026-12-10:150"]);
  });
});

describe("weekly: Wildcard (200)", () => {
  it("rpe (week 50): every lifting session logged with RPE, settled once the week is over", () => {
    const s = [session(at("2026-12-08"), benchSets(3, at("2026-12-08"), 8)), ...daily("2026-12-09", 1)];
    const start = cfg({ startDate: "2026-12-07" });
    expect(weekly(runEngine(snap(s), start, "2026-12-13"))).toEqual([]);
    expect(weekly(runEngine(snap(s), start, "2026-12-14"))).toEqual(["weekly:2026-12-07:wildcard@2026-12-13:200"]);
  });

  it("rpe: one working set without RPE fails it; daily-quest sets don't matter", () => {
    const r = runEngine(snap([session(at("2026-12-08"), [...benchSets(2, at("2026-12-08"), 8), lift(EX.bench, 60, 8, at("2026-12-08"))])]), cfg({ startDate: "2026-12-07" }), "2026-12-14");
    expect(weekly(r)).toEqual([]);
  });

  it("rpe: a week without lifting sessions doesn't clear it", () => {
    expect(weekly(runEngine(snap(daily("2026-12-07", 2)), cfg({ startDate: "2026-12-07" }), "2026-12-14"))).toEqual([]);
  });

  it("extra (week 51): cleared by the first counted workout past the target; others don't help", () => {
    const r = runEngine(snap([
      ...workoutsOn(["2026-12-14", "2026-12-15"]),
      session(at("2026-12-16"), benchSets(3, at("2026-12-16"))), // 3 loaded sets: not a counted workout
      ...daily("2026-12-17", 1), // the daily quest alone: not a counted workout
      ...workoutsOn(["2026-12-18"]),
    ]), cfg({ startDate: "2026-12-14", weeklyTarget: 2 }), "2026-12-20");
    expect(weekly(r)).toEqual(["weekly:2026-12-14:attendance@2026-12-15:300", "weekly:2026-12-14:wildcard@2026-12-18:200"]);
  });

  it("extra: not available with a target of 7, so that week has no Clean sweep", () => {
    const r = runEngine(snap([...daily("2026-12-14", 7), ...workoutsOn(weekOf("2026-12-14"))], ["2026-12-14", "2026-12-15", "2026-12-16"]),
      cfg({ startDate: "2026-12-14", weeklyTarget: 7 }), "2026-12-20");
    expect(weekly(r)).toEqual([
      "weekly:2026-12-14:know_your_body@2026-12-16:150",
      "weekly:2026-12-14:attendance@2026-12-20:300",
      "weekly:2026-12-14:seven_for_seven@2026-12-20:300",
    ]);
    expect(quest(r, "wildcard")).toMatchObject({ available: false, clearedOn: null });
    expect(quest(r, "clean_sweep")).toMatchObject({ available: false, clearedOn: null });
  });

  it("record (week 52): any day with a new e1RM record, counted workout or not", () => {
    const r = runEngine(snap([
      session(at("2026-12-01"), [lift(EX.bench, 100, 5, at("2026-12-01"))]), // before the start date: history only
      session(at("2026-12-22"), [lift(EX.bench, 105, 5, at("2026-12-22"))]), // one set: not a counted workout
    ]), cfg({ startDate: "2026-12-21" }), "2026-12-23");
    expect(weekly(r)).toEqual(["weekly:2026-12-21:wildcard@2026-12-22:200"]);
  });

  it("record: compared by day, so the first day of an exercise never has one, however its sessions compare", () => {
    const ohp = (day: string, h: number, kg: number) => session(at(day, h), [lift(EX.ohp, kg, 5, at(day, h))]);
    const start = cfg({ startDate: "2026-12-21" });
    // The evening beats the morning, but both are the first day of overhead press.
    expect(weekly(runEngine(snap([ohp("2026-12-22", 8, 50), ohp("2026-12-22", 18, 55)]), start, "2026-12-27"))).toEqual([]);
    // Beating that day later is a record.
    expect(weekly(runEngine(snap([ohp("2026-12-22", 8, 50), ohp("2026-12-24", 18, 55)]), start, "2026-12-27")))
      .toEqual(["weekly:2026-12-21:wildcard@2026-12-24:200"]);
  });

  it("record: one on a paused day doesn't use the wildcard up, so a later one that week clears it", () => {
    const r = runEngine(snap([
      session(at("2026-12-01"), [lift(EX.bench, 100, 5, at("2026-12-01"))]),
      session(at("2026-12-22"), [lift(EX.bench, 105, 5, at("2026-12-22"))]), // paused day
      session(at("2026-12-24"), [lift(EX.bench, 110, 5, at("2026-12-24"))]),
    ]), cfg({ startDate: "2026-12-21", pauses: [{ start: "2026-12-22", end: "2026-12-22", declaredOn: "2026-12-21" }] }), "2026-12-25");
    expect(weekly(r)).toEqual(["weekly:2026-12-21:wildcard@2026-12-24:200"]);
  });

  it("record: one before a mid-week start date doesn't count", () => {
    const r = runEngine(snap([
      session(at("2026-12-01"), [lift(EX.bench, 100, 5, at("2026-12-01"))]),
      session(at("2026-12-22"), [lift(EX.bench, 105, 5, at("2026-12-22"))]),
    ]), cfg({ startDate: "2026-12-23" }), "2026-12-27");
    expect(weekly(r)).toEqual([]);
  });

  it("volume (week 53): +10% working sets vs the last 4 weeks' average, history before the start counts", () => {
    // 4 prior weeks × 10 sets → average 10, so 11 are needed.
    const prior = ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"].map(d => session(at(d), benchSets(10, at(d))));
    const start = cfg({ startDate: "2026-12-28" });
    const hit = runEngine(snap([...prior,
      session(at("2026-12-28"), benchSets(6, at("2026-12-28"))),
      session(at("2026-12-29"), benchSets(5, at("2026-12-29"))),
    ]), start, "2026-12-30");
    expect(weekly(hit)).toEqual(["weekly:2026-12-28:wildcard@2026-12-29:200"]);
    const miss = runEngine(snap([...prior, session(at("2026-12-28"), benchSets(10, at("2026-12-28")))]), start, "2027-01-03");
    expect(weekly(miss)).toEqual([]);
  });

  it("volume: no history to compare against means it can't clear", () => {
    const r = runEngine(snap([session(at("2026-12-28"), benchSets(10, at("2026-12-28")))]), cfg({ startDate: "2026-12-28" }), "2026-12-30");
    expect(weekly(r)).toEqual([]);
    expect(quest(r, "wildcard")?.available).toBe(false);
  });
});

describe("weekly: Clean sweep (+200)", () => {
  // Week 51: target 1, so the second counted workout clears the "extra" wildcard.
  const week51 = (weighIns: string[]) => runEngine(
    snap([...daily("2026-12-14", 7), workout(at("2026-12-14", 12)), workout(at("2026-12-15", 12))], weighIns),
    cfg({ startDate: "2026-12-14", weeklyTarget: 1 }), "2026-12-20",
  );

  it("clears when all four weekly quests are cleared, on the day the last one is", () => {
    expect(weekly(week51(["2026-12-14", "2026-12-15", "2026-12-16"]))).toEqual([
      "weekly:2026-12-14:attendance@2026-12-14:300",
      "weekly:2026-12-14:wildcard@2026-12-15:200",
      "weekly:2026-12-14:know_your_body@2026-12-16:150",
      "weekly:2026-12-14:seven_for_seven@2026-12-20:300",
      "weekly:2026-12-14:clean_sweep@2026-12-20:200",
    ]);
  });

  it("log lines name the quests as the screens do (R3)", () => {
    const reasons = week51(["2026-12-14", "2026-12-15", "2026-12-16"]).ledger.filter(e => e.kind === "weekly_cleared").map(e => e.reason);
    expect(reasons).toEqual([
      "Weekly quest cleared: Full attendance",
      "Weekly quest cleared: Wildcard (one extra workout)",
      "Weekly quest cleared: Know your body",
      "Weekly quest cleared: Seven for seven",
      "Weekly quest cleared: Clean sweep",
    ]);
  });

  it("needs all four: one missing (two weigh-ins) and there is no sweep", () => {
    const r = week51(["2026-12-14", "2026-12-15"]);
    expect(weekly(r).some(w => w.includes("clean_sweep"))).toBe(false);
    expect(weekly(r)).toHaveLength(3);
    expect(quest(r, "clean_sweep")).toMatchObject({ available: true, clearedOn: null });
  });
});

describe("daily streak bonus", () => {
  const streaks = (r: R) => r.ledger.filter(e => e.kind === "streak_bonus").map(e => `${e.day}:${e.xp}`);

  it("+200 at 7 days, +1000 at 30, then +1000 every 30 days", () => {
    expect([1, 6, 7, 8, 29, 30, 31, 59, 60, 90, 97].map(n => streakBonusXp(n))).toEqual([0, 0, 200, 0, 0, 1000, 0, 0, 1000, 1000, 0]);
  });

  it("awards on the day the streak reaches 7 and 30, keyed by the streak's first day", () => {
    const r = runEngine(snap(daily("2026-12-01", 30)), cfg(), "2026-12-30");
    expect(streaks(r)).toEqual(["2026-12-07:200", "2026-12-30:1000"]);
    expect(r.ledger.find(e => e.kind === "streak_bonus")?.key).toBe("streak:2026-12-01:7");
    expect(r.state.streak).toBe(30);
  });

  it("a missed daily breaks the streak", () => {
    // A doubled penalty quest, so the plain dailies of Dec 8 don't clear it and save the streak.
    const hard = { ...RULES, penalty: { ...RULES.penalty, dailyExtra: 1 } };
    const r = runEngine(snap([...daily("2026-12-01", 6), ...daily("2026-12-08", 7)]), cfg(), "2026-12-14", hard);
    expect(streaks(r)).toEqual(["2026-12-14:200"]);
    expect(r.ledger.find(e => e.kind === "streak_bonus")?.key).toBe("streak:2026-12-08:7");
  });

  it("today still open doesn't break it; the streak counts through yesterday", () => {
    expect(runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-04").state.streak).toBe(3);
    // M3: Dec 4 was missed, so Dec 5 has an open penalty quest that can still save the streak.
    expect(runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-05").state.streak).toBe(3);
    expect(runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-06").state.streak).toBe(0);
  });

  it("ledger keys stay unique across a long mixed history", () => {
    const r = runEngine(snap([
      ...daily("2026-11-01", 75),
      ...workoutsOn(["2026-12-07", "2026-12-08", "2026-12-10", "2026-12-12", "2026-12-15"]),
      session(at("2026-12-16", 18), [lift(EX.bench, 90, 5, at("2026-12-16", 18))], { cardio: [cardioBlock(30)] }),
    ], ["2026-12-01", "2026-12-02", "2026-12-03"]), cfg({ startDate: "2026-11-01" }), "2027-01-20");
    const keys = r.ledger.map(e => e.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const kind of ["workout_show_up", "cardio", "weekly_cleared", "week_short", "streak_bonus", "penalty_failed"]) {
      expect(r.ledger.some(e => e.kind === kind)).toBe(true);
    }
    // The weekly shortfall slows the climb, so level 10 and the rank D trial land on Dec 6. Iron's daily
    // starts at E's top row, so the same dailies keep clearing (60-day streak on Dec 30) until level 14
    // on Dec 31 asks for more squats. The last cleared day is Dec 31, so rank decays back to E on Jan 14.
    expect(r.ledger.filter(e => e.kind === "trial_cleared").map(e => e.day)).toEqual(["2026-12-06"]);
    expect(r.ledger.filter(e => e.kind === "rank_decay").map(e => e.day)).toEqual(["2027-01-14"]);
    expect(streaks(r)).toEqual(["2026-11-07:200", "2026-11-30:1000", "2026-12-30:1000"]);
  });
});
