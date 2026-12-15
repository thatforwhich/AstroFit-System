// R4: what the workout screen's live strip and the finish tally say (SPEC §4, §14). Projections
// come from the real projectSession over synthetic histories. December 2026: Tue 15 is today.
import { describe, expect, it } from "vitest";
import { projectSession, type Projection } from "../projection";
import { xpForLevel } from "../rules";
import type { SnapshotSession } from "../snapshot";
import { blockedNote, levelAt, levelSteps, liveChips, setXpText, tallyLines, times } from "../workoutView";
import { EX, benchSets, cardioBlock, cfg, lift, session, snap, workoutsOn } from "./fixtures";

const TODAY = "2026-12-15";
const at = (h = 10) => `${TODAY}T${String(h).padStart(2, "0")}:00:00Z`;
const history = () => workoutsOn(["2026-12-08", "2026-12-10"]); // momentum ×1.125
const project = (sessions: SnapshotSession[], s: SnapshotSession, config = cfg()): Projection =>
  projectSession(snap([...sessions, s]), s.id, config, TODAY, at(11))!;
const live = (sets = benchSets(6, at()), extra: Partial<SnapshotSession> = {}) => session(at(), sets, { endedAt: null, ...extra });

describe("live strip (SPEC §14)", () => {
  it("counts Show up's sets until the workout counts, then lights it", () => {
    const three = project(history(), live(benchSets(3, at())));
    expect(liveChips(three)[0]).toEqual({ key: "show", text: "Show up · 3 / 4 sets", tone: "plain" });
    const six = project(history(), live());
    expect(liveChips(six)[0]).toEqual({ key: "show", text: "Show up", tone: "ok" });
  });

  it("shows the loadout's sets while in progress and gold once complete; no chip without a loadout", () => {
    const two = project(history(), live(benchSets(2, at()), { routineId: 10 }));
    expect(liveChips(two).find(c => c.key === "loadout")).toEqual({ key: "loadout", text: "Loadout · 2 / 3", tone: "live" });
    const four = project(history(), live(benchSets(4, at()), { routineId: 10 }));
    expect(liveChips(four).find(c => c.key === "loadout")).toEqual({ key: "loadout", text: "Loadout · 4 / 3", tone: "ok" });
    expect(liveChips(project(history(), live())).some(c => c.key === "loadout")).toBe(false);
  });

  it("counts beats and records, gold once earned", () => {
    const flat = liveChips(project(history(), live()));
    expect(flat.find(c => c.key === "beat")).toEqual({ key: "beat", text: "Beat last time · 0", tone: "plain" });
    expect(flat.find(c => c.key === "record")).toEqual({ key: "record", text: "Records · 0", tone: "plain" });
    const heavier = liveChips(project(history(), live([62.5, 62.5, 62.5, 62.5].map(kg => lift(EX.bench, kg, 8, at())))));
    expect(heavier.find(c => c.key === "beat")).toEqual({ key: "beat", text: "Beat last time · 1", tone: "ok" });
    expect(heavier.find(c => c.key === "record")).toEqual({ key: "record", text: "Record · 1", tone: "ok" });
  });

  it("adds what else finishing brings: cardio XP and the level it reaches", () => {
    const sets = [
      ...[62.5, 62.5, 62.5, 62.5, 62.5, 62.5].map(kg => lift(EX.bench, kg, 8, at())),
      ...[EX.row, EX.ohp].flatMap(ex => Array.from({ length: 6 }, () => lift(ex, 60, 8, at()))),
    ];
    const p = project(history(), live(sets, { cardio: [cardioBlock(30)] }));
    const chips = liveChips(p);
    expect(chips).toContainEqual({ key: `cardio:${TODAY}`, text: "Cardio +30", tone: "ok" });
    expect(chips).toContainEqual({ key: `level:${p.after.level}`, text: `Level ${p.after.level}`, tone: "ok" });
  });

  it("says why a workout earns nothing", () => {
    expect(blockedNote({ blocked: "paused" })).toBe("Paused today. This workout earns no XP.");
    expect(blockedNote({ blocked: "not_started" })).toBe("Before the System's start date. This workout earns no XP.");
    expect(blockedNote({ blocked: "off" })).toBeNull();
    expect(blockedNote({ blocked: null })).toBeNull();
  });

  it("writes set XP as whole numbers and momentum as the ledger does", () => {
    expect(setXpText(10.6875)).toBe("+11");
    expect(setXpText(0)).toBe("+0");
    expect([1, 1.125, 1.5, 1.0625].map(times)).toEqual(["×1", "×1.13", "×1.5", "×1.06"]);
  });
});

describe("finish tally (SPEC §14)", () => {
  it("lists each workout quest with what earned it, in order", () => {
    const p = project(history(), live(benchSets(6, at()), { routineId: 10 }));
    expect(tallyLines(p)).toEqual([
      { key: "show", name: "Show up", xp: 45, detail: "6 working sets · 40 ×1.13", miss: false },
      { key: "effort", name: "Effort", xp: 64, detail: "2.28 INOL · 57 ×1.13", miss: false },
      { key: "loadout", name: "Loadout complete", xp: 28, detail: "6 of 3 sets · 25 ×1.13", miss: false },
      { key: "beat", name: "Beat last time", xp: 0, detail: "Not this time", miss: true },
      { key: "record", name: "New record", xp: 0, detail: "Not this time", miss: true },
    ]);
  });

  it("says when the workout didn't count, and names beats and records", () => {
    const short = project(history(), live([62.5, 62.5].map(kg => lift(EX.bench, kg, 8, at()))));
    const lines = tallyLines(short);
    expect(lines.find(l => l.key === "show")).toMatchObject({ xp: 0, miss: true, detail: "Under 4 working sets: not counted" });
    expect(lines.find(l => l.key === "beat")).toMatchObject({ xp: 0, miss: true, detail: "Under 4 working sets: not counted" });
    const counted = tallyLines(project(history(), live([62.5, 62.5, 62.5, 62.5].map(kg => lift(EX.bench, kg, 8, at())))));
    expect(counted.find(l => l.key === "beat")).toMatchObject({ xp: 25, detail: "Bench Press" });
    expect(counted.find(l => l.key === "record")).toMatchObject({ xp: 50, detail: "Bench Press" });
  });

  it("marks quests a second session's day already banked, and leaves out Loadout without one", () => {
    const morning = session(at(7), benchSets(4, at(7)));
    const evening = session(at(18), [lift(EX.row, 60, 8, at(18)), lift(EX.row, 60, 8, at(18))], { endedAt: null });
    const lines = tallyLines(projectSession(snap([...history(), morning, evening]), evening.id, cfg(), TODAY, at(19))!);
    expect(lines.find(l => l.key === "show")).toMatchObject({ xp: 0, miss: true, detail: "Earned earlier today" });
    expect(lines.find(l => l.key === "effort")!.xp).toBeGreaterThan(0);
    expect(lines.some(l => l.key === "loadout")).toBe(false);
  });

  it("adds other XP the finish brought, with the ledger's reason", () => {
    const p = project(history(), live(benchSets(4, at()), { cardio: [cardioBlock(25)] }));
    expect(tallyLines(p)).toContainEqual({ key: `cardio:${TODAY}`, name: "Cardio", xp: 25, detail: "Cardio: 25 min", miss: false });
    expect(tallyLines(p).reduce((n, l) => n + l.xp, 0)).toBe(p.total);
  });
});

describe("level bar steps (SPEC §7, §14)", () => {
  it("places total XP inside its level", () => {
    // T(2) = 150, T(3) = 400.
    expect(levelAt(0)).toEqual({ totalXp: 0, level: 1, into: 0, span: 150, pct: 0 });
    expect(levelAt(275)).toEqual({ totalXp: 275, level: 2, into: 125, span: 250, pct: 50 });
  });

  it("counts each line in turn and crosses levels, ending on the engine's total", () => {
    const steps = levelSteps(100, [40, 60, 0, 300], 500);
    expect(steps.map(s => [s.level, s.into])).toEqual([[1, 100], [1, 140], [2, 50], [2, 50], [3, 100]]);
    expect(steps[4].totalXp).toBe(500);
    expect(xpForLevel(3) + steps[4].into).toBe(500);
    // A floored penalty can make the lines add up to more than the engine's total: the end wins.
    expect(levelSteps(500, [-200], 400).at(-1)).toMatchObject({ totalXp: 400, level: 3, into: 0 });
    expect(levelSteps(300, [], 300)).toEqual([levelAt(300)]);
  });
});
