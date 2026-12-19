// SPEC §9: derived stats over a rolling 8-week window, 0–100.
// December 2026: Mon 7, Mon 14, Mon 21, Mon 28, Thu 31. A window ending Dec 31 starts Fri Nov 6.
import { describe, expect, it } from "vitest";
import { dailyTotalsByDay, resolveDailyMapping, runEngine } from "../engine";
import { liftHistory } from "../lifts";
import { DAILY_PARTS, RULES, type DailyTargets, type Rank } from "../rules";
import type { Snapshot } from "../snapshot";
import { statsCalculator, statsSum, type StatsProgress } from "../stats";
import { addDays } from "../../tz";
import { EX, cfg, daily, lift, session, snap, workout, workoutsOn } from "./fixtures";

const DAY = "2026-12-31";
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
/** Every day from `from` to `to`, inclusive. */
const span = (from: string, to: string) => {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};
/** The first `n` days of the week starting Monday `mon`. */
const weekDays = (mon: string, n: number) => span(mon, addDays(mon, n - 1));

type Opts = { counted?: string[]; target?: number; progress?: Partial<StatsProgress>; startDate?: string };

function calc(s: Snapshot, o: Opts = {}) {
  const mapping = resolveDailyMapping(s.exercises);
  const fn = statsCalculator({
    snapshot: s, tz: "UTC", startDate: o.startDate ?? "2026-11-01", counted: new Set(o.counted ?? []), target: o.target ?? 4,
    totalsByDay: dailyTotalsByDay(s, mapping, "UTC"), dailyExercises: new Set(DAILY_PARTS.flatMap(p => mapping[p])),
    history: liftHistory(s), rules: RULES,
  });
  return fn(DAY, { dailyCleared: new Set(), paused: new Set(), rankOn: new Map<string, Rank>(), targetsOn: new Map<string, DailyTargets>(), ...o.progress });
}

describe("STR", () => {
  const bw = ["2026-12-01"]; // 80 kg
  const lifts = (...sets: ReturnType<typeof lift>[]) => snap([session(at("2026-12-20"), sets)], bw);

  it("is best e1RM per pattern ÷ latest body weight against each pattern's standard, averaged over the patterns trained", () => {
    // Bench 120 at 80 kg = 1.5×, the h_push standard. The five patterns not trained don't count.
    expect(calc(lifts(lift(EX.bench, 120, 1, null))).STR).toBe(100);
    // A weak second pattern lowers it: squat 80 = 1.0×, half the 2.0× standard.
    expect(calc(lifts(lift(EX.bench, 120, 1, null), lift(EX.barbellSquat, 80, 1, null))).STR).toBe(75);
    // Above the standard caps at 100 for that pattern, inside the average too.
    expect(calc(lifts(lift(EX.bench, 300, 1, null), lift(EX.barbellSquat, 80, 1, null))).STR).toBe(75);
    // The best set by e1RM: 75 × 10 (e1RM 100) beats 90 × 1. 100 at 80 kg = 1.25× of 1.5×.
    expect(calc(lifts(lift(EX.bench, 90, 1, null), lift(EX.bench, 75, 10, null))).STR).toBe(83);
  });

  it("uses the latest body weight on or before the day", () => {
    const entries = [{ id: 1, date: "2026-12-01", weightKg: 80 }, { id: 2, date: "2026-12-10", weightKg: 100 }, { id: 3, date: "2027-01-05", weightKg: 60 }];
    // Bench 120 at 100 kg = 1.2×, 80% of the standard.
    expect(calc(snap([session(at("2026-12-20"), [lift(EX.bench, 120, 1, null)])], [], { bodyEntries: entries })).STR).toBe(80);
  });

  it("an untrained pattern changes nothing", () => {
    const bench = session(at("2026-12-20"), [lift(EX.bench, 120, 1, null)]);
    // Bodyweight work has no STR pattern.
    expect(calc(snap([bench, ...daily("2026-12-21", 3)], bw)).STR).toBe(100);
    // A pattern trained only before the window isn't trained in it.
    expect(calc(snap([session(at("2026-11-01"), [lift(EX.deadlift, 50, 1, null)]), bench], bw)).STR).toBe(100);
    // Sets without a load have no e1RM, so they don't train a pattern.
    expect(calc(snap([bench, session(at("2026-12-22"), [lift(EX.barbellSquat, 0, 10, null)])], bw)).STR).toBe(100);
  });

  it("is 0 with no pattern trained in the window, or without a body weight", () => {
    expect(calc(snap([], bw)).STR).toBe(0);
    expect(calc(snap(daily("2026-12-21", 3), bw)).STR).toBe(0);
    expect(calc(snap([session(at("2026-12-20"), [lift(EX.bench, 120, 1, null)])])).STR).toBe(0);
  });

  it("ignores warm-ups, unfinished sessions and sessions outside the window", () => {
    const s = snap([
      session(at("2026-11-05"), [lift(EX.bench, 120, 1, null)]), // 56 days before Dec 31: just outside
      session(at("2026-12-20"), [lift(EX.bench, 120, 1, null, { kind: "warmup" })]),
      session(at("2026-12-21"), [lift(EX.bench, 120, 1, null)], { endedAt: null }),
    ], bw);
    expect(calc(s).STR).toBe(0);
    // The window's first day counts: bench 60 = 0.75×, half the standard. The warm-up doesn't raise it.
    expect(calc(snap([session(at("2026-11-06"), [lift(EX.bench, 60, 1, null)]), ...s.sessions], bw)).STR).toBe(50);
  });
});

describe("VIT", () => {
  // Start Sun Dec 20: the week of Dec 14 holds the start date, Dec 21–27 is the one finished week,
  // and Dec 28–31 is the current week. No dailies cleared makes VIT half the weekly share.
  const start = "2026-12-20";
  const allDailies = { dailyCleared: new Set(span(start, "2026-12-30")) }; // today, Dec 31, is still open

  it("averages the weekly-target share and the share of dailies cleared", () => {
    // 2 of 4 in the finished week scores 0.5.
    expect(calc(snap([]), { startDate: start, counted: ["2026-12-22", "2026-12-24"] }).VIT).toBe(25);
    expect(calc(snap([]), { startDate: start, counted: ["2026-12-22", "2026-12-24"], progress: allDailies }).VIT).toBe(75);
    // A finished week with no workouts scores 0.
    expect(calc(snap([]), { startDate: start, progress: allDailies }).VIT).toBe(50);
    // With a target of 2 the same week is met, and a third workout doesn't score above 1.
    expect(calc(snap([]), { startDate: start, target: 2, counted: ["2026-12-22", "2026-12-24", "2026-12-26"] }).VIT).toBe(50);
  });

  it("the current week counts only once its target is met", () => {
    // Start Sun Dec 13: finished weeks Dec 14 (4 of 4) and Dec 21 (none).
    const o = { startDate: "2026-12-13", counted: weekDays("2026-12-14", 4) };
    expect(calc(snap([]), o).VIT).toBe(25);
    expect(calc(snap([]), { ...o, counted: [...o.counted, ...weekDays("2026-12-28", 3)] }).VIT).toBe(25);
    expect(calc(snap([]), { ...o, counted: [...o.counted, ...weekDays("2026-12-28", 4)] }).VIT).toBe(33); // (1 + 0 + 1) / 3, halved
  });

  it("skips the weeks before the start date and the week that holds it", () => {
    // Start Tue Dec 1: the week of Nov 30 (2 workouts) and every week before it are left out.
    const full = ["2026-12-07", "2026-12-14", "2026-12-21"].flatMap(w => weekDays(w, 4));
    expect(calc(snap([]), { startDate: "2026-12-01", counted: ["2026-12-01", "2026-12-02", ...full] }).VIT).toBe(50);
    // A start on a Monday still leaves its week out.
    expect(calc(snap([]), { startDate: "2026-12-07", counted: ["2026-12-07", "2026-12-08", ...full.slice(4)] }).VIT).toBe(50);
  });

  it("skips weeks that hold a paused day", () => {
    // The week of Dec 14 has 2 workouts but a paused day; the weeks of Dec 7 and Dec 21 are met.
    const counted = [...weekDays("2026-12-07", 4), ...weekDays("2026-12-14", 2), ...weekDays("2026-12-21", 4)];
    expect(calc(snap([]), { startDate: "2026-12-01", counted }).VIT).toBe(42); // (1 + 0.5 + 1) / 3, halved
    expect(calc(snap([]), { startDate: "2026-12-01", counted, progress: { paused: new Set(["2026-12-16"]) } }).VIT).toBe(50);
  });

  it("scores whole weeks that overlap the window, and none outside it", () => {
    // The window starts Fri Nov 6: the week of Nov 2 overlaps it (4 workouts, all before Nov 6);
    // the week of Oct 26 (4 workouts) is outside. Weeks of Nov 9 … Dec 21 have none: 1 of 8 weeks.
    const counted = [...weekDays("2026-10-26", 4), ...weekDays("2026-11-02", 4)];
    expect(calc(snap([]), { startDate: "2026-10-01", counted }).VIT).toBe(6);
  });

  it("today counts only once cleared, and paused days don't count", () => {
    const s = "2026-12-30";
    expect(calc(snap([]), { startDate: s, progress: { dailyCleared: new Set(["2026-12-30"]) } }).VIT).toBe(100);
    expect(calc(snap([]), { startDate: s, progress: { dailyCleared: new Set(["2026-12-31"]), paused: new Set(["2026-12-30"]) } }).VIT).toBe(100);
  });

  it("is 0 with no weeks and no dailies to judge", () => {
    expect(calc(snap([]), { startDate: DAY }).VIT).toBe(0);
    expect(calc(snap([]), { startDate: "2027-01-04", counted: ["2026-12-29"] }).VIT).toBe(0);
  });
});

describe("END", () => {
  it("half from weekly working sets vs 15 a week, half from daily-quest work vs that day's targets", () => {
    const weeks = Array.from({ length: 8 }, (_, i) => {
      const d = addDays(DAY, -7 * i);
      return session(at(d), Array.from({ length: 15 }, () => lift(EX.bench, 60, 8, null)));
    });
    expect(calc(snap(weeks)).END).toBe(50);
    expect(calc(snap([...weeks, ...daily(addDays(DAY, -55), 56)])).END).toBe(100);
    // E-sized dailies fall short of rank D targets: each day is judged against its own targets.
    const targetsOn = new Map<string, DailyTargets>(Array.from({ length: 56 }, (_, i) => [addDays(DAY, -i), RULES.dailyTargets.D]));
    expect(calc(snap(daily(addDays(DAY, -55), 56)), { progress: { targetsOn } }).END).toBeLessThan(75);
  });
});

describe("INT", () => {
  it("is the share of compared exercises that beat last time, scoring 100 at half", () => {
    const s = (day: string, w: number) => session(at(day), [lift(EX.bench, w, 5, null), lift(EX.row, 60, 5, null)]);
    expect(calc(snap([s("2026-12-01", 60), s("2026-12-08", 62.5)])).INT).toBe(100); // 1 of 2 compared
    expect(calc(snap([s("2026-12-01", 60), s("2026-12-08", 60)])).INT).toBe(0);
    expect(calc(snap([s("2026-12-08", 60)])).INT).toBe(0);
  });
});

describe("SEN", () => {
  it("half from weigh-ins vs 3 a week, half from the share of working sets with RPE", () => {
    const weighIns = Array.from({ length: 24 }, (_, i) => addDays(DAY, -2 * i));
    expect(calc(snap([], weighIns)).SEN).toBe(50);
    const rpe = session(at("2026-12-20"), [lift(EX.bench, 60, 8, null, { rpe: 8 }), lift(EX.bench, 60, 8, null)]);
    expect(calc(snap([rpe], weighIns)).SEN).toBe(75);
  });
});

describe("stats in the engine", () => {
  it("are reported for today, even before the start date", () => {
    const r = runEngine(snap([session(at("2026-12-20"), [lift(EX.bench, 120, 1, null)])], ["2026-12-01"]), cfg({ startDate: "2027-01-01" }), DAY);
    expect(r.stats).toMatchObject({ STR: 100, VIT: 0 });
    expect(statsSum(r.stats)).toBe(r.stats.STR + r.stats.VIT + r.stats.END + r.stats.INT + r.stats.SEN);
  });

  it("VIT counts the engine's counted workouts against the configured weekly target", () => {
    // Start Sun Dec 13: the week of Dec 14 has 2 counted workouts; Dec 21's has one of 3 sets, which doesn't count. No dailies.
    const s = snap([...workoutsOn(["2026-12-15", "2026-12-17"]), workout(at("2026-12-22"), 3)]);
    expect(runEngine(s, cfg({ startDate: "2026-12-13", weeklyTarget: 2 }), DAY).stats.VIT).toBe(25); // (1 + 0) / 2, halved
    expect(runEngine(s, cfg({ startDate: "2026-12-13", weeklyTarget: 3 }), DAY).stats.VIT).toBe(17); // (2/3 + 0) / 2, halved
  });
});
