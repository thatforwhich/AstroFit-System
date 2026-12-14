// SPEC §6.4 rank decay and Comeback, §8 ranks and trials. December 2026: Tue 1, Mon 7, Mon 14, Mon 21.
import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import { RULES, type Rules } from "../rules";
import { attendanceByWeek, attendanceIn, attendanceRun, patternsImproved, rankForLevel, trialMet, type TrialContext } from "../trials";
import { patternMap } from "../stats";
import { EX, EXERCISES, benchSets, cfg, daily, eDaily, lift, program, rankDaily, session, snap } from "./fixtures";
import type { PlanOutcome } from "../plan";

type R = ReturnType<typeof runEngine>;
const entries = (r: R, ...kinds: string[]) => r.ledger.filter(e => kinds.includes(e.kind)).map(e => `${e.kind}:${e.day}${e.rank ? `:${e.rank}` : ""}`);
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;

/** Every rank open from level 1, and the D trial needs a 1-day streak: one cleared daily makes rank D. */
const EASY_D: Rules = {
  ...RULES,
  rankLevels: { E: 1, D: 1, C: 1, B: 1, A: 1, S: 1 },
  trials: { ...RULES.trials, D: { streakDays: 1 } },
};
/** As EASY_D, and C needs 0 weeks of attendance: one cleared daily makes rank C. */
const EASY_C: Rules = { ...EASY_D, trials: { ...EASY_D.trials, C: { attendanceWeeks: 0 } } };

describe("rank decay (SPEC §6.4)", () => {
  // Rank D on Dec 1, then nothing: Dec 2 is the first inactive day.
  const idle = () => snap([session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"))]);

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
    const r = runEngine(snap([session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"))]), cfg(), "2027-01-20", EASY_C);
    expect(entries(r, "rank_decay")).toEqual(["rank_decay:2026-12-15:D", "rank_decay:2026-12-29:E"]);
    expect(r.decay.tiers).toBe(2);
    expect(r.state.rank).toBe("E");
  });

  it("a planned session alone makes a day active", () => {
    const s = [session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D")), session(at("2026-12-07"), benchSets(3, at("2026-12-07")), { routineId: 10 })];
    const r = runEngine(snap(s, [], { activeProgram: program([[1, 10]]) }), cfg(), "2026-12-20", EASY_D);
    expect(entries(r, "decay_warning", "rank_decay")).toEqual(["decay_warning:2026-12-14"]);
    expect(r.state.rank).toBe("D");
  });

  it("paused days don't count toward decay", () => {
    const r = runEngine(idle(), cfg({ pauses: [{ start: "2026-12-05", end: "2026-12-14", declaredOn: "2026-12-01" }] }), "2026-12-20", EASY_D);
    expect(r.decay.inactiveDays).toBe(8); // Dec 2–4 and Dec 15–19
    expect(entries(r, "rank_decay")).toEqual([]);
  });
});

describe("Comeback (SPEC §6.4)", () => {
  const MON_THU = program([[1, 10], [4, 10]]);
  const decayed = [session(at("2026-12-01"), rankDaily(at("2026-12-01"), "D"))]; // decays on Dec 15
  const workout = (day: string) => session(at(day, 18), benchSets(3, at(day, 18)), { routineId: 10 });

  it("5 dailies and 2 planned sessions within 7 days remove the decay tiers", () => {
    const back = [...daily("2026-12-21", 5), workout("2026-12-21"), workout("2026-12-24")];
    const r = runEngine(snap([...decayed, ...back], [], { activeProgram: MON_THU }), cfg(), "2026-12-26", EASY_D);
    expect(entries(r, "rank_decay", "comeback", "rank_down", "rank_up")).toEqual([
      "rank_up:2026-12-01:D", "rank_decay:2026-12-15:E", "rank_down:2026-12-15:E", "comeback:2026-12-25", "rank_up:2026-12-25:D",
    ]);
    expect(r.decay.tiers).toBe(0);
    expect(r.state.rank).toBe("D");
  });

  it("isn't reached with only one planned session", () => {
    const back = [...daily("2026-12-21", 5), workout("2026-12-21")];
    const r = runEngine(snap([...decayed, ...back], [], { activeProgram: MON_THU }), cfg(), "2026-12-26", EASY_D);
    expect(entries(r, "comeback")).toEqual([]);
    expect(r.state.rank).toBe("E");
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

    // A 14-day streak clears the D trial; C's level is reached too, so its trial opens.
    const r2 = runEngine(snap(daily("2026-12-01", 14)), cfg(), "2026-12-15", big);
    expect(entries(r2, "trial_cleared", "rank_up")).toEqual(["trial_cleared:2026-12-14:D", "rank_up:2026-12-14:D"]);
    expect(r2.trials.map(t => `${t.rank}:${t.status}`)).toEqual(["D:cleared", "C:open", "B:locked", "A:locked", "S:locked"]);
    expect(r2.today).toMatchObject({ rank: "D", targets: { pushup: 40, situp: 40, squat: 50, plank: 90 } });
  });

  it("a trial met before its level clears on the day the level arrives", () => {
    const r = runEngine(snap(daily("2026-12-01", 31)), cfg(), "2026-12-31");
    const lvl10 = r.ledger.find(e => e.kind === "level_up" && e.level === 10)!;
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

describe("trials (SPEC §8)", () => {
  const outcome = (day: string, doneOn: string | null): PlanOutcome =>
    ({ day, routineId: 10, routineName: "Push Day", prescribedSets: 3, sessionId: doneOn ? 1 : null, doneOn, madeUp: false });

  it("Full attendance by week, consecutive runs and counts in a span", () => {
    const weeks = attendanceByWeek([
      outcome("2026-11-16", "2026-11-16"), outcome("2026-11-23", "2026-11-23"), outcome("2026-11-26", "2026-11-26"),
      outcome("2026-11-30", null),
      outcome("2026-12-07", "2026-12-07"), outcome("2026-12-14", "2026-12-15"),
    ]);
    expect(weeks.get("2026-11-23")).toBe("2026-11-26");
    expect(weeks.get("2026-11-30")).toBeNull();
    expect(attendanceRun(weeks, "2026-12-14")).toBe(1); // this week clears only on its make-up day
    expect(attendanceRun(weeks, "2026-12-15")).toBe(2);
    expect(attendanceRun(weeks, "2026-11-29")).toBe(2);
    expect(attendanceIn(weeks, "2026-12-15", 5)).toBe(4);
  });

  const ctx = (o: Partial<TrialContext>): TrialContext => ({
    day: "2026-12-31", streak: 0, attendance: new Map(), reachedC: null, sessions: [], patternOf: patternMap(snap([])),
    daysWithoutTier: 0, stats: () => ({ STR: 0, VIT: 0, END: 0, INT: 0, SEN: 0 }), ...o,
  });

  it("D: a 14-day streak", () => {
    expect(trialMet("D", ctx({ streak: 13 }), RULES)).toBe(false);
    expect(trialMet("D", ctx({ streak: 14 }), RULES)).toBe(true);
  });

  it("C: 4 weeks in a row of Full attendance", () => {
    const four = new Map(["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"].map(w => [w, w] as [string, string]));
    expect(trialMet("C", ctx({ attendance: four }), RULES)).toBe(true);
    four.set("2026-12-14", null as unknown as string);
    expect(trialMet("C", ctx({ attendance: four }), RULES)).toBe(false);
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

  it("A: Full attendance in 10 of the last 12 weeks, and the stat total", () => {
    const weeks = new Map<string, string | null>();
    for (let i = 0; i < 12; i++) {
      const d = new Date(Date.UTC(2026, 11, 28 - 7 * i)).toISOString().slice(0, 10);
      weeks.set(d, i < 10 ? d : null);
    }
    const strong = () => ({ STR: 70, VIT: 70, END: 70, INT: 70, SEN: 70 });
    expect(trialMet("A", ctx({ attendance: weeks, stats: strong }), RULES)).toBe(true);
    expect(trialMet("A", ctx({ attendance: weeks, stats: () => ({ ...strong(), SEN: 69 }) }), RULES)).toBe(false);
    weeks.set("2026-12-28", null);
    expect(trialMet("A", ctx({ attendance: weeks, stats: strong }), RULES)).toBe(false);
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
