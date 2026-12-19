// SPEC §10a: check-ins and advice. Every trigger and limit, through the pure module and the engine.
// December 2026: Tue 1, Mon 7, Mon 14, Wed 16. November: Mon 2, 9, 16, 23, 30.
import { describe, expect, it } from "vitest";
import type { WeighIn } from "../bodyweight";
import { CHECKIN_MESSAGES, CHECKIN_NAMES, FINISH_ADVICE, MOBILITY_ADVICE } from "../checkinText";
import { CHECKIN_KINDS, checkinDays, checkinEvents, mobilityToday, triggersOn, type CheckinInput, type ConfirmedCheckin } from "../checkins";
import { runEngine } from "../engine";
import { RULES, RULES_VERSION } from "../rules";
import { cfg, session, snap, workout, workoutsOn } from "./fixtures";
import { benchSets } from "./fixtures";

const days = (from: string, n: number) => Array.from({ length: n }, (_, i) => {
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + i);
  return d.toISOString().slice(0, 10);
});
const input = (over: Partial<CheckinInput> = {}): CheckinInput => ({
  startDate: "2026-11-02", today: "2026-12-16", paused: new Set(), counted: new Set(), effortByDay: new Map(),
  weighIns: [], target: null, confirmed: [], ...over,
});
const flat = (from: string, n: number, kg: number): WeighIn[] => days(from, n).map(date => ({ date, kg }));
const confirm = (day: string, kind: ConfirmedCheckin["kind"]): ConfirmedCheckin => ({ day, kind, at: `${day}T18:00:00Z` });
/** "day:kind" (with "+" when confirmed) for each day that has a check-in. */
const list = (i: CheckinInput) => [...checkinDays(i).values()].map(d => `${d.day}:${d.kind}${d.confirmed ? "+" : ""}`);

describe("check-ins: rules and words (SPEC §10a)", () => {
  it("numbers match the spec", () => {
    expect(RULES.checkins).toEqual({ xp: 10, perWeek: 3, restStreakDays: 3, restEffortFactor: 1.5, restEffortWeeks: 4, eatTrendDays: 14 });
    expect(RULES_VERSION).toBeGreaterThanOrEqual(7);
  });

  it("speaks the spec's messages, in the priority order Rest, Eat, Stretch", () => {
    expect(CHECKIN_KINDS).toEqual(["rest", "eat", "stretch"]);
    expect(CHECKIN_KINDS.map(k => CHECKIN_NAMES[k])).toEqual(["Rest", "Eat", "Stretch"]);
    expect(CHECKIN_MESSAGES).toEqual({
      rest: "Recovery is part of the work. Rest today.",
      eat: "Weight is behind target. Eat more.",
      stretch: "Five minutes of stretching before you leave.",
    });
    expect(FINISH_ADVICE).toEqual(["Eat a real meal with protein in the next few hours.", "Five minutes of stretching before you leave."]);
    expect(MOBILITY_ADVICE).toMatch(/mobility/);
  });
});

describe("check-ins: Rest", () => {
  it("fires the day after three days in a row with a counted workout", () => {
    const i = input({ counted: new Set(["2026-12-07", "2026-12-08", "2026-12-09"]) });
    expect(triggersOn("2026-12-10", i)).toEqual(["rest"]);
    expect(triggersOn("2026-12-09", i)).toEqual(["stretch"]); // the third day itself: only two before it
    expect(triggersOn("2026-12-11", i)).toEqual([]); // the run ended two days ago
  });

  it("needs all three days: a gap breaks the run", () => {
    expect(triggersOn("2026-12-10", input({ counted: new Set(["2026-12-06", "2026-12-08", "2026-12-09"]) }))).toEqual([]);
  });

  it("through the engine: workouts before the start date, on paused days or under four sets don't make a run", () => {
    // Fri 4 – Sun 6 December, then Monday 7 (a new week, so the three Stretch offers don't block it).
    const run = workoutsOn(["2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(runEngine(snap(run), cfg(), "2026-12-07").checkin).toEqual({ day: "2026-12-07", kind: "rest", confirmed: false });
    expect(runEngine(snap(run), cfg({ startDate: "2026-12-05" }), "2026-12-07").checkin).toBeNull();
    const pause = { start: "2026-12-05", end: "2026-12-05", declaredOn: "2026-11-30" };
    expect(runEngine(snap(run), cfg({ pauses: [pause] }), "2026-12-07").checkin).toBeNull();
    const short = [...workoutsOn(["2026-12-04", "2026-12-06"]), workout("2026-12-05T10:00:00Z", 3)];
    expect(runEngine(snap(short), cfg(), "2026-12-07").checkin).toBeNull();
  });

  // Four weeks of 100 Effort XP (one workout each Monday, Nov 9 – Nov 30): a weekly average of 100.
  const effort = (extra: [string, number][]) => new Map<string, number>([
    ["2026-11-09", 100], ["2026-11-16", 100], ["2026-11-23", 100], ["2026-11-30", 100], ...extra,
  ]);

  it("fires when this week's Effort XP before today reaches 1.5 × the weekly average of the 4 weeks before", () => {
    const i = input({ effortByDay: effort([["2026-12-07", 80], ["2026-12-08", 80]]) });
    expect(triggersOn("2026-12-09", i)).toEqual(["rest"]); // 160 ≥ 150
    expect(triggersOn("2026-12-08", i)).toEqual([]); // 80 before Tuesday; Tuesday's own effort waits for tomorrow
    expect(triggersOn("2026-12-09", input({ effortByDay: effort([["2026-12-07", 150]]) }))).toEqual(["rest"]); // exactly 1.5 ×
    expect(triggersOn("2026-12-09", input({ effortByDay: effort([["2026-12-07", 149]]) }))).toEqual([]);
  });

  it("counts the week from Monday: last week's effort doesn't carry over", () => {
    const i = input({ effortByDay: effort([["2026-12-05", 200], ["2026-12-06", 200]]) });
    expect(triggersOn("2026-12-08", i)).toEqual([]);
  });

  it("needs four full weeks since the start date, and some effort in them", () => {
    const i = input({ startDate: "2026-11-10", effortByDay: effort([["2026-12-07", 400]]) });
    expect(triggersOn("2026-12-09", i)).toEqual([]);
    expect(triggersOn("2026-12-09", input({ effortByDay: new Map([["2026-12-07", 400]]) }))).toEqual([]);
  });
});

describe("check-ins: Eat", () => {
  const gain = { goalKg: 80, ratePerWeek: 0.5, setOn: "2026-12-01" };

  it("fires with a gain target when the 14-day trend is behind its weekly rate", () => {
    expect(triggersOn("2026-12-16", input({ target: gain, weighIns: flat("2026-12-03", 14, 75) }))).toEqual(["eat"]);
  });

  it("doesn't fire on or ahead of the rate", () => {
    const rising = days("2026-12-03", 14).map((date, n) => ({ date, kg: 75 + 0.1 * n })); // 0.7 kg a week
    expect(triggersOn("2026-12-16", input({ target: gain, weighIns: rising }))).toEqual([]);
    const onRate = days("2026-12-03", 14).map((date, n) => ({ date, kg: 75 + (0.5 / 7) * n }));
    expect(triggersOn("2026-12-16", input({ target: gain, weighIns: onRate }))).toEqual([]);
  });

  it("reads only the last 14 days, not the 4 weeks the Progress screen uses", () => {
    // Up 5 kg over four weeks, flat for the last two: the 14-day trend is 0.
    const w = [{ date: "2026-11-20", kg: 70 }, { date: "2026-11-25", kg: 72 }, ...flat("2026-12-03", 14, 75)];
    expect(triggersOn("2026-12-16", input({ target: gain, weighIns: w }))).toEqual(["eat"]);
  });

  it("needs a target, set on or before the day, that aims to gain", () => {
    const w = flat("2026-12-03", 14, 75);
    expect(triggersOn("2026-12-16", input({ weighIns: w }))).toEqual([]);
    expect(triggersOn("2026-12-16", input({ target: { goalKg: 70, ratePerWeek: -0.5, setOn: "2026-12-01" }, weighIns: w }))).toEqual([]);
    const today = { ...gain, setOn: "2026-12-16" };
    expect(triggersOn("2026-12-15", input({ target: today, weighIns: w }))).toEqual([]);
    expect(triggersOn("2026-12-16", input({ target: today, weighIns: w }))).toEqual(["eat"]);
  });

  it("stops once the 7-day average reaches the goal", () => {
    expect(triggersOn("2026-12-16", input({ target: { ...gain, goalKg: 75 }, weighIns: flat("2026-12-03", 14, 75) }))).toEqual([]);
  });

  it("needs a trend: 3 weigh-ins spanning at least 7 days", () => {
    const two = [{ date: "2026-12-05", kg: 75 }, { date: "2026-12-15", kg: 75 }];
    expect(triggersOn("2026-12-16", input({ target: gain, weighIns: two }))).toEqual([]);
    expect(triggersOn("2026-12-16", input({ target: gain, weighIns: flat("2026-12-11", 6, 75) }))).toEqual([]); // 5 days apart
  });

  it("ignores weigh-ins after the day", () => {
    const w = [...flat("2026-12-03", 10, 75), { date: "2026-12-14", kg: 79 }];
    expect(triggersOn("2026-12-12", input({ target: gain, weighIns: w }))).toEqual(["eat"]);
  });
});

describe("check-ins: Stretch", () => {
  it("fires on a day with a counted workout, and not for a short one", () => {
    expect(runEngine(snap(workoutsOn(["2026-12-03"])), cfg(), "2026-12-03").checkin).toEqual({ day: "2026-12-03", kind: "stretch", confirmed: false });
    expect(runEngine(snap([workout("2026-12-03T10:00:00Z", 3)]), cfg(), "2026-12-03").checkin).toBeNull();
  });

  it("goes by the local day in the stored zone", () => {
    // 23:30 UTC on 2 December is 01:30 on 3 December in Athens.
    const s = [session("2026-12-02T23:30:00Z", benchSets(4, "2026-12-02T23:40:00Z"))];
    expect(runEngine(snap(s), cfg({ tz: "Europe/Athens" }), "2026-12-03").checkin?.kind).toBe("stretch");
    expect(runEngine(snap(s), cfg({ tz: "UTC" }), "2026-12-03").checkin).toBeNull();
  });
});

describe("check-ins: one a day, three a week", () => {
  it("offers the first trigger in the order Rest, Eat, Stretch", () => {
    const counted = new Set(["2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"]);
    const eat = { target: { goalKg: 80, ratePerWeek: 0.5, setOn: "2026-12-01" }, weighIns: flat("2026-12-03", 14, 75) };
    expect(triggersOn("2026-12-16", input({ counted, ...eat }))).toEqual(["rest", "eat", "stretch"]);
    expect(list(input({ startDate: "2026-12-16", counted, ...eat }))).toEqual(["2026-12-16:rest"]);
    expect(list(input({ startDate: "2026-12-16", counted: new Set(["2026-12-16"]), ...eat }))).toEqual(["2026-12-16:eat"]);
  });

  it("stops at three a week and starts again on Monday", () => {
    // A workout every day from Monday 7 December: Stretch Mon–Wed, then the week is full.
    const r = runEngine(snap(workoutsOn(days("2026-12-07", 4))), cfg({ startDate: "2026-12-07" }), "2026-12-10");
    expect(r.checkin).toBeNull();
    expect(list(input({ startDate: "2026-12-07", today: "2026-12-14", counted: new Set(days("2026-12-07", 7)) })))
      .toEqual(["2026-12-07:stretch", "2026-12-08:stretch", "2026-12-09:stretch", "2026-12-14:rest"]);
  });

  it("paused days have none and don't use the week's three", () => {
    const counted = new Set(["2026-12-07", "2026-12-09", "2026-12-10", "2026-12-11"]);
    expect(list(input({ startDate: "2026-12-07", today: "2026-12-11", counted, paused: new Set(["2026-12-08"]) })))
      .toEqual(["2026-12-07:stretch", "2026-12-09:stretch", "2026-12-10:stretch"]);
  });

  it("nothing before the start date, and nothing while the System is off", () => {
    expect(list(input({ startDate: "2026-12-10", today: "2026-12-11", counted: new Set(["2026-12-08", "2026-12-09"]) }))).toEqual([]);
    const off = runEngine(snap(workoutsOn(["2026-12-03"])), cfg({ enabled: false }), "2026-12-03");
    expect(off.checkin).toBeNull();
    expect(off.mobility).toBe(false);
  });
});

describe("check-ins: confirming (+10 XP that day)", () => {
  it("gives 10 XP on the day for a confirmed check-in, and nothing for one left unconfirmed", () => {
    const history = snap(workoutsOn(["2026-12-02", "2026-12-03"]));
    const r = runEngine(history, cfg({ checkins: [confirm("2026-12-03", "stretch")] }), "2026-12-04");
    expect(r.ledger.filter(e => e.kind === "checkin")).toEqual([{ key: "checkin:2026-12-03", day: "2026-12-03", kind: "checkin", xp: 10, reason: "Check-in: Stretch" }]);
    const none = runEngine(history, cfg(), "2026-12-04");
    expect(none.ledger.some(e => e.kind === "checkin")).toBe(false);
    expect(r.state.totalXp - none.state.totalXp).toBe(10);
  });

  it("today's check-in shows as confirmed", () => {
    const r = runEngine(snap(workoutsOn(["2026-12-03"])), cfg({ checkins: [confirm("2026-12-03", "stretch")] }), "2026-12-03");
    expect(r.checkin).toEqual({ day: "2026-12-03", kind: "stretch", confirmed: true });
  });

  it("a confirmed check-in keeps its kind and its XP when later data changes the day's trigger", () => {
    // Eat was confirmed on the 16th; the trend has since caught up, and only Stretch would fire now.
    const i = input({ startDate: "2026-12-16", counted: new Set(["2026-12-16"]), confirmed: [confirm("2026-12-16", "eat")] });
    expect(list(i)).toEqual(["2026-12-16:eat+"]);
    expect(checkinEvents(checkinDays(i)).map(e => e.reason)).toEqual(["Check-in: Eat"]);
  });

  it("confirmed check-ins keep their place in the week; the others fill what's left of the three", () => {
    const i = input({
      startDate: "2026-12-07", today: "2026-12-10", counted: new Set(days("2026-12-07", 3)), confirmed: [confirm("2026-12-10", "rest")],
    });
    expect(list(i)).toEqual(["2026-12-07:stretch", "2026-12-08:stretch", "2026-12-10:rest+"]);
  });

  it("ignores confirmations outside the start date and today, on paused days, beyond three a week, doubled or of unknown kinds", () => {
    const i = input({
      startDate: "2026-12-07", today: "2026-12-14", paused: new Set(["2026-12-12"]),
      confirmed: [
        confirm("2026-12-06", "rest"), confirm("2026-12-15", "rest"), confirm("2026-12-12", "eat"),
        confirm("2026-12-07", "stretch"), confirm("2026-12-07", "eat"),
        confirm("2026-12-08", "stretch"), confirm("2026-12-09", "stretch"), confirm("2026-12-10", "stretch"),
        { day: "2026-12-14", kind: "nap" as ConfirmedCheckin["kind"], at: "2026-12-14T09:00:00Z" },
      ],
    });
    expect(list(i)).toEqual(["2026-12-07:stretch+", "2026-12-08:stretch+", "2026-12-09:stretch+"]);
    expect(checkinEvents(checkinDays(i)).reduce((n, e) => n + e.xp, 0)).toBe(30);
  });
});

describe("advice without XP", () => {
  it("suggests light mobility work on a rest day after a counted workout", () => {
    expect(mobilityToday("2026-12-04", new Set(["2026-12-03"]))).toBe(true);
    expect(mobilityToday("2026-12-04", new Set(["2026-12-03", "2026-12-04"]))).toBe(false);
    expect(mobilityToday("2026-12-04", new Set(["2026-12-02"]))).toBe(false);
    expect(runEngine(snap(workoutsOn(["2026-12-03"])), cfg(), "2026-12-04").mobility).toBe(true);
  });

  it("check-ins and advice are never pushed or shown as popups", async () => {
    const { POPUP_KINDS } = await import("../service");
    expect(POPUP_KINDS).not.toContain("checkin");
  });
});
