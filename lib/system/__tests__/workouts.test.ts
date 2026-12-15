// The pure helpers behind SPEC §4 (workout quests, effort, momentum) and §10b (cardio), and the
// top-set comparison from lifts.ts. How the engine uses them is in engine.workout.test.ts.
import { describe, expect, it } from "vitest";
import { beats } from "../lifts";
import { RULES } from "../rules";
import type { SnapshotSet } from "../snapshot";
import { cardioByDay, effortSets, isLoaded, momentumOn, workoutDays, workoutEvents, type WorkoutDay } from "../workouts";
import { addDays } from "../../tz";
import { e1rm } from "../../units";
import { EX, cardioBlock, lift, session, set, snap } from "./fixtures";

const when = "2026-12-01T10:00:00Z";
const INCLINE = 50; // a second chest exercise
const muscles = new Map<number, string>([[EX.bench, "chest"], [INCLINE, "chest"], [EX.row, "upper_back"]]);
/** Each set's INOL, rounded for comparison. The reference e1RM is 100 unless given. */
const inols = (sets: SnapshotSet[], ref: (ex: number) => number = () => 100, muscleOf = muscles) =>
  effortSets(sets, ref, muscleOf, RULES).map(x => +x.inol.toFixed(4));
const many = (n: number, make: () => SnapshotSet) => Array.from({ length: n }, make);

describe("isLoaded", () => {
  it("is a working set (anything but a warm-up) with weight > 0", () => {
    expect(isLoaded(lift(EX.bench, 60, 8, when))).toBe(true);
    expect(isLoaded(lift(EX.bench, 60, 8, when, { kind: "drop" }))).toBe(true);
    expect(isLoaded(lift(EX.bench, 60, 8, when, { kind: "failure" }))).toBe(true);
    expect(isLoaded(lift(EX.bench, 60, 8, when, { kind: "warmup" }))).toBe(false);
    expect(isLoaded(lift(EX.bench, 0, 8, when))).toBe(false);
    expect(isLoaded(set(EX.pushup, 20, when))).toBe(false); // no weight
  });
});

describe("effortSets (SPEC §4 Effort)", () => {
  it("uses Epley e1RM from lib/units.ts, which these hand-worked numbers rest on", () => {
    expect(e1rm(75, 10)).toBe(100); // 75 × (1 + 10 ÷ 30)
    expect(e1rm(100, 1)).toBe(100);
  });

  it("works out each set by hand", () => {
    // Against 100, intensity = weight. INOL = reps ÷ (100 − intensity); set XP = 25 × INOL.
    // 100 × 1 would be intensity 100: it counts as 95, so 1 ÷ 5.
    const e = effortSets([lift(EX.bench, 80, 5, when), lift(EX.bench, 70, 6, when), lift(EX.bench, 90, 3, when), lift(EX.bench, 100, 1, when)], () => 100, muscles, RULES);
    expect(e.map(x => +x.inol.toFixed(4))).toEqual([0.25, 0.2, 0.3, 0.2]);
    expect(e.map(x => +x.xp.toFixed(4))).toEqual([6.25, 5, 7.5, 5]);
  });

  it("earns nothing for warm-ups, sets without weight or reps, or sets without an exercise", () => {
    const sets = [
      lift(EX.bench, 80, 5, when, { kind: "warmup" }), lift(EX.bench, 0, 5, when), lift(EX.bench, 80, 0, when),
      set(EX.pushup, 20, when), { ...lift(EX.bench, 80, 5, when), exerciseId: null },
    ];
    expect(inols(sets)).toEqual([0, 0, 0, 0, 0]);
  });

  it("with no reference, uses the exercise's best e1RM among these sets, warm-ups excluded", () => {
    // Best working set 75 × 10 → 100; the 90 × 10 warm-up (120) doesn't count.
    const sets = [lift(EX.bench, 90, 10, when, { kind: "warmup" }), lift(EX.bench, 60, 10, when), lift(EX.bench, 75, 10, when)];
    expect(inols(sets, () => 0)).toEqual([0, 0.25, 0.4]);
  });

  it("stops an exercise at 2.0 INOL; the set that crosses it counts in full", () => {
    expect(inols(many(4, () => lift(EX.bench, 80, 15, when)))).toEqual([0.75, 0.75, 0.75, 0]); // 0.75, 1.5, 2.25
  });

  it("stops a primary muscle at 3.0 INOL across exercises; other muscles still earn", () => {
    // Chest: 0.9 + 0.9 + 0.75 + 0.75 = 3.3, then nothing for incline or bench (each under 2.0 on its own).
    const sets = [
      ...many(2, () => lift(EX.bench, 80, 18, when)), ...many(3, () => lift(INCLINE, 80, 15, when)),
      lift(EX.bench, 80, 18, when), lift(EX.row, 60, 10, when),
    ];
    expect(inols(sets)).toEqual([0.9, 0.9, 0.75, 0.75, 0, 0, 0.25]);
  });

  it("has no muscle cap for an exercise without a primary muscle", () => {
    const sets = [...many(3, () => lift(EX.bench, 80, 18, when)), ...many(3, () => lift(INCLINE, 80, 18, when))];
    expect(inols(sets)).toEqual([0.9, 0.9, 0.9, 0.9, 0, 0]); // chest crossed 3.0 at the 4th set
    expect(inols(sets, () => 100, new Map())).toEqual([0.9, 0.9, 0.9, 0.9, 0.9, 0.9]); // only the 2.0 cap per exercise
  });
});

describe("momentumOn (SPEC §4)", () => {
  const run = (from: string, n: number) => new Set(Array.from({ length: n }, (_, i) => addDays(from, i)));

  it("is 1 + 0.5 × min(1, W ÷ (2 × weekly target))", () => {
    const day = "2026-12-15";
    expect(momentumOn(day, new Set(), 4, RULES)).toBe(1);
    expect(momentumOn(day, run("2026-12-11", 4), 4, RULES)).toBe(1.25);
    expect(momentumOn(day, run("2026-12-07", 8), 4, RULES)).toBe(1.5);
    expect(momentumOn(day, run("2026-12-01", 14), 4, RULES)).toBe(1.5); // capped
    expect(momentumOn(day, run("2026-12-11", 4), 2, RULES)).toBe(1.5);
    expect(momentumOn(day, run("2026-12-11", 4), 7, RULES)).toBeCloseTo(1 + 0.5 * 4 / 14, 10);
  });

  it("counts the 14 days before the day, not the day itself", () => {
    expect(momentumOn("2026-12-15", new Set(["2026-12-15"]), 1, RULES)).toBe(1);
    expect(momentumOn("2026-12-15", new Set(["2026-12-01"]), 1, RULES)).toBe(1.25); // 14 days before
    expect(momentumOn("2026-12-15", new Set(["2026-11-30"]), 1, RULES)).toBe(1); // 15 days before
  });
});

describe("workoutEvents (SPEC §4)", () => {
  const day = (o: Partial<WorkoutDay> = {}): WorkoutDay => ({
    workout: { day: "2026-12-01", sessions: [], loadedSets: 12, counts: true },
    effort: [], effortRaw: 0, inol: 0, loadout: null, beat: [], records: [], ...o,
  });
  const list = (d: WorkoutDay, m: number) => workoutEvents(d, m, RULES).map(e => `${e.key}:${e.kind}:${e.xp}`);

  it("scales Show up, Effort and Loadout complete by momentum, each rounded once", () => {
    // ×1.25: 40 → 50; 21.25 → 26.5625 → 27; 25 → 31.25 → 31.
    expect(list(day({ effortRaw: 21.25, inol: 0.85, loadout: "Push Day" }), 1.25)).toEqual([
      "workout:2026-12-01:workout_show_up:50", "workout:2026-12-01:effort:workout_effort:27", "workout:2026-12-01:loadout:workout_loadout:31",
    ]);
  });

  it("writes momentum in the reasons with at most two decimals and no trailing zeros", () => {
    const reasons = (m: number) => workoutEvents(day({ effortRaw: 10, inol: 0.4, loadout: "Push Day" }), m, RULES).map(e => e.reason);
    expect(reasons(1)).toEqual(["Workout: 12 working sets (momentum ×1)", "Effort: 0.40 INOL (momentum ×1)", "Loadout complete: Push Day (momentum ×1)"]);
    expect(reasons(1.5)[0]).toBe("Workout: 12 working sets (momentum ×1.5)");
    expect(reasons(1 + 0.5 / 6)[0]).toBe("Workout: 12 working sets (momentum ×1.08)");
  });

  it("caps Effort at 150 before momentum, and leaves it out when nothing was earned", () => {
    expect(list(day({ effortRaw: 400, inol: 16 }), 1.5)).toEqual(["workout:2026-12-01:workout_show_up:60", "workout:2026-12-01:effort:workout_effort:225"]);
    expect(list(day(), 1)).toEqual(["workout:2026-12-01:workout_show_up:40"]);
  });

  it("gives +25 per beat up to 100 and +50 per record up to 150, without momentum", () => {
    const ex = [EX.bench, EX.barbellSquat, EX.row, EX.ohp, EX.deadlift];
    expect(list(day({ beat: ex, records: ex }), 1.5).slice(1)).toEqual([
      ...ex.slice(0, 4).map(id => `workout:2026-12-01:beat:${id}:workout_beat_last_time:25`),
      ...ex.slice(0, 3).map(id => `workout:2026-12-01:record:${id}:workout_record:50`),
    ]);
  });
});

describe("workoutDays (SPEC §4)", () => {
  it("is one entry per local day with a finished session, days before any start date included", () => {
    const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
    const s = snap([
      session(at("2026-11-20"), [lift(EX.bench, 60, 8, at("2026-11-20"))]),
      session(at("2026-12-01", 8), many(3, () => lift(EX.bench, 62.5, 8, at("2026-12-01", 8))), { routineId: 10 }),
      session(at("2026-12-01", 18), many(3, () => lift(EX.row, 50, 8, at("2026-12-01", 18)))),
      session(at("2026-12-02"), many(5, () => lift(EX.bench, 70, 8, at("2026-12-02"))), { endedAt: null }),
    ]);
    const days = workoutDays(s, "UTC", RULES);
    expect([...days.keys()]).toEqual(["2026-11-20", "2026-12-01"]);
    expect(days.get("2026-11-20")?.workout).toMatchObject({ loadedSets: 1, counts: false });
    expect(days.get("2026-12-01")).toMatchObject({
      workout: { day: "2026-12-01", loadedSets: 6, counts: true }, loadout: "Push Day", beat: [EX.bench], records: [EX.bench],
    });
    expect(days.get("2026-12-01")?.workout.sessions).toHaveLength(2);
  });
});

describe("cardioByDay (SPEC §10b)", () => {
  it("sums whole minutes of blocks of 10 minutes or more per local day, at most 45 XP", () => {
    const s = snap([
      session("2026-12-01T08:00:00Z", [], { cardio: [cardioBlock(9.99), cardioBlock(10.5)] }), // 9 min: nothing; 10 min
      session("2026-12-01T18:00:00Z", [], { cardio: [cardioBlock(40)] }),
      session("2026-12-02T04:00:00Z", [], { cardio: [cardioBlock(20), { blockId: 999, durationS: null, distanceM: null }] }),
      session("2026-12-02T12:00:00Z", [], { cardio: [cardioBlock(30)], endedAt: null }),
    ]);
    expect(cardioByDay(s, "UTC", RULES)).toEqual(new Map([
      ["2026-12-01", { minutes: 50, xp: 45 }],
      ["2026-12-02", { minutes: 20, xp: 20 }],
    ]));
    // In New York all three finished sessions fall on Dec 1.
    expect(cardioByDay(s, "America/New_York", RULES)).toEqual(new Map([["2026-12-01", { minutes: 70, xp: 45 }]]));
  });
});

describe("beats (lifts.ts, SPEC §4 Beat last time)", () => {
  it("reads as at least as good on both, better on one", () => {
    expect(beats({ weightKg: 60, reps: 9 }, { weightKg: 60, reps: 8 })).toBe(true);
    expect(beats({ weightKg: 61, reps: 8 }, { weightKg: 60, reps: 8 })).toBe(true);
    expect(beats({ weightKg: 61, reps: 9 }, { weightKg: 60, reps: 8 })).toBe(true);
    expect(beats({ weightKg: 61, reps: 7 }, { weightKg: 60, reps: 8 })).toBe(false);
    expect(beats({ weightKg: 60, reps: 8 }, { weightKg: 60, reps: 8 })).toBe(false);
    expect(beats({ weightKg: 0, reps: 21 }, { weightKg: 0, reps: 20 })).toBe(true); // bodyweight
  });
});
