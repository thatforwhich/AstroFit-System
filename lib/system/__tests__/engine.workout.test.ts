// SPEC §4: workout quests on free-form workouts (Show up, Effort, Loadout complete, Beat last time,
// New record) and momentum; SPEC §10b: cardio. December 2026: Tue 1 … Sun 6, Mon 7 … Sun 13, Mon 14.
// e1RM is Epley (lib/units.ts): 75 kg × 10 → 100, so against that reference a set's intensity is its weight.
import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import type { SnapshotExercise, SnapshotRoutine, SnapshotSession } from "../snapshot";
import { addDays } from "../../tz";
import { EX, EXERCISES, ROUTINES, benchSets, cardioBlock, cfg, eDaily, lift, session, set, snap, workout, workoutsOn } from "./fixtures";

type R = ReturnType<typeof runEngine>;
const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
const QUESTS = ["workout_show_up", "workout_effort", "workout_loadout", "workout_beat_last_time", "workout_record", "cardio"];
/** Workout-quest and cardio entries as "kind:day:xp". */
const quests = (r: R) => r.ledger.filter(e => QUESTS.includes(e.kind)).map(e => `${e.kind}:${e.day}:${e.xp}`);
const xp = (r: R, kind: string) => r.ledger.filter(e => e.kind === kind).map(e => e.xp);
const keys = (r: R, kind: string) => r.ledger.filter(e => e.kind === kind).map(e => e.key);

type Group = [exerciseId: number, kg: number, reps: number, sets?: number];
/** A finished session at `when` holding, for each group, `sets` (default 1) working sets at kg × reps. */
const lifting = (when: string, groups: Group[], extra: Partial<SnapshotSession> = {}) =>
  session(when, groups.flatMap(([ex, kg, reps, n = 1]) => Array.from({ length: n }, () => lift(ex, kg, reps, when))), extra);
/** One set of 75 × 10 per exercise on `day`: puts each one's best e1RM at 100. */
const ref100 = (day: string, ...exercises: number[]) => lifting(at(day), exercises.map(ex => [ex, 75, 10] as Group));

/** A second chest exercise, for the per-muscle cap. */
const INCLINE = 50;
const INCLINE_BENCH: SnapshotExercise = {
  id: INCLINE, name: "Incline Bench Press", equipment: "barbell", isBuiltin: true, createdBy: null, logType: "weight_reps", pattern: "h_push", primaryMuscle: "chest",
};

describe("workouts: what counts (SPEC §4)", () => {
  it("two finished sessions on one day are one workout: one Show up", () => {
    const r = runEngine(snap([workout(at("2026-12-01", 7)), workout(at("2026-12-01", 18))]), cfg(), "2026-12-01");
    expect(keys(r, "workout_show_up")).toEqual(["workout:2026-12-01"]);
    expect(xp(r, "workout_show_up")).toEqual([40]);
    expect(r.workout).toMatchObject({ loadedSets: 8, counts: true });
  });

  it("an unfinished session counts for nothing", () => {
    const r = runEngine(snap([workout(at("2026-12-01"), 6, { endedAt: null })]), cfg(), "2026-12-01");
    expect(quests(r)).toEqual([]);
    expect(r.workout).toMatchObject({ loadedSets: 0, counts: false, xp: 0 });
  });

  it("needs 4 working sets with a load (weight > 0, warm-ups excluded)", () => {
    const when = at("2026-12-01");
    const unloaded = [lift(EX.bench, 40, 10, when, { kind: "warmup" }), lift(EX.bench, 0, 10, when), set(EX.pushup, 20, when)];
    const r = runEngine(snap([session(when, [...benchSets(3, when), ...unloaded])]), cfg(), "2026-12-01");
    expect(quests(r)).toEqual([]);
    expect(r.workout).toMatchObject({ loadedSets: 3, minLoadedSets: 4, counts: false });
    // Drop and failure sets are working sets.
    const four = [...benchSets(2, when), lift(EX.bench, 50, 8, when, { kind: "drop" }), lift(EX.bench, 60, 6, when, { kind: "failure" }), ...unloaded];
    expect(runEngine(snap([session(when, four)]), cfg(), "2026-12-01").workout).toMatchObject({ loadedSets: 4, counts: true });
  });

  it("the bodyweight Daily Quest session never counts, however many sets it holds", () => {
    const when = at("2026-12-01");
    const r = runEngine(snap([session(when, [...eDaily(when), ...eDaily(when)], { name: "Daily Quest" })]), cfg(), "2026-12-01");
    expect(r.today.status).toBe("cleared");
    expect(quests(r)).toEqual([]);
    expect(r.workout).toMatchObject({ loadedSets: 0, counts: false });
  });

  it("loaded sets spread over two sessions that day count together", () => {
    const r = runEngine(snap([
      lifting(at("2026-12-01", 7), [[EX.bench, 60, 8, 2]]),
      lifting(at("2026-12-01", 19), [[EX.row, 50, 8, 2]]),
    ]), cfg(), "2026-12-01");
    expect(xp(r, "workout_show_up")).toEqual([40]);
    expect(r.workout).toMatchObject({ loadedSets: 4, counts: true });
  });
});

describe("workouts: the local day (SPEC §4)", () => {
  it("is the session's start in the user's zone, east of UTC (Europe/Athens, UTC+2)", () => {
    const late = workout("2026-12-01T21:30:00Z"); // 23:30 on Dec 1 in Athens
    const early = workout("2026-12-01T22:30:00Z"); // 00:30 on Dec 2 in Athens
    const athens = runEngine(snap([late, early]), cfg({ tz: "Europe/Athens" }), "2026-12-02");
    expect(keys(athens, "workout_show_up")).toEqual(["workout:2026-12-01", "workout:2026-12-02"]);
    // In UTC both are on Dec 1: one workout.
    expect(keys(runEngine(snap([late, early]), cfg(), "2026-12-02"), "workout_show_up")).toEqual(["workout:2026-12-01"]);
  });

  it("is the session's start in the user's zone, west of UTC (America/New_York, UTC−5)", () => {
    const evening = lifting("2026-12-01T23:00:00Z", [[EX.bench, 60, 8, 2]]); // 18:00 on Dec 1 in New York
    const late = lifting("2026-12-02T04:30:00Z", [[EX.bench, 60, 8, 2]]); // 23:30 on Dec 1
    const early = lifting("2026-12-02T05:30:00Z", [[EX.bench, 60, 8, 4]]); // 00:30 on Dec 2
    const ny = runEngine(snap([evening, late, early]), cfg({ tz: "America/New_York" }), "2026-12-02");
    expect(keys(ny, "workout_show_up")).toEqual(["workout:2026-12-01", "workout:2026-12-02"]);
    // In UTC, Dec 1 holds 2 loaded sets (no workout) and Dec 2 holds 6.
    expect(keys(runEngine(snap([evening, late, early]), cfg(), "2026-12-02"), "workout_show_up")).toEqual(["workout:2026-12-02"]);
  });

  it("is the day the session started, even when its sets are done after midnight", () => {
    const s = session("2026-12-01T23:40:00Z", benchSets(4, "2026-12-02T00:20:00Z"), { endedAt: "2026-12-02T00:50:00Z" });
    expect(keys(runEngine(snap([s]), cfg(), "2026-12-02"), "workout_show_up")).toEqual(["workout:2026-12-01"]);
  });

  it("decides whether a workout falls before the start date", () => {
    const s = workout("2026-11-30T23:30:00Z"); // 01:30 on Dec 1 in Athens
    expect(keys(runEngine(snap([s]), cfg({ tz: "Europe/Athens" }), "2026-12-01"), "workout_show_up")).toEqual(["workout:2026-12-01"]);
    expect(quests(runEngine(snap([s]), cfg(), "2026-12-01"))).toEqual([]);
  });
});

describe("Show up and momentum (SPEC §4)", () => {
  it("Show up is 40 × momentum, and momentum grows with each counted workout in the 14 days before", () => {
    // Weekly target 4: m = 1 + 0.5 × min(1, W ÷ 8), full from the 9th workout in a row. Rounded half up.
    const days = Array.from({ length: 10 }, (_, i) => addDays("2026-12-01", i));
    const r = runEngine(snap(workoutsOn(days)), cfg(), "2026-12-10");
    expect(xp(r, "workout_show_up")).toEqual([40, 43, 45, 48, 50, 53, 55, 58, 60, 60]);
  });

  it("depends on the weekly target in config", () => {
    // Dec 9 has 4 counted workouts in the 14 days before it.
    const sessions = workoutsOn(["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-07", "2026-12-09"]);
    const dec9 = (weeklyTarget: number) => runEngine(snap(sessions), cfg({ weeklyTarget }), "2026-12-09");
    expect(dec9(2).workout?.momentum).toBe(1.5); // 4 ÷ (2 × 2): at target pace
    expect(xp(dec9(2), "workout_show_up").at(-1)).toBe(60);
    expect(dec9(4).workout?.momentum).toBe(1.25); // 4 ÷ (2 × 4)
    expect(xp(dec9(4), "workout_show_up").at(-1)).toBe(50);
  });

  it("counts only counted workouts in the 14 days before", () => {
    // Weekly target 2: one workout in the window gives m = 1.125, Show up 45.
    const showUps = (sessions: SnapshotSession[], today: string) => xp(runEngine(snap(sessions), cfg({ weeklyTarget: 2 }), today), "workout_show_up");
    expect(showUps([workout(at("2026-12-01")), workout(at("2026-12-15"))], "2026-12-15")).toEqual([40, 45]); // 14 days before: inside
    expect(showUps([workout(at("2026-12-01")), workout(at("2026-12-16"))], "2026-12-16")).toEqual([40, 40]); // 15 days before: outside
    // Workouts that don't count (3 loaded sets) build nothing.
    expect(showUps([workout(at("2026-12-01"), 3), workout(at("2026-12-02"), 3), workout(at("2026-12-03"))], "2026-12-03")).toEqual([40]);
  });

  it("workouts before the start date or on paused days build none", () => {
    const pre = workoutsOn(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07"]);
    expect(xp(runEngine(snap(pre), cfg({ startDate: "2026-12-07" }), "2026-12-07"), "workout_show_up")).toEqual([40]);

    // Dec 2–3 paused: those workouts give nothing, and Dec 4 has one counted workout before it (target 2: ×1.125).
    const pauses = [{ start: "2026-12-02", end: "2026-12-03", declaredOn: "2026-12-01" }];
    const r = runEngine(snap(workoutsOn(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"])), cfg({ weeklyTarget: 2, pauses }), "2026-12-04");
    expect(r.ledger.filter(e => e.kind === "workout_show_up").map(e => `${e.day}:${e.xp}`)).toEqual(["2026-12-01:40", "2026-12-04:45"]);
    expect(r.workout).toMatchObject({ recentWorkouts: 1, momentum: 1.125 });
  });

  it("scales Show up, Effort and Loadout complete, not Beat last time or New record", () => {
    // Weekly target 1, so two workouts in the window give full momentum (×1.5) on Dec 3.
    const r = runEngine(snap([
      lifting(at("2026-12-01"), [[EX.bench, 75, 10, 4]]),
      lifting(at("2026-12-02"), [[EX.bench, 75, 10, 4]]),
      lifting(at("2026-12-03"), [[EX.bench, 80, 10, 4]], { routineId: 10 }), // Push Day: 3 lift sets
    ]), cfg({ weeklyTarget: 1 }), "2026-12-03");
    expect(quests(r)).toEqual([
      // Dec 1, ×1: the reference is the workout's own best (100), intensity 75: 4 × 10 ÷ 25 = 1.6 INOL → 40.
      "workout_show_up:2026-12-01:40", "workout_effort:2026-12-01:40",
      // Dec 2, ×1.25: the same against Dec 1's 100. Equal to last time: no beat, no record.
      "workout_show_up:2026-12-02:50", "workout_effort:2026-12-02:50",
      // Dec 3, ×1.5: intensity 80, 4 × 10 ÷ 20 = 2.0 INOL → 50 → 75; Loadout 37.5 → 38.
      // 80 × 10 beats 75 × 10 (+25) and its e1RM of 106.7 is a record (+50), neither scaled.
      "workout_show_up:2026-12-03:60", "workout_effort:2026-12-03:75", "workout_loadout:2026-12-03:38",
      "workout_beat_last_time:2026-12-03:25", "workout_record:2026-12-03:50",
    ]);
    expect(r.ledger.filter(e => e.day === "2026-12-03" && QUESTS.includes(e.kind)).map(e => e.key)).toEqual([
      "workout:2026-12-03", "workout:2026-12-03:effort", "workout:2026-12-03:loadout", `workout:2026-12-03:beat:${EX.bench}`, `workout:2026-12-03:record:${EX.bench}`,
    ]);
    expect(r.workout).toMatchObject({ counts: true, momentum: 1.5, recentWorkouts: 2, xp: 248 });
  });
});

describe("Effort (SPEC §4)", () => {
  // Intensity = 100 × weight ÷ reference e1RM (at most 95), INOL = reps ÷ (100 − intensity), set XP = 25 × INOL.
  const effort = (r: R) => xp(r, "workout_effort");

  it("works each set against the best e1RM before this day, history before the start date included", () => {
    // The best before Dec 1 is Nov 20's 75 × 10 (100), not the later 60 × 10 (80).
    // 80 × 5 is intensity 80: 5 ÷ 20 = 0.25 INOL, 6.25 XP a set; 4 sets → 25.
    const r = runEngine(snap([
      ref100("2026-11-20", EX.bench),
      lifting(at("2026-11-25"), [[EX.bench, 60, 10]]),
      lifting(at("2026-12-01"), [[EX.bench, 80, 5, 4]]),
    ]), cfg(), "2026-12-01");
    expect(effort(r)).toEqual([25]);
    expect(r.ledger.find(e => e.kind === "workout_effort")).toMatchObject({ key: "workout:2026-12-01:effort" });
    expect(r.ledger.find(e => e.kind === "workout_effort")?.reason).toMatch(/1\.00 INOL/);
  });

  it("with no history, the reference is the exercise's best e1RM in this workout", () => {
    // Best here: 75 × 10 → 100. 60 × 10 → 10 ÷ 40 = 0.25 (× 3); 75 × 10 → 10 ÷ 25 = 0.4. 1.15 INOL → 28.75 → 29.
    const r = runEngine(snap([lifting(at("2026-12-01"), [[EX.bench, 60, 10], [EX.bench, 75, 10], [EX.bench, 60, 10, 2]])]), cfg(), "2026-12-01");
    expect(effort(r)).toEqual([29]);
  });

  it("caps intensity at 95", () => {
    // Against 100, 95 × 1, 100 × 1 and 110 × 1 all count as 95: 1 ÷ 5 = 0.2 each; 120 × 2 → 0.4. 1.0 INOL → 25.
    const r = runEngine(snap([
      ref100("2026-11-30", EX.bench),
      lifting(at("2026-12-01"), [[EX.bench, 95, 1], [EX.bench, 100, 1], [EX.bench, 110, 1], [EX.bench, 120, 2]]),
    ]), cfg(), "2026-12-01");
    expect(effort(r)).toEqual([25]);
  });

  it("only working sets with a load and reps earn it", () => {
    // 4 × 80 × 5 against 100 → 25. The 90 × 5 warm-up would add 12.5; the rest have no load or no reps.
    const when = at("2026-12-01");
    const r = runEngine(snap([
      ref100("2026-11-30", EX.bench),
      session(when, [
        ...Array.from({ length: 4 }, () => lift(EX.bench, 80, 5, when)),
        lift(EX.bench, 90, 5, when, { kind: "warmup" }), lift(EX.bench, 0, 10, when), lift(EX.bench, 80, 0, when), ...eDaily(when),
      ]),
    ]), cfg(), "2026-12-01");
    expect(effort(r)).toEqual([25]);
  });

  it("stops at 2.0 INOL per exercise; the set that crosses it counts in full", () => {
    // Against 100, 80 × 15 → 15 ÷ 20 = 0.75: 0.75, 1.5, 2.25 (crosses, counts), then nothing.
    // Rows (another muscle) still earn: 80 × 5 → 0.25 each. 2.75 INOL → 68.75 → 69.
    const r = runEngine(snap([
      ref100("2026-11-30", EX.bench, EX.row),
      lifting(at("2026-12-01"), [[EX.bench, 80, 15, 4], [EX.row, 80, 5, 2]]),
    ]), cfg(), "2026-12-01");
    expect(effort(r)).toEqual([69]);
    expect(r.ledger.find(e => e.kind === "workout_effort")?.reason).toMatch(/2\.75 INOL/);
  });

  it("stops at 3.0 INOL per primary muscle, over exercises that share their first primary muscle", () => {
    // Bench and incline bench both start with chest; reference 100 for each.
    // Bench 80 × 18 → 0.9, 0.9 (chest 1.8); incline 80 × 15 → 0.75, 0.75 (chest 3.3: crossed, counts).
    // The third incline set and another bench set earn nothing, though neither exercise is at 2.0.
    // Row (upper back) 60 × 10 → 0.25. 3.55 INOL → 88.75 → 89.
    const r = runEngine(snap([
      ref100("2026-11-30", EX.bench, INCLINE, EX.row),
      lifting(at("2026-12-01"), [[EX.bench, 80, 18, 2], [INCLINE, 80, 15, 3], [EX.bench, 80, 18], [EX.row, 60, 10]]),
    ], [], { exercises: [...EXERCISES, INCLINE_BENCH] }), cfg(), "2026-12-01");
    expect(effort(r)).toEqual([89]);
    expect(r.ledger.find(e => e.kind === "workout_effort")?.reason).toMatch(/3\.55 INOL/);
  });

  it("is at most 150 before momentum", () => {
    // Five exercises on five muscles at 2.0 INOL each (4 × 80 × 10 against 100): 10 INOL, 250 XP → 150.
    // Weekly target 1: ×1, ×1.25, ×1.5. Dec 2 and 3 work against 106.7 (1.6 INOL each), still over 150.
    const five = [EX.bench, EX.row, EX.ohp, EX.deadlift, EX.barbellSquat];
    const big = (day: string) => lifting(at(day), five.map(ex => [ex, 80, 10, 4] as Group));
    const r = runEngine(snap([ref100("2026-11-30", ...five), big("2026-12-01"), big("2026-12-02"), big("2026-12-03")]), cfg({ weeklyTarget: 1 }), "2026-12-03");
    expect(effort(r)).toEqual([150, 188, 225]); // 187.5 → 188
  });

  it("matches the spec's calibration: a solid workout is about 285 XP before beats and records", () => {
    // 15 hard sets from a loadout on five muscles: per exercise 80 × 10 (0.5) and 2 × 80 × 5 (0.25) against 100,
    // 5.0 INOL → 125 XP. Full momentum: 60 + 187.5 → 188 + 37.5 → 38 = 286. A first workout back: 40 + 125 + 25 = 190.
    const five = [EX.bench, EX.row, EX.ohp, EX.deadlift, EX.barbellSquat];
    const hard = (day: string) => lifting(at(day), five.flatMap(ex => [[ex, 80, 10], [ex, 80, 5, 2]] as Group[]), { routineId: 30 });
    const routines: SnapshotRoutine[] = [{ id: 30, name: "Full body", liftSets: 15 }];
    const base = (r: R, day: string) => r.ledger
      .filter(e => e.day === day && ["workout_show_up", "workout_effort", "workout_loadout"].includes(e.kind))
      .reduce((n, e) => n + e.xp, 0);
    const easy = (day: string) => lifting(at(day), five.map(ex => [ex, 75, 10] as Group)); // keeps every reference at 100
    const full = runEngine(snap([easy("2026-12-01"), easy("2026-12-02"), hard("2026-12-03")], [], { routines }), cfg({ weeklyTarget: 1 }), "2026-12-03");
    expect(base(full, "2026-12-03")).toBe(286);
    const back = runEngine(snap([ref100("2026-11-30", ...five), hard("2026-12-03")], [], { routines }), cfg({ weeklyTarget: 1 }), "2026-12-03");
    expect(base(back, "2026-12-03")).toBe(190);
  });

  it("is rounded once, after momentum", () => {
    // Weekly target 1, so Dec 2 is ×1.25. Against Dec 1's 100: 80 × 5 → 0.25, 70 × 6 → 0.2 (× 3): 0.85 INOL, 21.25 XP.
    // 21.25 × 1.25 = 26.5625 → 27. Rounding the sets or the sum first would give 26.
    const r = runEngine(snap([
      lifting(at("2026-12-01"), [[EX.bench, 75, 10, 4]]),
      lifting(at("2026-12-02"), [[EX.bench, 80, 5], [EX.bench, 70, 6, 3]]),
    ]), cfg({ weeklyTarget: 1 }), "2026-12-02");
    expect(effort(r)).toEqual([40, 27]);
  });
});

describe("Loadout complete (SPEC §4)", () => {
  // Push Day (10) has 3 lift sets. Legs has 6; Run club has none.
  const routines: SnapshotRoutine[] = [...ROUTINES, { id: 20, name: "Legs", liftSets: 6 }, { id: 21, name: "Run club", liftSets: 0 }];
  const run = (sessions: SnapshotSession[]) => runEngine(snap(sessions, [], { routines }), cfg(), "2026-12-01");
  const loadout = (r: R) => r.ledger.filter(e => e.kind === "workout_loadout").map(e => `${e.key}:${e.xp}`);
  const when = at("2026-12-01");

  it("25 × momentum when a session started from a loadout has at least its working sets", () => {
    const r = run([workout(when, 4, { routineId: 10 })]);
    expect(loadout(r)).toEqual(["workout:2026-12-01:loadout:25"]);
    expect(r.ledger.find(e => e.kind === "workout_loadout")?.reason).toMatch(/Push Day/);
  });

  it("not with fewer working sets in that session; warm-ups don't count, bodyweight working sets do", () => {
    const warmups = [lift(EX.barbellSquat, 40, 5, when, { kind: "warmup" }), lift(EX.barbellSquat, 60, 3, when, { kind: "warmup" })];
    const five = Array.from({ length: 5 }, () => lift(EX.barbellSquat, 100, 5, when));
    expect(loadout(run([session(when, [...warmups, ...five], { routineId: 20 })]))).toEqual([]);
    expect(loadout(run([session(when, [...warmups, ...five, set(EX.squat, 20, when)], { routineId: 20 })]))).toEqual(["workout:2026-12-01:loadout:25"]);
  });

  it("counts the loadout session's own sets, not the day's", () => {
    // 6 loaded sets that day, only 3 of them in the Legs session.
    const r = run([
      lifting(at("2026-12-01", 8), [[EX.barbellSquat, 100, 5, 3]], { routineId: 20 }),
      lifting(at("2026-12-01", 18), [[EX.deadlift, 120, 5, 3]]),
    ]);
    expect(xp(r, "workout_show_up")).toEqual([40]);
    expect(loadout(r)).toEqual([]);
  });

  it("never for a loadout with no lift sets, or one that no longer exists", () => {
    expect(loadout(run([workout(when, 4, { routineId: 21 })]))).toEqual([]);
    expect(loadout(run([workout(when, 4, { routineId: 99 })]))).toEqual([]);
  });

  it("once a day, however many loadout sessions are complete", () => {
    expect(loadout(run([workout(at("2026-12-01", 8), 4, { routineId: 10 }), workout(at("2026-12-01", 18), 6, { routineId: 20 })])))
      .toEqual(["workout:2026-12-01:loadout:25"]);
  });
});

describe("Beat last time (SPEC §4)", () => {
  const prev = at("2026-11-30"); // before the start date: still history to compare with
  const now = at("2026-12-01");
  const beat = (r: R) => r.ledger.filter(e => e.kind === "workout_beat_last_time").map(e => `${e.key}:${e.xp}`);

  it("+25 per exercise for more weight at the same reps, or more reps at the same weight", () => {
    const r = runEngine(snap([
      lifting(prev, [[EX.bench, 60, 8], [EX.row, 50, 8], [EX.ohp, 40, 8]]),
      lifting(now, [[EX.bench, 62.5, 8], [EX.row, 50, 9], [EX.ohp, 40, 8], [EX.deadlift, 100, 5]]),
    ]), cfg(), "2026-12-01");
    expect(beat(r)).toEqual([`workout:2026-12-01:beat:${EX.bench}:25`, `workout:2026-12-01:beat:${EX.row}:25`]);
  });

  it("equal, or more weight for fewer reps, isn't a beat", () => {
    const r = runEngine(snap([
      lifting(prev, [[EX.bench, 60, 8], [EX.row, 50, 8]]),
      lifting(now, [[EX.bench, 60, 8, 2], [EX.row, 55, 6, 2]]),
    ]), cfg(), "2026-12-01");
    expect(beat(r)).toEqual([]);
  });

  it("compares with the last earlier day that had the exercise, counted or not", () => {
    const r = runEngine(snap([
      lifting(at("2026-11-20"), [[EX.bench, 100, 5]]),
      lifting(at("2026-11-25"), [[EX.bench, 80, 5]]),
      lifting(at("2026-12-01"), [[EX.bench, 85, 5, 4]]), // beats Nov 25, though not Nov 20
      lifting(at("2026-12-02"), [[EX.bench, 90, 5, 2]]), // 2 sets: no workout, but still the last time
      lifting(at("2026-12-03"), [[EX.bench, 87.5, 5, 4]]), // below Dec 2: no beat
      lifting(at("2026-12-04"), [[EX.bench, 92.5, 5, 4]]), // beats Dec 3
    ]), cfg(), "2026-12-04");
    expect(r.ledger.filter(e => e.kind === "workout_beat_last_time").map(e => e.day)).toEqual(["2026-12-01", "2026-12-04"]);
  });

  it("takes the day's top working set over all its sessions; warm-ups never count", () => {
    // Last time's top set is 60 × 8: its 100 × 1 warm-up doesn't count.
    const r = runEngine(snap([
      session(prev, [lift(EX.bench, 60, 8, prev), lift(EX.bench, 100, 1, prev, { kind: "warmup" })]),
      lifting(at("2026-12-01", 8), [[EX.bench, 60, 8, 2], [EX.bench, 20, 10]]),
      lifting(at("2026-12-01", 18), [[EX.bench, 62.5, 8, 2]]),
    ]), cfg(), "2026-12-01");
    expect(beat(r)).toEqual([`workout:2026-12-01:beat:${EX.bench}:25`]);
  });

  it("an exercise done for the first time beats nothing", () => {
    expect(beat(runEngine(snap([workout(now)]), cfg(), "2026-12-01"))).toEqual([]);
  });

  it("is at most +100 a workout", () => {
    const five = [EX.bench, EX.row, EX.ohp, EX.deadlift, EX.barbellSquat];
    const r = runEngine(snap([
      lifting(prev, five.map(ex => [ex, 50, 5] as Group)),
      lifting(now, five.map(ex => [ex, 50, 6] as Group)),
    ]), cfg(), "2026-12-01");
    expect(xp(r, "workout_beat_last_time")).toEqual([25, 25, 25, 25]);
  });
});

describe("New record (SPEC §4)", () => {
  const prev = at("2026-11-30");
  const now = at("2026-12-01");
  const records = (r: R) => r.ledger.filter(e => e.kind === "workout_record").map(e => `${e.key}:${e.xp}`);

  it("+50 when the day's best e1RM beats every earlier day, history before the start date included", () => {
    // 100 × 5 → 116.7; 110 × 3 → 121.
    const r = runEngine(snap([lifting(prev, [[EX.bench, 100, 5]]), lifting(now, [[EX.bench, 110, 3], [EX.bench, 60, 8, 3]])]), cfg(), "2026-12-01");
    expect(records(r)).toEqual([`workout:2026-12-01:record:${EX.bench}:50`]);
  });

  it("compares with every earlier day, not just the last", () => {
    const r = runEngine(snap([
      lifting(at("2026-11-20"), [[EX.bench, 120, 1]]),
      lifting(prev, [[EX.bench, 100, 1]]),
      lifting(now, [[EX.bench, 110, 1], [EX.bench, 60, 8, 3]]),
    ]), cfg(), "2026-12-01");
    expect(records(r)).toEqual([]);
    expect(xp(r, "workout_beat_last_time")).toEqual([25]); // it does beat last time
  });

  it("the first time an exercise is done is never a record, and warm-ups never count", () => {
    const r = runEngine(snap([
      session(prev, [lift(EX.row, 50, 5, prev), lift(EX.deadlift, 60, 5, prev, { kind: "warmup" })]),
      session(now, [
        lift(EX.bench, 100, 5, now), // first time
        lift(EX.row, 200, 5, now, { kind: "warmup" }), lift(EX.row, 50, 5, now), // the heavy row is a warm-up
        lift(EX.deadlift, 100, 5, now), lift(EX.deadlift, 100, 5, now), // only a warm-up before: a first time
      ]),
    ]), cfg(), "2026-12-01");
    expect(r.workout?.counts).toBe(true);
    expect(records(r)).toEqual([]);
  });

  it("only weight × reps exercises set one", () => {
    // Weighted push-ups (logged as reps) can beat last time, but not set a record.
    const r = runEngine(snap([lifting(prev, [[EX.pushup, 10, 10]]), lifting(now, [[EX.pushup, 20, 10, 4]])]), cfg(), "2026-12-01");
    expect(records(r)).toEqual([]);
    expect(xp(r, "workout_beat_last_time")).toEqual([25]);
  });

  it("is judged once a day, over all its sessions", () => {
    const r = runEngine(snap([
      lifting(prev, [[EX.bench, 100, 5]]),
      lifting(at("2026-12-01", 8), [[EX.bench, 105, 5, 2]]),
      lifting(at("2026-12-01", 18), [[EX.bench, 110, 5, 2]]),
    ]), cfg(), "2026-12-01");
    expect(records(r)).toEqual([`workout:2026-12-01:record:${EX.bench}:50`]);
  });

  it("is at most +150 a workout", () => {
    const four = [EX.bench, EX.row, EX.ohp, EX.deadlift];
    const r = runEngine(snap([lifting(prev, four.map(ex => [ex, 50, 5] as Group)), lifting(now, four.map(ex => [ex, 60, 5] as Group))]), cfg(), "2026-12-01");
    expect(xp(r, "workout_record")).toEqual([50, 50, 50]);
  });
});

describe("workout quests: where they don't apply (SPEC §2, §4, §6.5)", () => {
  // Bench 60 × 8 before the start date, then a heavier Push Day: Show up, Effort, Loadout, a beat and a record.
  const history = lifting(at("2026-11-30"), [[EX.bench, 60, 8]]);
  const pushDay = (day: string, sets = 4) => lifting(at(day), [[EX.bench, 70, 8, sets]], { routineId: 10 });
  const kinds = (r: R) => r.ledger.filter(e => QUESTS.includes(e.kind)).map(e => e.kind);

  it("all five apply on a counted day", () => {
    expect(kinds(runEngine(snap([history, pushDay("2026-12-01")]), cfg(), "2026-12-01")))
      .toEqual(["workout_show_up", "workout_effort", "workout_loadout", "workout_beat_last_time", "workout_record"]);
  });

  it("none on a day whose workout doesn't count, even with a complete loadout, a beat and a record", () => {
    const r = runEngine(snap([history, pushDay("2026-12-01", 3)]), cfg(), "2026-12-01");
    expect(quests(r)).toEqual([]);
    expect(r.workout).toMatchObject({ loadedSets: 3, counts: false, xp: 0 });
  });

  it("none before the start date", () => {
    const sessions = [history, pushDay("2026-12-05")];
    expect(quests(runEngine(snap(sessions), cfg({ startDate: "2026-12-07" }), "2026-12-07"))).toEqual([]);
    expect(runEngine(snap(sessions), cfg({ startDate: "2026-12-07" }), "2026-12-05").workout).toBeNull();
  });

  it("none on a paused day, though its sets are still history for later days", () => {
    const pauses = [{ start: "2026-12-02", end: "2026-12-02", declaredOn: "2026-12-01" }];
    const r = runEngine(snap([history, pushDay("2026-12-02")]), cfg({ pauses }), "2026-12-02");
    expect(r.paused).toBe(true);
    expect(quests(r)).toEqual([]);
    expect(r.workout).toMatchObject({ loadedSets: 4, counts: false, xp: 0 });
    expect(r.week?.workouts).toBe(0);
    // Dec 3 repeats the paused day's 70 × 8: no beat, no record.
    const next = runEngine(snap([history, pushDay("2026-12-02"), pushDay("2026-12-03")]), cfg({ pauses }), "2026-12-03");
    expect(kinds(next)).toEqual(["workout_show_up", "workout_effort", "workout_loadout"]);
  });

  it("nothing at all when the System is off", () => {
    const cardio = session(at("2026-12-01", 18), [], { cardio: [cardioBlock(30)] });
    const r = runEngine(snap([history, pushDay("2026-12-01"), cardio]), cfg({ enabled: false }), "2026-12-01");
    expect(r.ledger).toEqual([]);
    expect(r.workout).toBeNull();
  });
});

describe("today's workout (EngineResult.workout)", () => {
  // Bench 75 × 10 before the start date (e1RM 100), then counted workouts (4 × 60 × 8) on Dec 1, 3, 5 and 7.
  const before = [ref100("2026-11-30", EX.bench), ...workoutsOn(["2026-12-01", "2026-12-03", "2026-12-05", "2026-12-07"])];

  it("before a workout today: nothing done yet, momentum from the 14 days before", () => {
    const inProgress = workout(at("2026-12-08"), 5, { endedAt: null });
    const r = runEngine(snap([...before, inProgress]), cfg(), "2026-12-08");
    expect(r.workout).toMatchObject({ day: "2026-12-08", loadedSets: 0, minLoadedSets: 4, counts: false, momentum: 1.25, recentWorkouts: 4, xp: 0 });
  });

  it("after a workout today: it counts and holds the XP its quests gave", () => {
    // ×1.25: Show up 50; 80 × 5 against 100 is 0.25 INOL a set, 1.0 → 25 → 31.25 → 31.
    // No beat (last time 60 × 8) and no record (93.3 < 100).
    const r = runEngine(snap([...before, lifting(at("2026-12-08"), [[EX.bench, 80, 5, 4]])]), cfg(), "2026-12-08");
    expect(quests(r).filter(q => q.includes("2026-12-08"))).toEqual(["workout_show_up:2026-12-08:50", "workout_effort:2026-12-08:31"]);
    expect(r.workout).toMatchObject({ day: "2026-12-08", loadedSets: 4, minLoadedSets: 4, counts: true, momentum: 1.25, recentWorkouts: 4, xp: 81 });
  });

  it("a workout that doesn't count yet shows its loaded sets", () => {
    const r = runEngine(snap([...before, workout(at("2026-12-08"), 3)]), cfg(), "2026-12-08");
    expect(r.workout).toMatchObject({ loadedSets: 3, counts: false, xp: 0 });
  });
});

describe("cardio (SPEC §10b)", () => {
  const cardio = (when: string, ...minutes: number[]) => session(when, [], { cardio: minutes.map(m => cardioBlock(m)) });
  const entries = (r: R) => r.ledger.filter(e => e.kind === "cardio").map(e => `${e.key}:${e.xp}`);

  it("a finished block of at least 10 minutes gives 1 XP a minute", () => {
    const r = runEngine(snap([cardio(at("2026-12-01"), 25)]), cfg(), "2026-12-01");
    expect(entries(r)).toEqual(["cardio:2026-12-01:25"]);
    expect(r.ledger.find(e => e.kind === "cardio")?.reason).toMatch(/25 min/);
  });

  it("counts whole minutes, and only blocks of 10 minutes or more, each block on its own", () => {
    const r = runEngine(snap([
      cardio(at("2026-12-01"), 9 + 59 / 60), // 9:59: nothing
      cardio(at("2026-12-02"), 10), // 10:00 → 10
      cardio(at("2026-12-03"), 12.99, 6, 6), // 12:59 → 12; two 6-minute blocks give nothing
    ]), cfg(), "2026-12-03");
    expect(entries(r)).toEqual(["cardio:2026-12-02:10", "cardio:2026-12-03:12"]);
  });

  it("gives at most 45 a local day, across sessions", () => {
    const r = runEngine(snap([cardio(at("2026-12-01", 7), 30), cardio(at("2026-12-01", 18), 30), cardio(at("2026-12-02"), 60)]), cfg(), "2026-12-02");
    expect(entries(r)).toEqual(["cardio:2026-12-01:45", "cardio:2026-12-02:45"]);
  });

  it("falls on the session's start day in the user's zone", () => {
    const evening = cardio("2026-12-01T22:00:00Z", 30); // 17:00 on Dec 1 in New York
    const late = cardio("2026-12-02T04:00:00Z", 20); // 23:00 on Dec 1 in New York
    expect(entries(runEngine(snap([evening, late]), cfg({ tz: "America/New_York" }), "2026-12-02"))).toEqual(["cardio:2026-12-01:45"]);
    expect(entries(runEngine(snap([evening, late]), cfg(), "2026-12-02"))).toEqual(["cardio:2026-12-01:30", "cardio:2026-12-02:20"]);
    const athens = cardio("2026-12-01T22:30:00Z", 20); // 00:30 on Dec 2 in Athens
    expect(entries(runEngine(snap([athens]), cfg({ tz: "Europe/Athens" }), "2026-12-02"))).toEqual(["cardio:2026-12-02:20"]);
  });

  it("only from finished sessions", () => {
    const r = runEngine(snap([session(at("2026-12-01"), [], { endedAt: null, cardio: [cardioBlock(30)] })]), cfg(), "2026-12-01");
    expect(entries(r)).toEqual([]);
  });

  it("is never a workout: no Show up, momentum, weekly attendance or activity", () => {
    // Cardio every day from Dec 1 to 9, then the first workout on Dec 10.
    const days = Array.from({ length: 9 }, (_, i) => addDays("2026-12-01", i));
    const r = runEngine(snap([...days.map(d => cardio(at(d), 30)), workout(at("2026-12-10"))]), cfg(), "2026-12-10");
    expect(xp(r, "cardio")).toEqual(Array(9).fill(30));
    expect(keys(r, "workout_show_up")).toEqual(["workout:2026-12-10"]);
    expect(xp(r, "workout_show_up")).toEqual([40]); // ×1.0
    expect(r.workout).toMatchObject({ recentWorkouts: 0, momentum: 1 });
    expect(r.week?.workouts).toBe(1);
    // Cardio-only days are inactive: the 7-day decay warning came on Dec 7.
    expect(r.ledger.filter(e => e.kind === "decay_warning").map(e => e.day)).toEqual(["2026-12-07"]);
  });

  it("doesn't help a lifting session count", () => {
    const when = at("2026-12-01");
    const r = runEngine(snap([session(when, benchSets(3, when), { cardio: [cardioBlock(30)] })]), cfg(), "2026-12-01");
    expect(quests(r)).toEqual(["cardio:2026-12-01:30"]);
    expect(r.workout).toMatchObject({ loadedSets: 3, counts: false });
  });

  it("gives nothing before the start date or on paused days", () => {
    const pauses = [{ start: "2026-12-03", end: "2026-12-03", declaredOn: "2026-12-01" }];
    const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
    const r = runEngine(snap(days.map(d => cardio(at(d), 20))), cfg({ startDate: "2026-12-02", pauses }), "2026-12-04");
    expect(entries(r)).toEqual(["cardio:2026-12-02:20", "cardio:2026-12-04:20"]);
  });
});

describe("ledger keys", () => {
  it("stay unique over a long history with workouts every other day", () => {
    // Dec 1 to Mar 31: a daily every day; a workout every other day with heavier bench and rows each time
    // (beats and records), every fourth from a loadout, every third with a second session holding cardio;
    // a 30-minute run every fifth day.
    const sessions: SnapshotSession[] = [];
    const workoutDays: string[] = [];
    for (let d = "2026-12-01", n = 0; d <= "2027-03-31"; d = addDays(d, 1), n++) {
      sessions.push(session(at(d, 7), eDaily(at(d, 7)), { name: "Daily Quest" }));
      if (n % 2 === 0) {
        const w = n / 2;
        workoutDays.push(d);
        sessions.push(lifting(at(d, 17), [[EX.bench, 60 + w * 1.25, 8, 3], [EX.row, 50 + w, 8, 2]], { routineId: w % 4 === 0 ? 10 : null }));
        if (w % 3 === 0) sessions.push(lifting(at(d, 20), [[EX.ohp, 40 + w * 0.5, 5, 3]], { cardio: [cardioBlock(20)] }));
      }
      if (n % 5 === 0) sessions.push(session(at(d, 12), [], { cardio: [cardioBlock(30)] }));
    }
    const r = runEngine(snap(sessions), cfg({ weeklyTarget: 3 }), "2027-03-31");
    const all = r.ledger.map(e => e.key);
    expect(new Set(all).size).toBe(all.length);
    expect(r.ledger.filter(e => e.kind === "workout_show_up").map(e => e.day)).toEqual(workoutDays);
    expect(r.ledger.filter(e => e.kind.startsWith("workout_")).every(e => e.key.startsWith(`workout:${e.day}`))).toBe(true);
    expect(xp(r, "workout_beat_last_time").length).toBeGreaterThan(workoutDays.length);
    expect(xp(r, "workout_record").length).toBeGreaterThan(workoutDays.length);
  });
});
