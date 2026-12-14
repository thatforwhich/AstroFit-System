// SPEC §9: derived stats over a rolling 8-week window, 0–100.
import { describe, expect, it } from "vitest";
import { dailyTotalsByDay, resolveDailyMapping, runEngine } from "../engine";
import { liftHistory } from "../lifts";
import type { PlanOutcome } from "../plan";
import { DAILY_PARTS, RULES, type Rank } from "../rules";
import type { Snapshot } from "../snapshot";
import { statsCalculator, type StatsProgress } from "../stats";
import { addDays } from "../../tz";
import { EX, cfg, daily, lift, session, snap } from "./fixtures";

const DAY = "2026-12-31";
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;

function calc(s: Snapshot, o: { plan?: PlanOutcome[]; progress?: Partial<StatsProgress>; startDate?: string } = {}) {
  const mapping = resolveDailyMapping(s.exercises);
  const fn = statsCalculator({
    snapshot: s, tz: "UTC", startDate: o.startDate ?? "2026-11-01", plan: o.plan ?? [],
    totalsByDay: dailyTotalsByDay(s, mapping, "UTC"), dailyExercises: new Set(DAILY_PARTS.flatMap(p => mapping[p])),
    history: liftHistory(s), rules: RULES,
  });
  return fn(DAY, { dailyCleared: new Set(), paused: new Set(), rankOn: new Map<string, Rank>(), ...o.progress });
}

describe("STR", () => {
  it("is best e1RM per pattern ÷ latest body weight against each pattern's standard, averaged over six patterns", () => {
    // Bench 120 at 80 kg = 1.5× (the h_push standard): 100 for that pattern, 0 for the other five.
    const one = snap([session(at("2026-12-20"), [lift(EX.bench, 120, 1, null)])], ["2026-12-01"]);
    expect(calc(one).STR).toBe(17);
    const two = snap([session(at("2026-12-20"), [lift(EX.bench, 120, 1, null), lift(EX.barbellSquat, 160, 1, null)])], ["2026-12-01"]);
    expect(calc(two).STR).toBe(33);
    // Above the standard caps at 100 for that pattern.
    expect(calc(snap([session(at("2026-12-20"), [lift(EX.bench, 300, 1, null)])], ["2026-12-01"])).STR).toBe(17);
  });

  it("is 0 without a body weight, and ignores warm-ups and sessions outside the window", () => {
    expect(calc(snap([session(at("2026-12-20"), [lift(EX.bench, 120, 1, null)])])).STR).toBe(0);
    const s = snap([
      session(at("2026-11-05"), [lift(EX.bench, 120, 1, null)]), // 56+ days before Dec 31
      session(at("2026-12-20"), [lift(EX.bench, 120, 1, null, { kind: "warmup" })]),
    ], ["2026-12-01"]);
    expect(calc(s).STR).toBe(0);
  });
});

describe("VIT", () => {
  it("averages the share of planned sessions done and of dailies cleared", () => {
    const start = "2026-12-21"; // 10 judged days, Dec 21–30 (today, Dec 31, is still open)
    const cleared = new Set(Array.from({ length: 5 }, (_, i) => addDays(start, i)));
    expect(calc(snap([]), { startDate: start, progress: { dailyCleared: cleared } }).VIT).toBe(50);
    const plan: PlanOutcome[] = [
      { day: "2026-12-22", routineId: 10, routineName: "", prescribedSets: 3, sessionId: 1, doneOn: "2026-12-22", madeUp: false },
      { day: "2026-12-24", routineId: 10, routineName: "", prescribedSets: 3, sessionId: null, doneOn: null, madeUp: false },
    ];
    // Plan 1 of 2 (50%) and dailies 10 of 10 (100%) → 75.
    const all = new Set(Array.from({ length: 10 }, (_, i) => addDays(start, i)));
    expect(calc(snap([]), { startDate: start, plan, progress: { dailyCleared: all } }).VIT).toBe(75);
  });

  it("today counts only once cleared, and paused days don't count", () => {
    const start = "2026-12-30";
    expect(calc(snap([]), { startDate: start, progress: { dailyCleared: new Set(["2026-12-30"]) } }).VIT).toBe(100);
    expect(calc(snap([]), { startDate: start, progress: { dailyCleared: new Set(["2026-12-31"]), paused: new Set(["2026-12-30"]) } }).VIT).toBe(100);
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
    // E-sized dailies fall short of rank D targets: each day is judged against its own rank.
    const rankOn = new Map<string, Rank>(Array.from({ length: 56 }, (_, i) => [addDays(DAY, -i), "D"]));
    expect(calc(snap(daily(addDays(DAY, -55), 56)), { progress: { rankOn } }).END).toBeLessThan(50);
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
    expect(r.stats).toMatchObject({ STR: 17, VIT: 0 });
  });
});
