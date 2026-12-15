// R5: loadouts' own numbers (SPEC §14), pure parts: seeding, the "same for every set" shortcut,
// checking input, units, and the save prompt's comparison. Synthetic numbers only.
import { describe, expect, it } from "vitest";
import { fmtWeight, toKg } from "../../units";
import type { PrevSet } from "../../types";
import {
  blankSets, cleanLoadoutSets, describeSets, hasNumbers, lastTimePlan, matchWorkout, MAX_LOADOUT_SETS, sameForEverySet,
  sameWorkingNumbers, seedPlan, sharedNumbers, workingCount, type LoadoutBlockIn, type LoadoutSet,
} from "../loadouts";

const set = (weightKg: number | null, reps: number | null, kind: LoadoutSet["kind"] = "normal"): LoadoutSet => ({ kind, weightKg, reps });
const prev = (weightKg: number | null, reps: number | null, kind: PrevSet["kind"] = "normal"): PrevSet => ({ kind, weightKg, reps, durationS: null });
const increase = { status: "increase" as const, lastWeightKg: 60, nextWeightKg: 62.5, repMin: 8 };

describe("seeding a workout from a loadout (SPEC §14)", () => {
  const loadout = [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(57.5, 10)];

  it("starts with the loadout's own numbers, set by set, warm-up kinds kept", () => {
    expect(seedPlan({ loadout, previous: [], suggestion: null })).toEqual([
      { kind: "warmup", weightKg: 40, reps: 10, durationS: null },
      { kind: "normal", weightKg: 60, reps: 8, durationS: null },
      { kind: "normal", weightKg: 60, reps: 8, durationS: null },
      { kind: "normal", weightKg: 57.5, reps: 10, durationS: null },
    ]);
  });

  it("uses them every time: a heavier session since, a progression bump or a set count change nothing", () => {
    const heavier = [prev(70, 10), prev(70, 10), prev(70, 10), prev(70, 10)];
    const plan = seedPlan({ loadout, previous: heavier, suggestion: { ...increase, lastWeightKg: 70, nextWeightKg: 72.5 }, count: 5, repMin: 6, targetWeightKg: 100 });
    expect(plan.map(p => [p.kind, p.weightKg, p.reps])).toEqual([["warmup", 40, 10], ["normal", 60, 8], ["normal", 60, 8], ["normal", 57.5, 10]]);
    // Same input, same plan: nothing carries over between starts.
    expect(seedPlan({ loadout, previous: heavier, suggestion: null })).toEqual(plan);
  });

  it("keeps blanks the loadout left open", () => {
    expect(seedPlan({ loadout: [set(null, 12), set(20, null)], previous: [prev(10, 12)], suggestion: null }).map(p => [p.weightKg, p.reps]))
      .toEqual([[null, 12], [20, null]]);
  });

  it("falls back to last time plus progression without numbers of its own", () => {
    const previous = [prev(40, 10, "warmup"), prev(60, 12), prev(60, 12), prev(55, 12)];
    for (const own of [undefined, null, []]) {
      // Progression raises the sets at last time's top weight and drops them to the bottom of the range.
      expect(seedPlan({ loadout: own, previous, suggestion: increase, count: 3 }).map(p => [p.kind, p.weightKg, p.reps]))
        .toEqual([["warmup", 40, 10], ["normal", 62.5, 8], ["normal", 62.5, 8], ["normal", 55, 12]]);
    }
    // Without a bump it copies last time, padded to the wanted working sets with the last set.
    expect(seedPlan({ previous, suggestion: { ...increase, status: "build" }, count: 5 }).map(p => [p.kind, p.weightKg, p.reps]))
      .toEqual([["warmup", 40, 10], ["normal", 60, 12], ["normal", 60, 12], ["normal", 55, 12], ["normal", 55, 12], ["normal", 55, 12]]);
  });

  it("with no history: the set count of the target weight at the bottom of the range, 3 sets by default", () => {
    expect(lastTimePlan({ previous: [], suggestion: null, count: 4, repMin: 6, targetWeightKg: 80 }))
      .toEqual(Array(4).fill({ kind: "normal", weightKg: 80, reps: 6, durationS: null }));
    expect(seedPlan({ previous: [], suggestion: null })).toEqual(Array(3).fill({ kind: "normal", weightKg: null, reps: null, durationS: null }));
  });

  it("copies timed sets from last time", () => {
    expect(lastTimePlan({ previous: [{ kind: "normal", weightKg: null, reps: null, durationS: 60 }], suggestion: null }))
      .toEqual([{ kind: "normal", weightKg: null, reps: null, durationS: 60 }]);
  });
});

describe("same for every set", () => {
  it("expands a count of one weight × reps into normal sets, after the warm-ups", () => {
    expect(sameForEverySet([], 3, 60, 8)).toEqual([set(60, 8), set(60, 8), set(60, 8)]);
    expect(sameForEverySet([set(40, 10, "warmup")], 2, 60, 8)).toEqual([set(40, 10, "warmup"), set(60, 8), set(60, 8)]);
    expect(sameForEverySet([], 2, null, 15)).toEqual([set(null, 15), set(null, 15)]);
  });

  it("keeps at least one set and stays within the limit", () => {
    expect(sameForEverySet([], 0, 60, 8)).toHaveLength(1);
    expect(sameForEverySet([], -2, 60, 8)).toHaveLength(1);
    expect(sameForEverySet([], 2.6, 60, 8)).toHaveLength(3);
    expect(sameForEverySet([set(40, 10, "warmup")], 99, 60, 8)).toHaveLength(MAX_LOADOUT_SETS);
    // Only warm-ups are kept in front.
    expect(sameForEverySet([set(50, 5, "drop")], 1, 60, 8)).toEqual([set(60, 8)]);
  });

  it("reads back the shortcut's numbers only from a list in its shape", () => {
    expect(sharedNumbers(sameForEverySet([set(40, 10, "warmup")], 4, 60, 8))).toEqual({ count: 4, weightKg: 60, reps: 8 });
    expect(sharedNumbers(blankSets(3))).toEqual({ count: 3, weightKg: null, reps: null });
    expect(sharedNumbers([set(60, 8), set(62.5, 8)])).toBeNull();
    expect(sharedNumbers([set(60, 8), set(60, 6)])).toBeNull();
    expect(sharedNumbers([set(60, 8), set(60, 8, "failure")])).toBeNull();
    expect(sharedNumbers([set(60, 8), set(40, 10, "warmup")])).toBeNull(); // a warm-up after the work
    expect(sharedNumbers([set(40, 10, "warmup")])).toBeNull();
  });

  it("blank sets are no numbers", () => {
    expect(blankSets(2)).toEqual([set(null, null), set(null, null)]);
    expect(blankSets(0)).toHaveLength(1);
    expect(hasNumbers(blankSets(3))).toBe(false);
    expect(hasNumbers([set(null, null), set(null, 5)])).toBe(true);
    expect(hasNumbers(null)).toBe(false);
  });
});

describe("checking numbers from a request", () => {
  it("accepts kinds, kg weights and whole reps; working sets are the non-warm-ups", () => {
    const r = cleanLoadoutSets([{ kind: "warmup", weightKg: 40, reps: 10 }, { weightKg: 61.2349, reps: 7.6 }, { kind: "failure", weightKg: 0, reps: 12 }]);
    expect(r).toEqual({ ok: true, sets: [set(40, 10, "warmup"), set(61.2349, 8), set(0, 12, "failure")] });
    expect(r.ok && workingCount(r.sets!)).toBe(2);
  });

  it("treats nothing sent, or only blanks, as no numbers", () => {
    expect(cleanLoadoutSets(undefined)).toEqual({ ok: true, sets: null });
    expect(cleanLoadoutSets(null)).toEqual({ ok: true, sets: null });
    expect(cleanLoadoutSets([])).toEqual({ ok: true, sets: null });
    expect(cleanLoadoutSets([{ kind: "warmup" }, { weightKg: null, reps: 0 }])).toEqual({ ok: true, sets: null });
  });

  it("refuses what can't be a loadout", () => {
    const err = (v: unknown) => { const r = cleanLoadoutSets(v); return r.ok ? null : r.error; };
    expect(err("3x8")).toMatch(/list/);
    expect(err([5])).toMatch(/Invalid set/);
    expect(err([{ kind: "superset", reps: 8 }])).toMatch(/set type/);
    expect(err([{ weightKg: -5, reps: 8 }])).toMatch(/Weight/);
    expect(err([{ weightKg: "60", reps: 8 }])).toMatch(/Weight/);
    expect(err([{ weightKg: 5000, reps: 8 }])).toMatch(/Weight/);
    expect(err([{ weightKg: 60, reps: Infinity }])).toMatch(/Reps/);
    expect(err([{ weightKg: 60, reps: "8" }])).toMatch(/Reps/);
    expect(err(Array(MAX_LOADOUT_SETS + 1).fill({ reps: 8 }))).toMatch(/At most 20/);
    expect(err([{ kind: "warmup", weightKg: 40, reps: 10 }])).toMatch(/working set/);
  });
});

describe("units: stored in kg, shown in the user's unit", () => {
  it("an editor entry in lb is stored as kg and reads back the same", () => {
    const kg = toKg(135, "lb");
    const r = cleanLoadoutSets(sameForEverySet([], 3, kg, 5));
    expect(r.ok && r.sets![0].weightKg).toBeCloseTo(61.235, 3);
    expect(fmtWeight(kg, "lb")).toBe("135");
    expect(fmtWeight(kg, "kg")).toBe("61.2");
  });

  it("describes sets in the user's unit", () => {
    expect(describeSets([set(40, 10, "warmup"), set(60, 8), set(60, 8), set(60, 8)], "kg")).toBe("3 × 8 at 60 kg");
    expect(describeSets(sameForEverySet([], 3, toKg(135, "lb"), 5), "lb")).toBe("3 × 5 at 135 lb");
    expect(describeSets([set(60, 8), set(62.5, 6)], "kg")).toBe("60 × 8, 62.5 × 6 kg");
    expect(describeSets([set(60, 8), set(62.5, 6)], "lb")).toBe("132.3 × 8, 137.8 × 6 lb");
    expect(describeSets([set(null, 15), set(null, 15)], "kg")).toBe("2 × 15");
    expect(describeSets([set(null, 15), set(null, 12)], "kg")).toBe("15, 12 reps");
    expect(describeSets([set(60, null)], "kg")).toBe("1 × – at 60 kg");
    // Only some sets weighted: each weighted set carries the unit, so reps never read as weight.
    expect(describeSets([set(60, 8), set(null, 10)], "kg")).toBe("60 kg × 8, 10 reps");
    expect(describeSets(null, "kg")).toBe("");
  });
});

describe("the save prompt's comparison (SPEC §14)", () => {
  const BENCH = 1, OHP = 2, PLANK = 3, ROW = 4;
  const lift = (exerciseId: number, sets: LoadoutSet[] | null, logType: LoadoutBlockIn["logType"] = "weight_reps"): LoadoutBlockIn =>
    ({ kind: "lift", exerciseId, logType, sets });
  const loadout: LoadoutBlockIn[] = [
    lift(BENCH, [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(60, 8)]),
    { kind: "cardio", exerciseId: null, logType: null, sets: null },
    lift(OHP, [set(40, 8), set(40, 8)]),
  ];
  const benchDone = [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(60, 8)];
  const ohpDone = [set(40, 8), set(40, 8)];
  const differs = (workout: { exerciseId: number; sets: LoadoutSet[] }[], l = loadout, unit: "kg" | "lb" = "kg") =>
    matchWorkout(l, workout, unit).map(m => [m.exerciseId, m.differs]);

  it("doesn't ask when the working numbers match", () => {
    expect(differs([{ exerciseId: BENCH, sets: benchDone }, { exerciseId: OHP, sets: ohpDone }])).toEqual([[BENCH, false], [OHP, false]]);
  });

  it("asks when a weight, the reps or the number of sets changed", () => {
    expect(differs([{ exerciseId: BENCH, sets: [set(40, 10, "warmup"), set(62.5, 8), set(60, 8), set(60, 8)] }])).toEqual([[BENCH, true]]);
    expect(differs([{ exerciseId: BENCH, sets: [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(60, 7)] }])).toEqual([[BENCH, true]]);
    expect(differs([{ exerciseId: BENCH, sets: [...benchDone, set(60, 8)] }])).toEqual([[BENCH, true]]);
    expect(differs([{ exerciseId: BENCH, sets: benchDone.slice(0, 3) }])).toEqual([[BENCH, true]]);
  });

  it("looks at working sets only: a changed or extra warm-up, or a set marked as failure, isn't a new number", () => {
    expect(differs([{ exerciseId: BENCH, sets: [set(50, 5, "warmup"), set(45, 5, "warmup"), set(60, 8), set(60, 8), set(60, 8, "failure")] }]))
      .toEqual([[BENCH, false]]);
  });

  it("compares weights as the user sees them, so unit rounding isn't a change", () => {
    // 61.25 kg shows as 61.3, and a set ticked from that field is stored as 61.3.
    const l = [lift(BENCH, [set(61.25, 8)])];
    expect(differs([{ exerciseId: BENCH, sets: [set(61.3, 8)] }], l)).toEqual([[BENCH, false]]);
    expect(differs([{ exerciseId: BENCH, sets: [set(61.5, 8)] }], l)).toEqual([[BENCH, true]]);
    // 135 lb typed in the editor, 135 lb typed in the workout.
    const lb = [lift(BENCH, [set(toKg(135, "lb"), 5)])];
    expect(differs([{ exerciseId: BENCH, sets: [set(toKg(135, "lb") + 1e-9, 5)] }], lb, "lb")).toEqual([[BENCH, false]]);
    expect(differs([{ exerciseId: BENCH, sets: [set(toKg(140, "lb"), 5)] }], lb, "lb")).toEqual([[BENCH, true]]);
    expect(sameWorkingNumbers([set(null, 10)], [set(0, 10)], "kg")).toBe(false);
    expect(sameWorkingNumbers([set(null, 10)], [set(null, 10)], "kg")).toBe(true);
  });

  it("asks for an exercise the loadout has no numbers for yet", () => {
    const l = [lift(BENCH, null), lift(OHP, [set(null, null)])];
    expect(differs([{ exerciseId: BENCH, sets: benchDone }, { exerciseId: OHP, sets: ohpDone }], l)).toEqual([[BENCH, true], [OHP, true]]);
    expect(matchWorkout(l, [{ exerciseId: BENCH, sets: benchDone }], "kg")[0].before).toBeNull();
  });

  it("pairs exercises in order, ignoring reordering, skipped and added exercises, timed ones and cardio", () => {
    const l = [lift(BENCH, [set(60, 8)]), lift(PLANK, null, "time"), lift(BENCH, [set(50, 12)]), lift(OHP, [set(40, 8)])];
    const m = matchWorkout(l, [
      { exerciseId: ROW, sets: [set(50, 10)] }, // added: not in the loadout
      { exerciseId: PLANK, sets: [set(null, null)] },
      { exerciseId: BENCH, sets: [set(60, 8)] },
      { exerciseId: BENCH, sets: [set(52.5, 12)] },
    ], "kg"); // OHP skipped
    expect(m.map(x => [x.index, x.exerciseId, x.differs])).toEqual([[0, BENCH, false], [2, BENCH, true]]);
    expect(m[1].today).toEqual([set(52.5, 12)]);
  });

  it("pairs with a later block of the exercise when an earlier one has only warm-ups", () => {
    const m = matchWorkout([lift(BENCH, [set(60, 8)])], [
      { exerciseId: BENCH, sets: [set(40, 10, "warmup")] },
      { exerciseId: BENCH, sets: [set(62.5, 8)] },
    ], "kg");
    expect(m.map(x => [x.exerciseId, x.differs, x.today])).toEqual([[BENCH, true, [set(62.5, 8)]]]);
  });

  it("leaves out an exercise with only warm-ups done, and caps today's sets at the limit", () => {
    expect(matchWorkout([lift(BENCH, [set(60, 8)])], [{ exerciseId: BENCH, sets: [set(40, 10, "warmup")] }], "kg")).toEqual([]);
    const many = Array.from({ length: 25 }, () => set(60, 8));
    expect(matchWorkout([lift(BENCH, [set(60, 8)])], [{ exerciseId: BENCH, sets: many }], "kg")[0].today).toHaveLength(MAX_LOADOUT_SETS);
  });
});
