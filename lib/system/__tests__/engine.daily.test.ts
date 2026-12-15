import { describe, expect, it } from "vitest";
import { resolveDailyMapping, runEngine } from "../engine";
import { RULES } from "../rules";
import { EX, EXERCISES, cfg, eDaily, session, set, snap } from "./fixtures";

const kinds = (r: ReturnType<typeof runEngine>) => r.ledger.map(e => `${e.kind}:${e.day}:${e.xp}`);

describe("daily quest: clearing (SPEC §3)", () => {
  it("clears at exactly the rank-E targets and gives 100 XP", () => {
    const r = runEngine(snap([session("2026-12-01T10:00:00Z", eDaily("2026-12-01T10:30:00Z"))]), cfg(), "2026-12-01");
    expect(kinds(r)).toEqual(["daily_cleared:2026-12-01:100"]);
    expect(r.ledger[0].key).toBe("daily:2026-12-01");
    expect(r.state.totalXp).toBe(100);
    expect(r.today.status).toBe("cleared");
    expect(r.today.totals).toEqual({ pushup: 20, situp: 20, squat: 30, plank: 60 });
  });

  it.each([
    ["pushup", EX.pushup, 19],
    ["situp", EX.crunch, 19],
    ["squat", EX.squat, 29],
    ["plank", EX.plank, 59],
  ])("is not cleared when %s falls one short", (_part, exId, amount) => {
    const sets = eDaily("2026-12-01T10:30:00Z").map(s => (s.exerciseId === exId ? set(exId, amount, s.doneAt) : s));
    const r = runEngine(snap([session("2026-12-01T10:00:00Z", sets)]), cfg(), "2026-12-01");
    expect(r.ledger).toEqual([]);
    expect(r.today.status).toBe("open");
  });

  it("adds up sets across several sessions on the same day", () => {
    const r = runEngine(snap([
      session("2026-12-01T07:00:00Z", [set(EX.pushup, 10, "2026-12-01T07:01:00Z"), set(EX.crunch, 20, "2026-12-01T07:02:00Z"), set(EX.plank, 30, "2026-12-01T07:03:00Z")]),
      session("2026-12-01T19:00:00Z", [set(EX.pushup, 10, "2026-12-01T19:01:00Z"), set(EX.squat, 30, "2026-12-01T19:02:00Z"), set(EX.plank, 30, "2026-12-01T19:03:00Z")]),
    ]), cfg(), "2026-12-01");
    expect(kinds(r)).toEqual(["daily_cleared:2026-12-01:100"]);
  });

  it("ignores warm-up sets and sets of unmapped exercises", () => {
    const at = "2026-12-01T10:30:00Z";
    const sets = [
      ...eDaily(at).filter(s => s.exerciseId !== EX.pushup),
      set(EX.pushup, 10, at), set(EX.pushup, 10, at, "warmup"),
      set(EX.bench, 50, at), set(EX.barbellSquat, 50, at),
    ];
    const r = runEngine(snap([session("2026-12-01T10:00:00Z", sets)]), cfg(), "2026-12-01");
    expect(r.today.totals.pushup).toBe(10);
    expect(r.today.totals.squat).toBe(30);
    expect(r.today.status).toBe("open");
  });

  it("counts drop and failure sets (only warm-ups are excluded)", () => {
    const at = "2026-12-01T10:30:00Z";
    const sets = [...eDaily(at).filter(s => s.exerciseId !== EX.pushup), set(EX.pushup, 15, at, "failure"), set(EX.pushup, 5, at, "drop")];
    expect(runEngine(snap([session("2026-12-01T10:00:00Z", sets)]), cfg(), "2026-12-01").today.status).toBe("cleared");
  });

  it("a day can only be cleared once, however much is done", () => {
    const r = runEngine(snap([
      session("2026-12-01T07:00:00Z", eDaily("2026-12-01T07:30:00Z")),
      session("2026-12-01T19:00:00Z", eDaily("2026-12-01T19:30:00Z")),
    ]), cfg(), "2026-12-01");
    expect(r.state.totalXp).toBe(100);
  });

  it("falls back to the session start when a set has no done_at", () => {
    const sets = eDaily("2026-12-01T10:00:00Z").map(s => ({ ...s, doneAt: null }));
    const r = runEngine(snap([session("2026-12-02T09:00:00Z", sets)]), cfg(), "2026-12-02");
    expect(kinds(r)).toEqual(["daily_missed:2026-12-01:0", "daily_cleared:2026-12-02:100"]);
  });
});

describe("daily quest: days and time zones (SPEC §2, §3)", () => {
  it("a set at 23:59 local counts for that day, one at 00:01 for the next", () => {
    // Athens is UTC+2 in December: 23:59 local on Dec 1 is 21:59Z; 00:01 local on Dec 2 is 22:01Z.
    const tz = "Europe/Athens";
    const lateDec1 = eDaily("2026-12-01T21:59:00Z");
    const earlyDec2 = eDaily("2026-12-01T22:01:00Z");
    const r = runEngine(snap([session("2026-12-01T21:00:00Z", [...lateDec1, ...earlyDec2])]), cfg({ tz }), "2026-12-02");
    expect(kinds(r)).toEqual(["daily_cleared:2026-12-01:100", "daily_cleared:2026-12-02:100", "level_up:2026-12-02:0"]);
  });

  it("uses the local day, not the UTC day, west of UTC", () => {
    // 03:00Z on Dec 2 is 22:00 on Dec 1 in New York (UTC−5).
    const tz = "America/New_York";
    const r = runEngine(snap([session("2026-12-02T02:30:00Z", eDaily("2026-12-02T03:00:00Z"))]), cfg({ tz }), "2026-12-02");
    expect(kinds(r)).toEqual(["daily_cleared:2026-12-01:100"]);
    expect(r.today.status).toBe("open");
  });

  it("a session spanning midnight splits its sets between the two days", () => {
    const sets = [
      set(EX.pushup, 20, "2026-12-01T23:50:00Z"), set(EX.crunch, 20, "2026-12-01T23:55:00Z"),
      set(EX.squat, 30, "2026-12-02T00:05:00Z"), set(EX.plank, 60, "2026-12-02T00:10:00Z"),
    ];
    const r = runEngine(snap([session("2026-12-01T23:45:00Z", sets)]), cfg(), "2026-12-02");
    expect(r.ledger.filter(e => e.kind === "daily_cleared")).toEqual([]);
    expect(r.today.totals).toEqual({ pushup: 0, situp: 0, squat: 30, plank: 60 });
  });

  it("an unknown time zone falls back to UTC", () => {
    const r = runEngine(snap([session("2026-12-01T23:00:00Z", eDaily("2026-12-01T23:30:00Z"))]), cfg({ tz: "Not/AZone" }), "2026-12-01");
    expect(kinds(r)).toEqual(["daily_cleared:2026-12-01:100"]);
  });
});

describe("daily quest: start date, today and misses (SPEC §2)", () => {
  it("days before the start date never give XP (imported history)", () => {
    const history = ["2026-11-28", "2026-11-29", "2026-11-30"].map(d => session(`${d}T10:00:00Z`, eDaily(`${d}T10:30:00Z`), { source: "strong" }));
    const r = runEngine(snap(history, ["2026-11-30"]), cfg(), "2026-12-01");
    expect(r.ledger.every(e => e.day >= "2026-12-01")).toBe(true);
    expect(r.state.totalXp).toBe(0);
  });

  it("gives nothing when today is before the start date", () => {
    const r = runEngine(snap([session("2026-11-30T10:00:00Z", eDaily("2026-11-30T10:30:00Z"))]), cfg(), "2026-11-30");
    expect(r.ledger).toEqual([]);
    expect(r.today.status).toBe("not_started");
  });

  it("today is open until it ends; earlier uncleared days are recorded as missed with 0 XP", () => {
    // M3: Dec 1's miss gives a penalty quest on Dec 2 (not met by an E daily, so it fails; the XP
    // floor at level 1 makes that 0 XP). Dec 3's penalty quest is today's and still open.
    const r = runEngine(snap([session("2026-12-02T10:00:00Z", eDaily("2026-12-02T10:30:00Z"))]), cfg(), "2026-12-04");
    expect(kinds(r)).toEqual(["daily_missed:2026-12-01:0", "penalty_failed:2026-12-02:0", "daily_cleared:2026-12-02:100", "daily_missed:2026-12-03:0"]);
    expect(r.penalty).toMatchObject({ day: "2026-12-04", missedDay: "2026-12-03", status: "open" });
    expect(r.today.status).toBe("open");
  });

  it("ignores sets after today", () => {
    const r = runEngine(snap([session("2026-12-05T10:00:00Z", eDaily("2026-12-05T10:30:00Z"))]), cfg(), "2026-12-04");
    expect(r.state.totalXp).toBe(0);
  });

  it("a disabled System gives nothing", () => {
    const r = runEngine(snap([session("2026-12-01T10:00:00Z", eDaily("2026-12-01T10:30:00Z"))]), cfg({ enabled: false }), "2026-12-01");
    expect(r.ledger).toEqual([]);
    expect(r.today.status).toBe("disabled");
    expect(r.state.level).toBe(1);
  });

  it("rejects malformed days", () => {
    expect(() => runEngine(snap([]), cfg(), "2026-12-1")).toThrow();
    expect(() => runEngine(snap([]), cfg({ startDate: "12/01/2026" }), "2026-12-01")).toThrow();
  });

  it("rejects well-shaped but impossible calendar days", () => {
    expect(() => runEngine(snap([]), cfg({ startDate: "2026-02-30" }), "2026-03-03")).toThrow(/startDate/);
    expect(() => runEngine(snap([]), cfg({ startDate: "2026-02-01" }), "2026-02-31")).toThrow(/today/);
    expect(() => runEngine(snap([]), cfg({ startDate: "2028-02-29" }), "2028-03-01")).not.toThrow();
  });
});

describe("daily quest: weigh-in bonus (SPEC §3)", () => {
  it("a weigh-in gives +10 XP on its own day, cleared or not", () => {
    const r = runEngine(snap([session("2026-12-02T10:00:00Z", eDaily("2026-12-02T10:30:00Z"))], ["2026-12-01", "2026-12-02"]), cfg(), "2026-12-02");
    expect(kinds(r)).toEqual(["daily_missed:2026-12-01:0", "weigh_in:2026-12-01:10", "daily_cleared:2026-12-02:100", "weigh_in:2026-12-02:10"]);
    expect(r.state.totalXp).toBe(120);
  });

  it("only one weigh-in bonus per day, and none before the start date or after today", () => {
    const s = snap([], ["2026-11-30", "2026-12-01", "2026-12-03"]);
    s.bodyEntries.push({ id: 99, date: "2026-12-01", weightKg: 81 });
    const r = runEngine(s, cfg(), "2026-12-02");
    expect(r.ledger.filter(e => e.kind === "weigh_in").map(e => e.day)).toEqual(["2026-12-01"]);
  });
});

describe("daily quest: exercise mapping (SPEC §3)", () => {
  it("defaults to the built-in bodyweight exercises plus a custom 'Sit Up'", () => {
    expect(resolveDailyMapping(EXERCISES)).toEqual({
      pushup: [EX.pushup], situp: [EX.crunch, EX.sitUp], squat: [EX.squat], plank: [EX.plank],
    });
  });

  it("a custom 'sit up' matches regardless of case and spacing; built-ins need the exact name and equipment", () => {
    const ex = [
      ...EXERCISES.filter(e => e.id !== EX.sitUp),
      { id: 200, name: "  SIT UP ", equipment: "other", isBuiltin: false, createdBy: 1, logType: "reps", pattern: null, primaryMuscle: "abs" },
      { id: 201, name: "Push Up", equipment: "bodyweight", isBuiltin: false, createdBy: 1, logType: "reps", pattern: null, primaryMuscle: "chest" },
    ];
    const m = resolveDailyMapping(ex);
    expect(m.situp).toEqual([EX.crunch, 200]);
    expect(m.pushup).toEqual([EX.pushup]);
  });

  it("custom Sit Up sets count toward the sit-up part", () => {
    const at = "2026-12-01T10:30:00Z";
    const sets = [...eDaily(at).filter(s => s.exerciseId !== EX.crunch), set(EX.sitUp, 12, at), set(EX.crunch, 8, at)];
    expect(runEngine(snap([session("2026-12-01T10:00:00Z", sets)]), cfg(), "2026-12-01").today.status).toBe("cleared");
  });

  it("a config override by exercise id replaces that part's default (renamed exercise still counts)", () => {
    const at = "2026-12-01T10:30:00Z";
    const sets = [...eDaily(at).filter(s => s.exerciseId !== EX.squat), set(777, 30, at)];
    const s = snap([session("2026-12-01T10:00:00Z", sets)]);
    expect(runEngine(s, cfg(), "2026-12-01").today.status).toBe("open");
    const r = runEngine(s, cfg({ dailyMap: { squat: [777] } }), "2026-12-01");
    expect(r.today.status).toBe("cleared");
    expect(resolveDailyMapping(EXERCISES, { squat: [777] }).squat).toEqual([777]);
  });
});

describe("engine purity (SPEC §2)", () => {
  it("is deterministic and doesn't mutate its input", () => {
    const s = snap([session("2026-12-01T10:00:00Z", eDaily("2026-12-01T10:30:00Z"))], ["2026-12-02"]);
    const c = cfg({ tz: "Europe/Athens" });
    const before = JSON.stringify([s, c]);
    const a = runEngine(s, c, "2026-12-03");
    const b = runEngine(s, c, "2026-12-03");
    expect(a).toEqual(b);
    expect(JSON.stringify([s, c])).toBe(before);
  });

  it("today's targets are a copy, so editing them can't change the rules for later runs", () => {
    const before = RULES.dailyTargets.E.pushup;
    const r = runEngine(snap([]), cfg(), "2026-12-01");
    r.today.targets.pushup = 0;
    expect(RULES.dailyTargets.E.pushup).toBe(before);
    expect(runEngine(snap([]), cfg(), "2026-12-01").today.targets.pushup).toBe(before);
  });

  it("uses the rules it is given", () => {
    const rules = { ...RULES, dailyClearXp: 7 };
    const r = runEngine(snap([session("2026-12-01T10:00:00Z", eDaily("2026-12-01T10:30:00Z"))]), cfg(), "2026-12-01", rules);
    expect(r.state.totalXp).toBe(7);
  });
});
