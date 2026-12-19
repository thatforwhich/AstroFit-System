// SPEC §6: penalty quests, the weekly shortfall, the XP floor, rank decay and Comeback, and pause.
// December 2026: Tue 1 … Sun 6, Mon 7 … Sun 13, Mon 14 … Sun 20, Mon 21 … Sun 27, Mon 28 … Sun Jan 3.
import { describe, expect, it } from "vitest";
import { penaltyTargets, pausedDays, runEngine } from "../engine";
import { RULES, type Rules } from "../rules";
import { benchSets, cardioBlock, cfg, daily, eDaily, eDailyFull, rankDaily, session, snap, workout, workoutsOn } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const entries = (r: R, ...kinds: string[]) => r.ledger.filter(e => kinds.includes(e.kind)).map(e => `${e.kind}:${e.day}:${e.xp}`);
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
/** A session on `day` with the penalty-quest-sized E daily (1.5×). */
const penaltyDay = (day: string) => session(at(day), rankDaily(at(day), "E", 1.5));
const eDay = (day: string) => session(at(day), eDailyFull(at(day)));
const pause = (start: string, end: string, declaredOn = "2026-12-01") => ({ pauses: [{ start, end, declaredOn }] });

describe("penalty quest (SPEC §6.1)", () => {
  it("is the day's daily plus 50% of each target, rounded up", () => {
    expect(penaltyTargets(RULES.dailyTargets.E)).toMatchObject({ pushup: 15, situp: 15, squat: 23, plank: 45 });
    expect(penaltyTargets(RULES.dailyTargets.D)).toMatchObject({ pushup: 23, situp: 23, squat: 38, plank: 90 });
  });

  it("appears the day after a miss and is open until that day ends", () => {
    const r = runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-05");
    expect(r.penalty).toMatchObject({ day: "2026-12-05", missedDay: "2026-12-04", status: "open", targets: { pushup: 15, squat: 23, plank: 45 } });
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

describe("short of the weekly target (SPEC §6.2)", () => {
  // From Mon Dec 7 every daily is cleared. By the end of Sun Dec 20 that's 14 dailies (1400) + the 7-day
  // streak (200) + Seven for seven twice (600) = 2200, level 6 (from 1750): room for the full −400.
  // The week of Dec 7 holds the start date, so it never has a shortfall.
  const start = cfg({ startDate: "2026-12-07" });
  const dailies = daily("2026-12-07", 14);
  const short = (r: R) => r.ledger.filter(e => e.kind === "week_short").map(e => `${e.key}@${e.day}:${e.xp}`);

  it("costs 100 XP per counted workout short, on Sunday, keyed by the week's Monday", () => {
    const r = runEngine(snap([...dailies, ...workoutsOn(["2026-12-15", "2026-12-17"])]), start, "2026-12-21");
    expect(short(r)).toEqual(["week_short:2026-12-14@2026-12-20:-200"]);
    expect(r.ledger.find(e => e.kind === "week_short")?.reason).toBe("Weekly target missed: 2 of 4 workouts");
  });

  it("no counted workouts with the default target of 4: −400", () => {
    const r = runEngine(snap(dailies), start, "2026-12-21");
    expect(short(r)).toEqual(["week_short:2026-12-14@2026-12-20:-400"]);
    expect(r.state.totalXp).toBe(1800);
  });

  it("isn't applied while that Sunday is today", () => {
    const r = runEngine(snap(dailies), start, "2026-12-20");
    expect(short(r)).toEqual([]);
    expect(r.state.totalXp).toBe(2200);
    expect(r.week).toMatchObject({ week: "2026-12-14", workouts: 0, target: 4, shortfallExempt: false });
  });

  it("follows the configured target, and a met target costs nothing", () => {
    const s = snap([...dailies, ...workoutsOn(["2026-12-15", "2026-12-17"])]);
    const run = (weeklyTarget: number) => short(runEngine(s, cfg({ startDate: "2026-12-07", weeklyTarget }), "2026-12-21"));
    expect(run(1)).toEqual([]);
    expect(run(2)).toEqual([]);
    expect(run(3)).toEqual(["week_short:2026-12-14@2026-12-20:-100"]);
    expect(run(7)).toEqual(["week_short:2026-12-14@2026-12-20:-500"]);
  });

  it("only counted workouts reduce it: 3 loaded sets, cardio and the daily don't", () => {
    const r = runEngine(snap([
      ...dailies,
      session(at("2026-12-15", 18), benchSets(3, at("2026-12-15", 18))),
      session(at("2026-12-16", 18), [], { cardio: [cardioBlock(60)] }),
      workout(at("2026-12-17", 18)),
    ]), start, "2026-12-21");
    expect(short(r)).toEqual(["week_short:2026-12-14@2026-12-20:-300"]);
  });

  it("the week ends at Sunday 23:59 local: in Athens (UTC+2) a workout at 23:30 Sunday is in time, 00:30 Monday isn't", () => {
    const athens = cfg({ tz: "Europe/Athens", weeklyTarget: 1 });
    const withWorkoutAt = (iso: string) => runEngine(snap([...daily("2026-12-01", 12), workout(iso)]), athens, "2026-12-14");
    expect(short(withWorkoutAt("2026-12-13T21:30:00Z"))).toEqual([]);
    expect(short(withWorkoutAt("2026-12-13T22:30:00Z"))).toEqual(["week_short:2026-12-07@2026-12-13:-100"]);
  });

  it("across the year end, ISO week 53 is keyed by its Monday in December and charged on Sunday in January", () => {
    const r = runEngine(snap(daily("2026-12-21", 14)), cfg({ startDate: "2026-12-21" }), "2027-01-04");
    expect(short(r)).toEqual(["week_short:2026-12-28@2027-01-03:-400"]);
  });

  it("none for the week holding a mid-week start date; the next week is charged", () => {
    const r = runEngine(snap(daily("2026-12-09", 12)), cfg({ startDate: "2026-12-09" }), "2026-12-21");
    expect(short(r)).toEqual(["week_short:2026-12-14@2026-12-20:-400"]);
    expect(runEngine(snap([]), cfg({ startDate: "2026-12-09" }), "2026-12-10").week?.shortfallExempt).toBe(true);
  });

  it("none for a week with a paused day; the next week is charged", () => {
    const r = runEngine(snap(daily("2026-12-07", 21)), cfg({ startDate: "2026-12-07", ...pause("2026-12-17", "2026-12-17", "2026-12-07") }), "2026-12-28");
    expect(short(r)).toEqual(["week_short:2026-12-21@2026-12-27:-400"]);
    expect(runEngine(snap(dailies), cfg({ startDate: "2026-12-07", ...pause("2026-12-17", "2026-12-17", "2026-12-07") }), "2026-12-20").week?.shortfallExempt).toBe(true);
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

  it("applies to the weekly shortfall too", () => {
    // Dec 1–13: 13 dailies (1300) + the 7-day streak (200) + Seven for seven (300) = 1800, level 6 (from 1750).
    const r = runEngine(snap(daily("2026-12-01", 13)), cfg(), "2026-12-14");
    expect(entries(r, "week_short")).toEqual(["week_short:2026-12-13:-50"]);
    expect(r.ledger.find(e => e.kind === "week_short")?.reason).toBe("Weekly target missed: 0 of 4 workouts (XP floor: -400 → -50)");
    expect(r.state).toMatchObject({ totalXp: 1750, level: 6, xpIntoLevel: 0 });
  });
});

/** Every rank open from level 1, and the D trial needs a 1-day streak: one cleared daily makes rank D. */
const EASY_D: Rules = {
  ...RULES,
  rankLevels: { E: 1, D: 1, C: 1, B: 1, A: 1, S: 1 },
  trials: { ...RULES.trials, D: { streakDays: 1 } },
};
const ranked = (r: R) => r.ledger.filter(e => ["rank_up", "rank_down", "decay_warning", "rank_decay", "comeback"].includes(e.kind))
  .map(e => `${e.kind}:${e.day}${e.rank ? `:${e.rank}` : ""}`);

describe("rank decay (SPEC §6.4)", () => {
  // Rank D from Dec 1; with nothing after it, Dec 2 is the first inactive day.
  const rankD = () => session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"));
  const idle = ["rank_up:2026-12-01:D", "decay_warning:2026-12-08", "rank_decay:2026-12-15:E", "rank_down:2026-12-15:E"];

  it("warns on the 7th inactive day and drops a tier on the 14th", () => {
    const r = runEngine(snap([rankD()]), cfg(), "2026-12-16", EASY_D);
    expect(ranked(r)).toEqual(idle);
    expect(r.decay).toEqual({ inactiveDays: 14, tiers: 1, warning: true });
  });

  it("a counted workout alone makes a day active", () => {
    const r = runEngine(snap([rankD(), ...workoutsOn(["2026-12-07"])]), cfg(), "2026-12-20", EASY_D);
    expect(ranked(r)).toEqual(["rank_up:2026-12-01:D", "decay_warning:2026-12-14"]);
    expect(r.decay).toEqual({ inactiveDays: 12, tiers: 0, warning: true });
  });

  it("a lift day that doesn't count and a cardio-only day aren't active", () => {
    const r = runEngine(snap([
      rankD(), session(at("2026-12-07"), benchSets(3, at("2026-12-07"))), session(at("2026-12-08"), [], { cardio: [cardioBlock(45)] }),
    ]), cfg(), "2026-12-16", EASY_D);
    expect(ranked(r)).toEqual(idle);
  });

  it("a cleared penalty quest makes a day active", () => {
    // Dec 2 missed, Dec 3's penalty quest (rank D × 1.5) cleared: the count starts again on Dec 4.
    const r = runEngine(snap([rankD(), session(at("2026-12-03"), rankDaily(at("2026-12-03"), "D", 1.5))]), cfg(), "2026-12-18", EASY_D);
    expect(entries(r, "penalty_cleared")).toEqual(["penalty_cleared:2026-12-03:0"]);
    expect(ranked(r)).toEqual(["rank_up:2026-12-01:D", "decay_warning:2026-12-10", "rank_decay:2026-12-17:E", "rank_down:2026-12-17:E"]);
  });

  it("paused days are neither active nor inactive", () => {
    const r = runEngine(snap([rankD()]), cfg(pause("2026-12-05", "2026-12-14")), "2026-12-20", EASY_D);
    expect(r.decay.inactiveDays).toBe(8); // Dec 2–4 and Dec 15–19
    expect(ranked(r)).toEqual(["rank_up:2026-12-01:D", "decay_warning:2026-12-18"]);
  });
});

describe("Comeback (SPEC §6.4)", () => {
  // Rank D from Dec 1, decayed to E on Dec 15.
  const decayed = () => session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"));
  const idle = ["rank_up:2026-12-01:D", "decay_warning:2026-12-08", "rank_decay:2026-12-15:E", "rank_down:2026-12-15:E"];

  it("5 dailies and 2 counted workouts within 7 days remove the decay tiers", () => {
    const r = runEngine(snap([decayed(), ...daily("2026-12-21", 5), ...workoutsOn(["2026-12-21", "2026-12-24"])]), cfg(), "2026-12-26", EASY_D);
    expect(ranked(r)).toEqual([...idle, "comeback:2026-12-25", "rank_up:2026-12-25:D"]);
    expect(r.decay.tiers).toBe(0);
    expect(r.state.rank).toBe("D");
  });

  it("isn't reached with one counted workout; a second that doesn't count doesn't help", () => {
    const r = runEngine(snap([
      decayed(), ...daily("2026-12-21", 5), ...workoutsOn(["2026-12-21"]), session(at("2026-12-24", 18), benchSets(3, at("2026-12-24", 18))),
    ]), cfg(), "2026-12-26", EASY_D);
    expect(ranked(r)).toEqual(idle);
    expect(r.decay.tiers).toBe(1);
    expect(r.state.rank).toBe("E");
  });

  it("a workout on a paused day doesn't count toward it", () => {
    // Dailies on the 5 unpaused days Dec 21–26; Dec 24 is paused.
    const back = [decayed(), ...daily("2026-12-21", 3), ...daily("2026-12-25", 2)];
    const c = cfg(pause("2026-12-24", "2026-12-24"));
    expect(ranked(runEngine(snap([...back, ...workoutsOn(["2026-12-21", "2026-12-24"])]), c, "2026-12-27", EASY_D))).toEqual(idle);
    expect(ranked(runEngine(snap([...back, ...workoutsOn(["2026-12-21", "2026-12-25"])]), c, "2026-12-27", EASY_D)))
      .toEqual([...idle, "comeback:2026-12-26", "rank_up:2026-12-26:D"]);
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

  it("a workout on a paused day counts for nothing, and other XP on paused days is zeroed", () => {
    // Paused Mon Dec 7 – Wed Dec 9; workouts on Tue Dec 8 (paused) and Thu Dec 10; target 2.
    const r = runEngine(snap(workoutsOn(["2026-12-08", "2026-12-10"]), ["2026-12-07", "2026-12-08", "2026-12-09"]),
      cfg({ weeklyTarget: 2, ...pause("2026-12-07", "2026-12-09") }), "2026-12-14");
    // No workout quests on Dec 8, and no momentum from it on Dec 10 (×1: 40 for Show up).
    expect(entries(r, "workout_show_up", "workout_effort")).toEqual(["workout_show_up:2026-12-10:40", "workout_effort:2026-12-10:38"]);
    // One workout of two, but a week with paused days has no shortfall. Know your body cleared on a paused day: 0 XP.
    expect(entries(r, "weekly_cleared", "week_short")).toEqual(["weekly_cleared:2026-12-09:0"]);
    expect(r.ledger.find(e => e.kind === "weekly_cleared")?.reason).toMatch(/Know your body \(paused\)/);
  });

  it("today paused shows as paused, and today's workout doesn't count", () => {
    const r = runEngine(snap(workoutsOn(["2026-12-03"])), cfg(pause("2026-12-03", "2026-12-04")), "2026-12-03");
    expect(r.paused).toBe(true);
    expect(r.today.status).toBe("paused");
    expect(r.workout).toMatchObject({ loadedSets: 4, counts: false, xp: 0 });
    expect(r.week?.workouts).toBe(0);
  });
});
