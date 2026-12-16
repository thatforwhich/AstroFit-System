// SPEC §12: milestones (badges), one describe per family. Synthetic histories only.
// December 2026: Tue 1, Mon 7, Mon 14 … Sun 20.
import { describe, expect, it } from "vitest";
import { runEngine, type LedgerEntry } from "../engine";
import { MILESTONE_FAMILY, MILESTONE_LINES, milestonesOf, type MilestoneInput, type MilestoneLine, type MilestoneProgress } from "../milestones";
import { RULES } from "../rules";
import type { SnapshotBodyEntry, SnapshotSession } from "../snapshot";
import { EX, benchSets, cfg, daily, eDaily, lift, session, snap, workout, workoutsOn } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
const line = (r: R | MilestoneProgress[], l: MilestoneLine) => ("milestones" in r ? r.milestones : r).find(m => m.line === l)!;
/** "threshold@day" for each badge already earned. */
const earned = (m: MilestoneProgress) => m.badges.filter(b => b.earnedOn).map(b => `${b.threshold}@${b.earnedOn}`);
const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + i);
  return d.toISOString().slice(0, 10);
});
const weighIns = (pairs: [string, number][]): SnapshotBodyEntry[] => pairs.map(([date, weightKg], i) => ({ id: i + 1, date, weightKg }));

describe("milestones: shape", () => {
  it("lists every line in order, each with its family and the thresholds in the rules", () => {
    const r = runEngine(snap([]), cfg(), "2026-12-05");
    expect(r.milestones.map(m => m.line)).toEqual([...MILESTONE_LINES]);
    expect(r.milestones.map(m => m.family)).toEqual(["attendance", "quests", "quests", "volume", "streaks", "records", "bulk"]);
    for (const m of r.milestones) expect(m.family).toBe(MILESTONE_FAMILY[m.line]);
    const m = RULES.milestones;
    expect(r.milestones.map(x => x.badges.map(b => b.threshold))).toEqual([m.attendance, m.dailies, m.sweeps, m.workingSets, m.streaks, m.records, m.bulkKg]);
  });

  it("depends on no particular lift or strength standard: the rules hold only counts, days and kg gained", () => {
    expect(Object.keys(RULES.milestones).sort()).toEqual(["attendance", "bulkKg", "dailies", "records", "streaks", "sweeps", "workingSets"]);
  });

  it("while the System is off or before its start date, every badge is still ahead", () => {
    const history = snap([...workoutsOn(days("2026-12-01", 12)), ...daily("2026-12-01", 12)], days("2026-12-01", 12));
    for (const r of [
      runEngine(history, cfg({ enabled: false }), "2026-12-12"),
      runEngine(history, cfg({ startDate: "2026-12-20" }), "2026-12-12"),
    ]) {
      expect(r.milestones.every(m => m.value === 0 && m.badges.every(b => b.earnedOn === null))).toBe(true);
    }
    expect(milestonesOf(null).flatMap(m => m.badges).every(b => b.earnedOn === null)).toBe(true);
  });
});

describe("milestones: attendance (10, 25, 50, 100, 250 counted workouts)", () => {
  it("is earned on the day of the 10th counted workout from the start date", () => {
    const r = runEngine(snap([
      ...workoutsOn(["2026-11-28", "2026-11-30"]), // before the start date: history only
      ...workoutsOn(days("2026-12-01", 10)),
      workout(at("2026-12-11"), 3), // 3 working sets: doesn't count (SPEC §4)
    ]), cfg(), "2026-12-12");
    expect(line(r, "attendance").value).toBe(10);
    expect(earned(line(r, "attendance"))).toEqual(["10@2026-12-10"]);
  });

  it("two sessions on one day are one workout", () => {
    const r = runEngine(snap([...workoutsOn(days("2026-12-01", 9)), workout(at("2026-12-09", 18))]), cfg(), "2026-12-10");
    expect(line(r, "attendance").value).toBe(9);
    expect(earned(line(r, "attendance"))).toEqual([]);
  });

  it("workouts on paused days don't count", () => {
    const r = runEngine(snap(workoutsOn(days("2026-12-01", 12))), cfg({ pauses: [{ start: "2026-12-03", end: "2026-12-04", declaredOn: "2026-11-30" }] }), "2026-12-12");
    expect(line(r, "attendance").value).toBe(10);
    expect(earned(line(r, "attendance"))).toEqual(["10@2026-12-12"]);
  });
});

describe("milestones: quests (10, 50, 100, 365 dailies; 1, 10, 25 clean sweeps)", () => {
  it("dailies: earned on the day the 10th daily is cleared, counting from the start date", () => {
    const r = runEngine(snap([
      ...daily("2026-11-28", 3), // before the start date
      ...daily("2026-12-01", 5),
      // 12-06 missed; 12-07's penalty quest fails, but its daily still clears
      ...daily("2026-12-07", 5),
    ]), cfg(), "2026-12-12");
    expect(line(r, "dailies").value).toBe(10);
    expect(earned(line(r, "dailies"))).toEqual(["10@2026-12-11"]);
  });

  it("clean sweeps: a sweep of the weekly quests is earned on the day it clears", () => {
    // Week 51 (wildcard "extra"), target 1: two workouts, seven dailies, three weigh-ins.
    const r = runEngine(
      snap([...daily("2026-12-14", 7), workout(at("2026-12-14", 12)), workout(at("2026-12-15", 12))], ["2026-12-14", "2026-12-15", "2026-12-16"]),
      cfg({ startDate: "2026-12-14", weeklyTarget: 1 }), "2026-12-20",
    );
    expect(line(r, "sweeps").value).toBe(1);
    expect(earned(line(r, "sweeps"))).toEqual(["1@2026-12-20"]);
  });

  it("clean sweeps: no sweep while one weekly quest is missing", () => {
    const r = runEngine(
      snap([...daily("2026-12-14", 7), workout(at("2026-12-14", 12)), workout(at("2026-12-15", 12))], ["2026-12-14", "2026-12-15"]),
      cfg({ startDate: "2026-12-14", weeklyTarget: 1 }), "2026-12-20",
    );
    expect(line(r, "sweeps").value).toBe(0);
  });

  it("clean sweeps: counts only the sweep entries of the ledger, and dates the 10th", () => {
    const weeks = days("2026-01-04", 70).filter((_, i) => i % 7 === 0); // ten Sundays
    const ledger: LedgerEntry[] = weeks.flatMap(sun => [
      { key: `weekly:x:attendance`, day: sun, kind: "weekly_cleared", xp: 300, reason: "" },
      { key: `weekly:x:clean_sweep`, day: sun, kind: "weekly_cleared", xp: 200, reason: "" },
    ] as LedgerEntry[]);
    const ms = milestonesOf(input({ startDate: "2026-01-01", today: "2026-12-31", ledger }));
    expect(line(ms, "sweeps").value).toBe(10);
    expect(earned(line(ms, "sweeps"))).toEqual(["1@2026-01-04", "10@2026-03-08"]);
  });
});

describe("milestones: volume (100, 500, 1,000, 5,000 working sets)", () => {
  it("counts working sets of finished sessions from the start date; warm-ups and the daily quest's exercises don't", () => {
    const warmups = (day: string) => Array.from({ length: 5 }, () => lift(EX.bench, 40, 10, at(day), { kind: "warmup" }));
    const r = runEngine(snap([
      session(at("2026-11-30"), benchSets(50, at("2026-11-30"))), // before the start date
      session(at("2026-12-01"), [...benchSets(60, at("2026-12-01")), ...warmups("2026-12-01"), ...eDaily(at("2026-12-01"))]),
      session(at("2026-12-02"), [...benchSets(39, at("2026-12-02")), lift(EX.row, 50, 8, at("2026-12-02"), { kind: "drop" })]),
      session(at("2026-12-03"), benchSets(10, at("2026-12-03")), { endedAt: null }), // unfinished
    ]), cfg(), "2026-12-04");
    expect(line(r, "workingSets").value).toBe(100);
    expect(earned(line(r, "workingSets"))).toEqual(["100@2026-12-02"]);
  });

  it("puts each session on its local day in the stored time zone", () => {
    // 23:30 UTC on 1 December is 01:30 on 2 December in Athens.
    const s = [session("2026-12-01T23:30:00Z", benchSets(100, "2026-12-01T23:40:00Z"))];
    const athens = runEngine(snap(s), cfg({ startDate: "2026-12-02", tz: "Europe/Athens" }), "2026-12-03");
    expect(earned(line(athens, "workingSets"))).toEqual(["100@2026-12-02"]);
    const utc = runEngine(snap(s), cfg({ startDate: "2026-12-02", tz: "UTC" }), "2026-12-03");
    expect(line(utc, "workingSets").value).toBe(0);
  });
});

describe("milestones: streaks (7, 30, 100-day daily-quest streaks)", () => {
  it("is earned on the 7th day in a row and stays earned after the streak breaks; the line shows today's streak", () => {
    const seven = runEngine(snap(daily("2026-12-01", 7)), cfg(), "2026-12-07");
    expect(line(seven, "streaks").value).toBe(7);
    expect(earned(line(seven, "streaks"))).toEqual(["7@2026-12-07"]);

    // 12-08 missed, 12-09's penalty quest failed: the streak breaks and starts again.
    const broken = runEngine(snap([...daily("2026-12-01", 7), ...daily("2026-12-09", 2)]), cfg(), "2026-12-10");
    expect(line(broken, "streaks").value).toBe(2);
    expect(broken.state.streak).toBe(2);
    expect(earned(line(broken, "streaks"))).toEqual(["7@2026-12-07"]);
  });

  it("a saved streak keeps counting toward the next badge", () => {
    // 12-04 missed, 12-05's penalty quest cleared (1.5 × the daily): the streak of 3 is saved.
    const r = runEngine(snap([
      ...daily("2026-12-01", 3),
      session(at("2026-12-05"), [...eDaily(at("2026-12-05")), ...eDaily(at("2026-12-05"))]),
      ...daily("2026-12-06", 3),
    ]), cfg(), "2026-12-08");
    expect(line(r, "streaks").value).toBe(7);
    expect(earned(line(r, "streaks"))).toEqual(["7@2026-12-08"]);
  });

  it("the 30-day badge on the 30th day in a row", () => {
    const r = runEngine(snap(daily("2026-11-01", 31)), cfg({ startDate: "2026-11-02" }), "2026-12-01");
    expect(line(r, "streaks").value).toBe(30);
    expect(earned(line(r, "streaks"))).toEqual(["7@2026-11-08", "30@2026-12-01"]);
  });
});

describe("milestones: records (10, 50, 100 new e1RM records)", () => {
  /** Four bench sets at `kg` (three when `n` says so) on `day`. */
  const bench = (day: string, kg: number, n = 4): SnapshotSession => session(at(day), Array.from({ length: n }, () => lift(EX.bench, kg, 8, at(day))));

  it("counts new e1RM records from the start date on days that aren't paused, counted workout or not", () => {
    const climb = days("2026-12-01", 11).map((d, i) => bench(d, 62.5 + 2.5 * i, d === "2026-12-11" ? 3 : 4));
    const r = runEngine(
      snap([bench("2026-11-30", 60), ...climb]), // 11-30 is history: it sets the bar, it isn't a record
      cfg({ pauses: [{ start: "2026-12-05", end: "2026-12-05", declaredOn: "2026-11-30" }] }), "2026-12-12",
    );
    expect(line(r, "records").value).toBe(10);
    expect(earned(line(r, "records"))).toEqual(["10@2026-12-11"]);
  });

  it("an exercise's first workout sets no record, and warm-ups never do", () => {
    const r = runEngine(snap([
      bench("2026-12-01", 60),
      session(at("2026-12-02"), [lift(EX.bench, 100, 8, at("2026-12-02"), { kind: "warmup" }), ...benchSets(4, at("2026-12-02"))]),
    ]), cfg(), "2026-12-03");
    expect(line(r, "records").value).toBe(0);
  });
});

describe("milestones: bulk (+2, +5, +10 kg on the 7-day average)", () => {
  it("compares the 7-day average with the one on the start date, and the badge stays earned after a drop", () => {
    const r = runEngine(snap([], [], {
      bodyEntries: weighIns([["2026-11-24", 70], ["2026-11-28", 80], ["2026-12-01", 80], ["2026-12-05", 82], ["2026-12-08", 83], ["2026-12-12", 78]]),
    }), cfg(), "2026-12-13");
    // Start date average: 80. 12-05: (80 + 82) / 2 = 81. 12-08: (82 + 83) / 2 = 82.5. Today: (83 + 78) / 2 = 80.5.
    expect(earned(line(r, "bulk"))).toEqual(["2@2026-12-08"]);
    expect(line(r, "bulk").value).toBe(0.5);
  });

  it("with no weigh-in in the 7 days up to the start date, starts from the first weigh-in after it", () => {
    const r = runEngine(snap([], [], {
      bodyEntries: weighIns([["2026-11-01", 70], ["2026-12-03", 80], ["2026-12-10", 85]]),
    }), cfg(), "2026-12-10");
    expect(earned(line(r, "bulk"))).toEqual(["2@2026-12-10", "5@2026-12-10"]);
    expect(line(r, "bulk").value).toBe(5);
  });

  it("shows a loss as a negative gain, and nothing without weigh-ins since the start", () => {
    const loss = runEngine(snap([], [], { bodyEntries: weighIns([["2026-12-01", 80], ["2026-12-09", 77]]) }), cfg(), "2026-12-10");
    expect(line(loss, "bulk").value).toBe(-3);
    expect(earned(line(loss, "bulk"))).toEqual([]);
    for (const bodyEntries of [[], weighIns([["2026-11-01", 70]])]) {
      const none = runEngine(snap([], [], { bodyEntries }), cfg(), "2026-12-10");
      expect(line(none, "bulk")).toMatchObject({ value: 0, badges: [{ earnedOn: null }, { earnedOn: null }, { earnedOn: null }] });
    }
  });

  it("takes the average every day, so a low weigh-in leaving the 7 days can earn a badge between weigh-ins", () => {
    // 12-08: (79 + 82.5) / 2 = 80.75. From 12-12 the 79 has left the window: 82.5, a +2.5 gain.
    const r = runEngine(snap([], [], {
      bodyEntries: weighIns([["2026-12-01", 80], ["2026-12-05", 79], ["2026-12-08", 82.5]]),
    }), cfg(), "2026-12-13");
    expect(earned(line(r, "bulk"))).toEqual(["2@2026-12-12"]);
    expect(line(r, "bulk").value).toBe(2.5);
    // More than 6 days after the last weigh-in there is no average: the value stays at the last one.
    const later = runEngine(snap([], [], { bodyEntries: weighIns([["2026-12-01", 80], ["2026-12-03", 81]]) }), cfg(), "2026-12-20");
    expect(line(later, "bulk").value).toBe(1);
  });

  it("weigh-ins after today are ignored", () => {
    const r = runEngine(snap([], [], { bodyEntries: weighIns([["2026-12-01", 80], ["2026-12-20", 90]]) }), cfg(), "2026-12-10");
    expect(line(r, "bulk").value).toBe(0);
  });
});

/** A bare milestone input for the pure function, with overrides. */
function input(over: Partial<MilestoneInput> = {}): MilestoneInput {
  return {
    snapshot: snap([]), tz: "UTC", startDate: "2026-12-01", today: "2026-12-31",
    counted: new Set(), paused: new Set(), dailyCleared: new Set(), ledger: [], days: new Map(),
    dailyExercises: new Set(), streakReached: new Map(), streak: 0, ...over,
  };
}
