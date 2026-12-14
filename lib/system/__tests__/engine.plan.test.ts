// SPEC §4: plan quests. December 2026: Mon 7, Tue 8, Wed 9, Thu 10 … Sun 13, Mon 14.
import { describe, expect, it } from "vitest";
import { runEngine } from "../engine";
import { beats } from "../lifts";
import { EX, benchSets, cfg, lift, program, session, snap } from "./fixtures";

const MON_PUSH = program([[1, 10]]); // Monday: Push Day (3 prescribed sets)
const start = cfg({ startDate: "2026-12-07" });
const planEntries = (r: ReturnType<typeof runEngine>) =>
  r.ledger.filter(e => e.kind.startsWith("plan_")).map(e => `${e.kind}:${e.day}:${e.xp}`);
const push = (startedAt: string, sets = benchSets(3, startedAt), extra = {}) => session(startedAt, sets, { routineId: 10, ...extra });

describe("plan quests: training days", () => {
  it("weekdays use 0 = Sunday, like upstream's Today page", () => {
    const sun = program([[0, 10]]);
    const r = runEngine(snap([push("2026-12-13T10:00:00Z")], [], { activeProgram: sun }), start, "2026-12-13");
    expect(r.plan).toMatchObject({ day: "2026-12-13", routineId: 10, routineName: "Push Day", status: "cleared" });
  });

  it("a rest day has no plan quest", () => {
    const r = runEngine(snap([], [], { activeProgram: MON_PUSH }), start, "2026-12-08");
    expect(r.plan).toBeNull();
  });

  it("no active program means no plan quests", () => {
    const r = runEngine(snap([push("2026-12-07T10:00:00Z")]), start, "2026-12-09");
    expect(planEntries(r)).toEqual([]);
    expect(r.plan).toBeNull();
  });

  it("days before the active program was created are not training days", () => {
    const r = runEngine(snap([], [], { activeProgram: program([[1, 10]], "2026-12-10T08:00:00Z") }), start, "2026-12-14");
    expect(planEntries(r)).toEqual([]);
    expect(r.plan?.day).toBe("2026-12-14");
  });

  it("days before the start date never give plan XP", () => {
    const r = runEngine(snap([push("2026-11-30T10:00:00Z")], [], { activeProgram: MON_PUSH }), start, "2026-12-01");
    expect(r.ledger).toEqual([]);
  });
});

describe("plan quests: Show up and Full volume", () => {
  it("a finished session of that day's routine clears Show up (150) and Full volume (+50)", () => {
    const r = runEngine(snap([push("2026-12-07T10:00:00Z")], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(planEntries(r)).toEqual(["plan_show_up:2026-12-07:150", "plan_full_volume:2026-12-07:50"]);
    expect(r.ledger.find(e => e.kind === "plan_show_up")?.key).toBe("plan:2026-12-07");
    expect(r.plan).toMatchObject({ status: "cleared", madeUp: false, doneOn: "2026-12-07" });
  });

  it("an unfinished session doesn't count", () => {
    const r = runEngine(snap([push("2026-12-07T10:00:00Z", undefined, { endedAt: null })], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(planEntries(r)).toEqual([]);
    expect(r.plan?.status).toBe("open");
  });

  it("a session of a different routine (or none) doesn't count", () => {
    const r = runEngine(snap([
      push("2026-12-07T10:00:00Z", undefined, { routineId: 11 }),
      push("2026-12-07T12:00:00Z", undefined, { routineId: null }),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(planEntries(r)).toEqual([]);
  });

  it("Full volume needs the prescribed working sets; warm-ups don't count", () => {
    const at = "2026-12-07T10:00:00Z";
    const r = runEngine(snap([push(at, [...benchSets(2, at), lift(EX.bench, 40, 8, at, { kind: "warmup" })])], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(planEntries(r)).toEqual(["plan_show_up:2026-12-07:150"]);
  });

  it("uses the session's local day in the user's time zone", () => {
    // 23:30 on Monday in New York is 04:30 UTC on Tuesday.
    const late = push("2026-12-08T04:30:00Z");
    const ny = runEngine(snap([late], [], { activeProgram: MON_PUSH }), cfg({ startDate: "2026-12-07", tz: "America/New_York" }), "2026-12-08");
    expect(planEntries(ny)).toEqual(["plan_show_up:2026-12-07:150", "plan_full_volume:2026-12-07:50"]);
    const utc = runEngine(snap([late], [], { activeProgram: MON_PUSH }), start, "2026-12-08");
    expect(planEntries(utc)).toEqual(["plan_show_up:2026-12-08:150"]); // a make-up in UTC
  });
});

describe("plan quests: make-up window", () => {
  it("done the next day still clears Show up, but nothing else", () => {
    const tue = "2026-12-08T10:00:00Z";
    const sets = [...benchSets(3, tue), lift(EX.bench, 200, 1, tue)];
    const r = runEngine(snap([push("2026-11-30T10:00:00Z"), push(tue, sets)], [], { activeProgram: MON_PUSH }), start, "2026-12-08");
    expect(planEntries(r)).toEqual(["plan_show_up:2026-12-08:150"]);
    expect(r.ledger.find(e => e.kind === "plan_show_up")).toMatchObject({ key: "plan:2026-12-07", reason: "Made up planned session: Push Day" });
    expect(r.makeUp).toMatchObject({ day: "2026-12-07", status: "cleared", madeUp: true, doneOn: "2026-12-08" });
  });

  it("the day after a missed session offers the make-up", () => {
    const r = runEngine(snap([], [], { activeProgram: MON_PUSH }), start, "2026-12-08");
    expect(r.makeUp).toMatchObject({ day: "2026-12-07", status: "open" });
    expect(planEntries(r)).toEqual([]);
  });

  it("when the window passes the miss is recorded (0 XP until penalties in M3)", () => {
    const r = runEngine(snap([], [], { activeProgram: MON_PUSH }), start, "2026-12-09");
    expect(planEntries(r)).toEqual(["plan_missed:2026-12-08:0"]);
    expect(r.makeUp).toBeNull();
  });

  it("two days late is too late", () => {
    const r = runEngine(snap([push("2026-12-09T10:00:00Z")], [], { activeProgram: MON_PUSH }), start, "2026-12-09");
    expect(planEntries(r)).toEqual(["plan_missed:2026-12-08:0"]);
  });

  it("a session can't be both the next day's own plan and a make-up", () => {
    const monTue = program([[1, 10], [2, 10]]);
    const r = runEngine(snap([push("2026-12-08T10:00:00Z")], [], { activeProgram: monTue }), start, "2026-12-09");
    expect(planEntries(r)).toEqual(["plan_missed:2026-12-08:0", "plan_show_up:2026-12-08:150", "plan_full_volume:2026-12-08:50"]);
    expect(r.ledger.find(e => e.kind === "plan_missed")?.key).toBe("plan:2026-12-07");
  });

  it("two sessions the next day clear both the make-up and that day's plan", () => {
    const monTue = program([[1, 10], [2, 10]]);
    const r = runEngine(snap([push("2026-12-08T08:00:00Z"), push("2026-12-08T18:00:00Z")], [], { activeProgram: monTue }), start, "2026-12-08");
    expect(r.ledger.filter(e => e.kind === "plan_show_up").map(e => e.key)).toEqual(["plan:2026-12-07", "plan:2026-12-08"]);
  });
});

describe("plan quests: Beat last time", () => {
  const prev = "2026-11-30T10:00:00Z"; // before the start date: still used for comparisons
  const now = "2026-12-07T10:00:00Z";
  const run = (before: [number, number, number][], after: [number, number, number][]) => runEngine(snap([
    session(prev, before.map(([ex, kg, reps]) => lift(ex, kg, reps, prev))),
    push(now, after.map(([ex, kg, reps]) => lift(ex, kg, reps, now))),
  ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
  const beatXp = (r: ReturnType<typeof runEngine>) => r.ledger.filter(e => e.kind === "plan_beat_last_time").map(e => e.xp);

  it("more weight at the same reps, or more reps at the same weight: +25 each", () => {
    const r = run([[EX.bench, 60, 8], [EX.row, 50, 8]], [[EX.bench, 62.5, 8], [EX.row, 50, 9]]);
    expect(beatXp(r)).toEqual([25, 25]);
    expect(r.ledger.find(e => e.kind === "plan_beat_last_time")?.key).toBe(`plan:2026-12-07:beat:${EX.bench}`);
  });

  it("equal, or more weight for fewer reps, doesn't beat it", () => {
    expect(beatXp(run([[EX.bench, 60, 8], [EX.row, 50, 8]], [[EX.bench, 60, 8], [EX.row, 55, 6]]))).toEqual([]);
  });

  it("compares top working sets, ignoring warm-ups", () => {
    const r = runEngine(snap([
      session(prev, [lift(EX.bench, 60, 8, prev), lift(EX.bench, 100, 1, prev, { kind: "warmup" })]),
      push(now, [lift(EX.bench, 62.5, 8, now), lift(EX.bench, 20, 10, now)]),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(beatXp(r)).toEqual([25]);
  });

  it("an exercise done for the first time can't beat anything", () => {
    expect(beatXp(run([], [[EX.bench, 60, 8]]))).toEqual([]);
  });

  it("caps at +100", () => {
    const ex = [EX.bench, EX.row, EX.ohp, EX.deadlift, EX.barbellSquat];
    const r = run(ex.map(e => [e, 50, 5]), ex.map(e => [e, 50, 6]));
    expect(beatXp(r)).toEqual([25, 25, 25, 25]);
  });

  it("beats() reads as at least as good on both, better on one", () => {
    expect(beats({ weightKg: 60, reps: 9 }, { weightKg: 60, reps: 8 })).toBe(true);
    expect(beats({ weightKg: 61, reps: 8 }, { weightKg: 60, reps: 8 })).toBe(true);
    expect(beats({ weightKg: 61, reps: 9 }, { weightKg: 60, reps: 8 })).toBe(true);
    expect(beats({ weightKg: 61, reps: 7 }, { weightKg: 60, reps: 8 })).toBe(false);
    expect(beats({ weightKg: 60, reps: 8 }, { weightKg: 60, reps: 8 })).toBe(false);
    expect(beats({ weightKg: 0, reps: 21 }, { weightKg: 0, reps: 20 })).toBe(true); // bodyweight
  });
});

describe("plan quests: New record (e1RM)", () => {
  const prev = "2026-11-30T10:00:00Z";
  const now = "2026-12-07T10:00:00Z";
  const recordXp = (r: ReturnType<typeof runEngine>) => r.ledger.filter(e => e.kind === "plan_record").map(e => e.xp);

  it("a higher e1RM than every earlier session gives +50", () => {
    // 100 × 5 → e1RM 116.7; 110 × 3 → 121.
    const r = runEngine(snap([
      session(prev, [lift(EX.bench, 100, 5, prev)]),
      push(now, [lift(EX.bench, 110, 3, now), ...benchSets(2, now)]),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(recordXp(r)).toEqual([50]);
    expect(r.ledger.find(e => e.kind === "plan_record")?.key).toBe(`plan:2026-12-07:record:${EX.bench}`);
  });

  it("compares against every earlier session, not just the last one", () => {
    const r = runEngine(snap([
      session("2026-11-20T10:00:00Z", [lift(EX.bench, 120, 1, "2026-11-20T10:00:00Z")]),
      session(prev, [lift(EX.bench, 100, 1, prev)]),
      push(now, [lift(EX.bench, 110, 1, now)]),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(recordXp(r)).toEqual([]);
  });

  it("the first time doing an exercise isn't a record, and warm-ups never count", () => {
    const r = runEngine(snap([
      session(prev, [lift(EX.row, 50, 5, prev)]),
      push(now, [lift(EX.bench, 100, 5, now), lift(EX.row, 200, 5, now, { kind: "warmup" }), lift(EX.row, 50, 5, now)]),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(recordXp(r)).toEqual([]);
  });

  it("only weight × reps exercises can set one", () => {
    const r = runEngine(snap([
      session(prev, [lift(EX.pushup, 10, 10, prev)]),
      push(now, [lift(EX.pushup, 20, 10, now)]),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(recordXp(r)).toEqual([]);
  });

  it("caps at +150", () => {
    const ex = [EX.bench, EX.row, EX.ohp, EX.deadlift];
    const r = runEngine(snap([
      session(prev, ex.map(e => lift(e, 50, 5, prev))),
      push(now, ex.map(e => lift(e, 60, 5, now))),
    ], [], { activeProgram: MON_PUSH }), start, "2026-12-07");
    expect(recordXp(r)).toEqual([50, 50, 50]);
  });
});
