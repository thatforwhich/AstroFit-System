// SPEC §6.4 rank decay and Comeback, §8 ranks and trials. December 2026: Tue 1, Mon 7, Mon 14, Mon 21, Mon 28, Thu 31.
import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import { RULES, type Rules } from "../rules";
import type { SnapshotSession } from "../snapshot";
import { attendanceByWeek, attendanceIn, attendanceRun, patternsImproved, rankForLevel, trialMet, type TrialContext } from "../trials";
import { patternMap, statsSum } from "../stats";
import { addDays } from "../../tz";
import { EX, EXERCISES, cardioBlock, cfg, daily, eDaily, lift, rankDaily, session, snap, workout, workoutsOn } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const entries = (r: R, ...kinds: string[]) => r.ledger.filter(e => kinds.includes(e.kind)).map(e => `${e.kind}:${e.day}${e.rank ? `:${e.rank}` : ""}`);
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
const trial = (r: R, rank: string) => r.trials.find(t => t.rank === rank)!;
/** The first `n` days of the week starting Monday `mon`. */
const weekDays = (mon: string, n: number) => Array.from({ length: n }, (_, i) => addDays(mon, i));

/** Every rank open from level 1, and the D trial needs a 1-day streak: one cleared daily makes rank D. */
const EASY_D: Rules = {
  ...RULES,
  rankLevels: { E: 1, D: 1, C: 1, B: 1, A: 1, S: 1 },
  trials: { ...RULES.trials, D: { streakDays: 1 } },
};
/** As EASY_D, and C needs 0 weeks of attendance: one cleared daily makes rank C. */
const EASY_C: Rules = { ...EASY_D, trials: { ...EASY_D.trials, C: { attendanceWeeks: 0 } } };

describe("rank decay (SPEC §6.4)", () => {
  // Rank D on Dec 1, then nothing else: Dec 2 is the first inactive day.
  const idle = (...more: SnapshotSession[]) => snap([session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D")), ...more]);

  it("warns on the 7th inactive day", () => {
    expect(entries(runEngine(idle(), cfg(), "2026-12-08", EASY_D), "decay_warning")).toEqual([]);
    const r = runEngine(idle(), cfg(), "2026-12-09", EASY_D);
    expect(entries(r, "decay_warning")).toEqual(["decay_warning:2026-12-08"]);
    expect(r.decay).toEqual({ inactiveDays: 7, tiers: 0, warning: true });
  });

  it("drops one tier after 14 full inactive days; today doesn't count until it ends", () => {
    const before = runEngine(idle(), cfg(), "2026-12-15", EASY_D);
    expect(before.state.rank).toBe("D");
    expect(before.decay.inactiveDays).toBe(13);

    const r = runEngine(idle(), cfg(), "2026-12-16", EASY_D);
    expect(entries(r, "rank_up", "rank_decay", "rank_down")).toEqual(["rank_up:2026-12-01:D", "rank_decay:2026-12-15:E", "rank_down:2026-12-15:E"]);
    expect(r.state.rank).toBe("E");
    expect(r.decay).toMatchObject({ tiers: 1, inactiveDays: 14 });
    // The next day's daily uses the decayed rank's targets.
    expect(r.today.rank).toBe("E");
  });

  it("drops another tier every further 14 days, down to E and no further", () => {
    const r = runEngine(idle(), cfg(), "2027-01-20", EASY_C);
    expect(entries(r, "rank_decay")).toEqual(["rank_decay:2026-12-15:D", "rank_decay:2026-12-29:E"]);
    expect(r.decay.tiers).toBe(2);
    expect(r.state.rank).toBe("E");
  });

  it("a counted workout alone makes a day active", () => {
    const r = runEngine(idle(workout(at("2026-12-07"))), cfg(), "2026-12-20", EASY_D);
    expect(entries(r, "decay_warning", "rank_decay")).toEqual(["decay_warning:2026-12-14"]);
    expect(r.state.rank).toBe("D");
  });

  it("a workout under 4 loaded sets, or cardio, doesn't make a day active", () => {
    const s = idle(workout(at("2026-12-07"), 3), session(at("2026-12-10"), [], { cardio: [cardioBlock(40)] }));
    const r = runEngine(s, cfg(), "2026-12-16", EASY_D);
    expect(entries(r, "decay_warning", "rank_decay")).toEqual(["decay_warning:2026-12-08", "rank_decay:2026-12-15:E"]);
    expect(r.state.rank).toBe("E");
  });

  it("paused days don't count toward decay", () => {
    const r = runEngine(idle(), cfg({ pauses: [{ start: "2026-12-05", end: "2026-12-14", declaredOn: "2026-12-01" }] }), "2026-12-20", EASY_D);
    expect(r.decay.inactiveDays).toBe(8); // Dec 2–4 and Dec 15–19
    expect(entries(r, "rank_decay")).toEqual([]);
  });
});

describe("Comeback (SPEC §6.4)", () => {
  const decayed = [session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"))]; // decays on Dec 15
  const lifted = (day: string, sets = 4) => workout(at(day, 18), sets);
  const back = (...s: SnapshotSession[]) => runEngine(snap([...decayed, ...s]), cfg(), "2026-12-26", EASY_D);

  it("5 dailies and 2 counted workouts within 7 days remove the decay tiers", () => {
    const r = back(...daily("2026-12-21", 5), lifted("2026-12-21"), lifted("2026-12-24"));
    expect(entries(r, "rank_decay", "comeback", "rank_down", "rank_up")).toEqual([
      "rank_up:2026-12-01:D", "rank_decay:2026-12-15:E", "rank_down:2026-12-15:E", "comeback:2026-12-25", "rank_up:2026-12-25:D",
    ]);
    expect(r.decay.tiers).toBe(0);
    expect(r.state.rank).toBe("D");
  });

  it("isn't reached with one counted workout; a second under 4 loaded sets doesn't count", () => {
    for (const extra of [[], [lifted("2026-12-24", 3)]]) {
      const r = back(...daily("2026-12-21", 5), lifted("2026-12-21"), ...extra);
      expect(entries(r, "comeback")).toEqual([]);
      expect(r.state.rank).toBe("E");
    }
  });

  it("needs both within the same 7 days", () => {
    // Dec 17's workout is outside every 7-day span that holds 5 dailies (Dec 21–25).
    const r = back(...daily("2026-12-21", 5), lifted("2026-12-17"), lifted("2026-12-21"));
    expect(entries(r, "comeback")).toEqual([]);
    expect(r.decay.tiers).toBe(1);
  });
});

describe("ranks (SPEC §8)", () => {
  it("each rank needs its level", () => {
    expect([1, 9, 10, 24, 25, 44, 45, 69, 70, 99, 100].map(l => rankForLevel(l, RULES))).toEqual(["E", "E", "D", "D", "C", "C", "B", "B", "A", "A", "S"]);
  });

  it("rank is the lower of level rank and trial rank; trials open at their level and in order", () => {
    const big = { ...RULES, dailyClearXp: 20000 };
    const r = runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-03", big);
    expect(r.state.level).toBeGreaterThanOrEqual(25);
    expect(r.state.rank).toBe("E");
    expect(r.trials.map(t => `${t.rank}:${t.status}`)).toEqual(["D:open", "C:locked", "B:locked", "A:locked", "S:locked"]);
    // SPEC §3: past level 10 without the Iron trial, the daily waits at Iron's row.
    expect(r.today.targets).toEqual(RULES.dailyTargets.D);

    // A 14-day streak clears the D trial; C's level is reached too, so its trial opens.
    const r2 = runEngine(snap(daily("2026-12-01", 14)), cfg(), "2026-12-15", big);
    expect(entries(r2, "trial_cleared", "rank_up")).toEqual(["trial_cleared:2026-12-14:D", "rank_up:2026-12-14:D"]);
    expect(r2.trials.map(t => `${t.rank}:${t.status}`)).toEqual(["D:cleared", "C:open", "B:locked", "A:locked", "S:locked"]);
    expect(r2.today).toMatchObject({ rank: "D", targets: { pushup: 25, situp: 25, squat: 35, plank: 75 } }); // waits at Steel's row
  });

  it("a trial met before its level clears on the day the level arrives", () => {
    // The 14-day streak is there on Dec 14; level 10 comes later. A weekly target of 1, met every week, keeps shortfalls out.
    const s = [...daily("2026-12-01", 31), ...workoutsOn(["2026-12-02", "2026-12-09", "2026-12-16", "2026-12-23", "2026-12-30"])];
    const r = runEngine(snap(s), cfg({ weeklyTarget: 1 }), "2026-12-31");
    const lvl10 = r.ledger.find(e => e.kind === "level_up" && e.level === 10)!;
    expect(lvl10.day > "2026-12-14").toBe(true);
    expect(entries(r, "trial_cleared")).toEqual([`trial_cleared:${lvl10.day}:D`]);
  });

  it("the S-rank daily needs a weighted variant", () => {
    const sRules: Rules = { ...RULES, dailyTargets: { ...RULES.dailyTargets, E: { ...RULES.dailyTargets.E, weightedVariant: true } } };
    const plain = runEngine(snap(daily("2026-12-01", 1)), cfg(), "2026-12-01", sRules);
    expect(plain.today.status).toBe("open");

    const weighted = (a: string) => [...eDaily(a), lift(EX.pushup, 10, 5, a)];
    expect(runEngine(snap(daily("2026-12-01", 1, weighted)), cfg(), "2026-12-01", sRules).today.status).toBe("cleared");
    // Config can name which exercises count as the variant.
    expect(runEngine(snap(daily("2026-12-01", 1, weighted)), cfg({ weightedVariant: [EX.squat] }), "2026-12-01", sRules).today.status).toBe("open");
  });
});

describe("Full attendance by week (SPEC §8)", () => {
  it("is each week's target-th counted workout, or null below the target; weeks without one are absent", () => {
    // Weeks of Nov 30 (3 workouts), Dec 7 (1) and Dec 14 (2), given out of order.
    const counted = ["2026-12-16", "2026-12-03", "2026-12-01", "2026-12-08", "2026-12-04", "2026-12-14"];
    expect(Object.fromEntries(attendanceByWeek(counted, 1))).toEqual({ "2026-11-30": "2026-12-01", "2026-12-07": "2026-12-08", "2026-12-14": "2026-12-14" });
    expect(Object.fromEntries(attendanceByWeek(counted, 2))).toEqual({ "2026-11-30": "2026-12-03", "2026-12-07": null, "2026-12-14": "2026-12-16" });
    expect(Object.fromEntries(attendanceByWeek(new Set(counted), 3))).toEqual({ "2026-11-30": "2026-12-04", "2026-12-07": null, "2026-12-14": null });
    expect(attendanceByWeek([], 4).size).toBe(0);
  });

  it("weeks run Monday to Sunday", () => {
    expect(Object.fromEntries(attendanceByWeek(["2026-12-13", "2026-12-14"], 1))).toEqual({ "2026-12-07": "2026-12-13", "2026-12-14": "2026-12-14" });
  });

  it("runs and counts see a week only once it is met, by that day", () => {
    // Target 2: Nov 16 and Nov 23 met, Nov 30 empty, Dec 7 short, Dec 14 met on Wed Dec 16.
    const weeks = attendanceByWeek(["2026-11-17", "2026-11-18", "2026-11-24", "2026-11-25", "2026-12-08", "2026-12-15", "2026-12-16"], 2);
    expect(attendanceRun(weeks, "2026-11-29")).toBe(2);
    expect(attendanceRun(weeks, "2026-11-30")).toBe(2); // a new week isn't a miss until it ends
    expect(attendanceRun(weeks, "2026-12-15")).toBe(0);
    expect(attendanceRun(weeks, "2026-12-16")).toBe(1);
    expect(attendanceIn(weeks, "2026-12-15", 5)).toBe(2);
    expect(attendanceIn(weeks, "2026-12-16", 5)).toBe(3);
  });
});

describe("trials (SPEC §8)", () => {
  const ctx = (o: Partial<TrialContext>): TrialContext => ({
    day: "2026-12-31", streak: 0, attendance: new Map(), reachedC: null, sessions: [], patternOf: patternMap(snap([])),
    daysWithoutTier: 0, stats: () => ({ STR: 0, VIT: 0, END: 0, INT: 0, SEN: 0 }), ...o,
  });

  it("D: a 14-day streak", () => {
    expect(trialMet("D", ctx({ streak: 13 }), RULES)).toBe(false);
    expect(trialMet("D", ctx({ streak: 14 }), RULES)).toBe(true);
  });

  it("C: 4 weeks in a row at the weekly target", () => {
    // Tuesday and Wednesday workouts in the weeks of Dec 7, 14, 21 and 28.
    const four = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].flatMap(w => [addDays(w, 1), addDays(w, 2)]);
    const c = (counted: string[], target: number, day = "2026-12-31") => trialMet("C", ctx({ day, attendance: attendanceByWeek(counted, target) }), RULES);
    expect(c(four, 1)).toBe(true);
    expect(c(four, 2)).toBe(true);
    expect(c(four, 3)).toBe(false);
    // This week counts once its target is met (Wed Dec 30), not before.
    expect(c(four, 2, "2026-12-29")).toBe(false);
    expect(c(four, 2, "2026-12-30")).toBe(true);
    // A week below the target breaks the run.
    expect(c(four.filter(d => d !== "2026-12-16"), 2)).toBe(false);
  });

  it("B: e1RM +10% on 3 patterns vs the bests when rank C was reached", () => {
    const s = (day: string, sets: ReturnType<typeof lift>[]) => ({ s: session(at(day), sets), day });
    const before = s("2026-11-01", [lift(EX.bench, 100, 1, null), lift(EX.barbellSquat, 100, 1, null), lift(EX.deadlift, 100, 1, null), lift(EX.row, 100, 1, null)]);
    const after = (w: number) => s("2026-12-20", [lift(EX.bench, 110, 1, null), lift(EX.barbellSquat, 110, 1, null), lift(EX.deadlift, w, 1, null), lift(EX.row, 105, 1, null)]);
    const base = { reachedC: "2026-11-15", patternOf: patternMap(snap([])) };
    expect(patternsImproved(ctx({ ...base, sessions: [before, after(110)] }), RULES)).toBe(3);
    expect(trialMet("B", ctx({ ...base, sessions: [before, after(110)] }), RULES)).toBe(true);
    expect(trialMet("B", ctx({ ...base, sessions: [before, after(109)] }), RULES)).toBe(false);
    // Lifts done on or before the day rank C was reached are the baseline, not progress.
    expect(trialMet("B", ctx({ ...base, reachedC: "2026-12-20", sessions: [before, after(110)] }), RULES)).toBe(false);
    expect(trialMet("B", ctx({ sessions: [before, after(110)], patternOf: base.patternOf }), RULES)).toBe(false);
  });

  it("A: the weekly target in 10 of the 12 weeks ending this week, and the stat total", () => {
    // Target 2, met on Tuesdays, in the 12 weeks from Oct 12 to Dec 28; the weeks of Dec 7 and Nov 9 fall short.
    const counted: string[] = [];
    for (let i = 0; i < 12; i++) {
      const mon = addDays("2026-12-28", -7 * i);
      counted.push(...(i === 3 || i === 7 ? [mon] : weekDays(mon, 2)));
    }
    const strong = () => ({ STR: 70, VIT: 70, END: 70, INT: 70, SEN: 70 });
    expect(statsSum(strong())).toBe(RULES.trials.A.statsSum);
    const a = (day: string, list = counted, stats = strong) => trialMet("A", ctx({ day, attendance: attendanceByWeek(list, 2), stats }), RULES);
    expect(a("2026-12-29")).toBe(true);
    // This week counts once met (Tue Dec 29): on Monday it is 9 of 12.
    expect(a("2026-12-28")).toBe(false);
    // The stats must total the threshold.
    expect(a("2026-12-29", counted, () => ({ ...strong(), SEN: 69 }))).toBe(false);
    // A third short week fails it; a met week 13 weeks back doesn't make up for it.
    expect(a("2026-12-29", counted.filter(d => d !== "2026-12-15").concat(weekDays("2026-10-05", 2)))).toBe(false);
    // With a target of 1 every week counts.
    expect(trialMet("A", ctx({ day: "2026-12-28", attendance: attendanceByWeek(counted, 1), stats: strong }), RULES)).toBe(true);
  });

  it("S: 182 days without a decay tier, and every stat at 70+", () => {
    const strong = () => ({ STR: 70, VIT: 90, END: 80, INT: 70, SEN: 75 });
    expect(trialMet("S", ctx({ daysWithoutTier: 182, stats: strong }), RULES)).toBe(true);
    expect(trialMet("S", ctx({ daysWithoutTier: 181, stats: strong }), RULES)).toBe(false);
    expect(trialMet("S", ctx({ daysWithoutTier: 200, stats: () => ({ ...strong(), INT: 69 }) }), RULES)).toBe(false);
  });

  it("fixtures carry movement patterns for STR and the B trial", () => {
    expect([...patternMap(snap([])).values()].sort()).toEqual(["h_pull", "h_push", "hinge", "squat", "v_push"]);
    expect(EXERCISES.length).toBeGreaterThan(0);
  });
});

describe("trial C in the engine (SPEC §8)", () => {
  // EASY_D: the daily on Dec 1 clears the D trial, so C's trial is open from then on.
  const run = (days: string[], today: string, over: Parameters<typeof cfg>[0] = {}) =>
    runEngine(snap([...daily("2026-12-01", 1), ...workoutsOn(days.filter(d => d <= today))]), cfg(over), today, EASY_D);
  // Two workouts a week (Wed and Fri, then Tue and Thu) in the weeks of Nov 30, Dec 7, 14 and 21.
  const twice = ["2026-12-02", "2026-12-04", "2026-12-08", "2026-12-10", "2026-12-15", "2026-12-17", "2026-12-22", "2026-12-24"];

  it("clears on the day the 4th week in a row meets the configured weekly target", () => {
    const r = run(twice, "2026-12-26", { weeklyTarget: 2 });
    expect(entries(r, "trial_cleared", "rank_up")).toEqual(["trial_cleared:2026-12-01:D", "rank_up:2026-12-01:D", "trial_cleared:2026-12-24:C", "rank_up:2026-12-24:C"]);
    expect(r.state.rank).toBe("C");
    // The same weeks fall short of the default target of 4.
    expect(trial(run(twice, "2026-12-26"), "C")).toMatchObject({ status: "open", clearedOn: null });
  });

  it("with a target of 4, the current week counts once its 4th workout is in", () => {
    const days = ["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].flatMap(w => weekDays(w, 4)); // Mon–Thu
    expect(trial(run(days, "2026-12-30"), "C")).toMatchObject({ status: "open", clearedOn: null });
    expect(trial(run(days, "2026-12-31"), "C")).toMatchObject({ status: "cleared", clearedOn: "2026-12-31" });
  });

  it("a week below the target breaks the run", () => {
    const days = [...weekDays("2026-12-07", 4), ...weekDays("2026-12-14", 3), ...weekDays("2026-12-21", 4), ...weekDays("2026-12-28", 4)];
    expect(trial(run(days, "2026-12-31"), "C").status).toBe("open");
  });

  it("a paused week breaks it too: workouts on paused days count for nothing", () => {
    const days = [...twice, "2026-12-29", "2026-12-30"];
    const pauses = [{ start: "2026-12-14", end: "2026-12-20", declaredOn: "2026-12-01" }];
    // Without the pause the weeks of Nov 30 to Dec 21 clear it on Dec 24.
    expect(trial(run(days, "2026-12-31", { weeklyTarget: 2 }), "C").clearedOn).toBe("2026-12-24");
    // Paused, the week of Dec 14 has no counted workout, and the run since is only 2 weeks.
    expect(trial(run(days, "2026-12-31", { weeklyTarget: 2, pauses }), "C")).toMatchObject({ status: "open", clearedOn: null });
  });

  it("uses local weeks: a Sunday-night workout belongs to that Sunday's week", () => {
    // Monday 03:00 UTC is Sunday 22:00 in New York (UTC−5).
    const s = snap([...daily("2026-12-01", 1), ...["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].map(d => workout(`${d}T03:00:00Z`))]);
    const ny = runEngine(s, cfg({ tz: "America/New_York", weeklyTarget: 1 }), "2026-12-28", EASY_D);
    expect(trial(ny, "C")).toMatchObject({ status: "cleared", clearedOn: "2026-12-27" }); // weeks of Nov 30 to Dec 21
    const utc = runEngine(s, cfg({ weeklyTarget: 1 }), "2026-12-28", EASY_D);
    expect(trial(utc, "C")).toMatchObject({ status: "cleared", clearedOn: "2026-12-28" }); // weeks of Dec 7 to Dec 28
  });
});

describe("ledger reasons name ranks (SPEC §8: the screen shows names, never letters)", () => {
  const LETTER = /\brank [EDCBAS]\b|: [EDCBAS]$|\([EDCBAS]\)/;

  it("names the rank in daily, trial, rank-up, decay and rank-down reasons", () => {
    // Rank Iron on Dec 1 (EASY_D), then nothing: decays back to Ash on Dec 15.
    const r = runEngine(snap([session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"))]), cfg(), "2026-12-16", EASY_D);
    const reasons = (kind: string) => r.ledger.filter(e => e.kind === kind).map(e => e.reason);
    expect(reasons("daily_cleared")).toEqual(["Daily quest cleared (Ash)"]); // judged at the day's starting rank
    expect(reasons("trial_cleared")).toEqual(["Trial cleared: Iron"]);
    expect(reasons("rank_up")).toEqual(["Rank up: Iron"]);
    expect(reasons("daily_missed")[0]).toBe("Daily quest not cleared (Iron)");
    expect(reasons("rank_decay")).toEqual(["14 inactive days: rank decays to Ash"]);
    expect(reasons("rank_down")).toEqual(["Rank down: Ash"]);
    for (const e of r.ledger) expect(e.reason, e.key).not.toMatch(LETTER);
    // The letters stay in code: the entries still carry them.
    expect(r.ledger.filter(e => e.rank).map(e => `${e.kind}:${e.rank}`)).toEqual(["trial_cleared:D", "rank_up:D", "rank_decay:E", "rank_down:E"]);
  });

  it("names the rank in the trial texts too", () => {
    const r = runEngine(snap([]), cfg(), "2026-12-02");
    expect(r.trials.find(t => t.rank === "B")!.text).toBe("e1RM +10% on 3 movement patterns since reaching Steel");
    for (const t of r.trials) expect(t.text).not.toMatch(/\brank [EDCBAS]\b/);
  });
});
