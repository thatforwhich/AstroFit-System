// SPEC §4 "Live view" and §14 Workout (R4): the projection of a live session (per-set XP, quest
// progress, momentum, the XP finishing adds) and the finish tally. December 2026: Mon 14, Tue 15.
// e1RM is Epley (lib/units.ts): 60 kg × 8 → 76, so a set of 60 × 8 against it is 0.38 INOL, 9.5 set XP.
import { describe, expect, it } from "vitest";
import { runEngine, type LedgerEntry } from "../engine";
import { ledgerGains, projectSession, type Projection } from "../projection";
import { RULES } from "../rules";
import type { SnapshotSession } from "../snapshot";
import { EX, benchSets, cardioBlock, cfg, lift, session, snap, workoutsOn } from "./fixtures";

const TODAY = "2026-12-15";
const at = (day: string, h = 10, m = 0) => `${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`;
const END = at(TODAY, 11);
/** Two counted workouts in the 14 days before today: momentum 1 + 0.5 × 2/8 = 1.125 at the default target of 4. */
const history = () => workoutsOn(["2026-12-08", "2026-12-10"]);
const live = (when: string, sets = benchSets(6, when), extra: Partial<SnapshotSession> = {}) => session(when, sets, { endedAt: null, ...extra });
const quest = (p: Projection, kind: string) => p.quests.find(q => q.kind === kind)!;
const sumXp = (p: Projection) => Object.values(p.setXp).reduce((n, x) => n + x, 0);
/** XP a finished day booked per workout quest. */
const booked = (ledger: LedgerEntry[], day: string, kind: string) => ledger.filter(e => e.kind === kind && e.day === day).reduce((n, e) => n + e.xp, 0);

describe("projection: what finishing adds (SPEC §4 live view)", () => {
  it("projects exactly what the ledger books once the session is finished", () => {
    const s = live(at(TODAY));
    const hist = history();
    const p = projectSession(snap([...hist, s]), s.id, cfg(), TODAY, END)!;
    const before = runEngine(snap([...hist, s]), cfg(), TODAY);
    const after = runEngine(snap([...hist, { ...s, endedAt: END }]), cfg(), TODAY);

    expect(p.total).toBe(after.state.totalXp - before.state.totalXp);
    expect(p.total).toBeGreaterThan(0);
    for (const q of p.quests) expect(q.xp).toBe(booked(after.ledger, TODAY, q.kind));
    expect(p.before).toEqual(before.state);
    expect(p.after).toEqual(after.state);
    // 6 sets of 60 × 8 against 76: 57 set XP. Show up 40 × 1.125 = 45, Effort 57 × 1.125 = 64.125 → 64.
    expect(p).toMatchObject({ day: TODAY, finished: false, blocked: null, loadedSets: 6, minLoadedSets: 4, counts: true, momentum: 1.125, recentWorkouts: 2, weeklyTarget: 4 });
    expect(quest(p, "workout_show_up")).toMatchObject({ xp: 45, banked: 0, now: 6, target: 4, cleared: true });
    expect(quest(p, "workout_effort")).toMatchObject({ xp: 64, target: RULES.workout.effort.max, cleared: true });
    expect(quest(p, "workout_effort").now).toBeCloseTo(57, 9);
    expect(p.effortRaw).toBeCloseTo(57, 9);
    expect(p.inol).toBeCloseTo(2.28, 9);
  });

  it("gives each ticked set its set XP times momentum, so the sets add up to Effort", () => {
    const s = live(at(TODAY));
    const p = projectSession(snap([...history(), s]), s.id, cfg(), TODAY, END)!;
    expect(Object.keys(p.setXp).map(Number)).toEqual(s.sets.map(x => x.id));
    for (const x of Object.values(p.setXp)) expect(x).toBeCloseTo(9.5 * 1.125, 9);
    expect(Math.round(sumXp(p))).toBe(quest(p, "workout_effort").xp);
  });

  it("shows 0 for sets past the exercise's INOL cap", () => {
    // 0.38 INOL a set: the 6th set reaches 2.0 and still counts in full; the 7th and 8th earn nothing.
    const s = live(at(TODAY), benchSets(8, at(TODAY)));
    const p = projectSession(snap([...history(), s]), s.id, cfg(), TODAY, END)!;
    const xs = s.sets.map(x => p.setXp[x.id]);
    expect(xs.slice(0, 6).every(x => x > 0)).toBe(true);
    expect(xs.slice(6)).toEqual([0, 0]);
  });

  it("applies the workout's Effort cap in set order: the set that crosses it gets the rest, later ones 0", () => {
    // No history: each exercise is its own reference, 0.38 INOL (9.5 XP) a set; 3 × 6 sets = 171 > 150.
    const when = at(TODAY);
    const sets = [EX.bench, EX.row, EX.ohp].flatMap(ex => Array.from({ length: 6 }, () => lift(ex, 60, 8, when)));
    const s = live(when, sets);
    const p = projectSession(snap([s]), s.id, cfg(), TODAY, END)!;
    expect(p.momentum).toBe(1);
    const xs = s.sets.map(x => p.setXp[x.id]);
    expect(xs[14]).toBeCloseTo(9.5, 9);
    expect(xs[15]).toBeCloseTo(150 - 15 * 9.5, 9); // 7.5
    expect(xs.slice(16)).toEqual([0, 0]);
    expect(sumXp(p)).toBeCloseTo(150, 9);
    expect(quest(p, "workout_effort")).toMatchObject({ xp: 150 });
    expect(quest(p, "workout_effort").now).toBeCloseTo(150, 9);
  });

  it("leaves warm-ups, unloaded sets and other sessions' sets out of the per-set XP", () => {
    const when = at(TODAY);
    const earlier = session(at(TODAY, 7), benchSets(4, at(TODAY, 7)));
    const warm = lift(EX.bench, 40, 10, when, { kind: "warmup" });
    const s = live(when, [warm, lift(EX.pushup, 0, 20, when), ...benchSets(2, when)]);
    const p = projectSession(snap([earlier, s]), s.id, cfg(), TODAY, END)!;
    expect(Object.keys(p.setXp).map(Number)).toEqual(s.sets.slice(2).map(x => x.id));
  });

  it("projects no XP until the day's workout counts (4 loaded working sets), but still shows set XP", () => {
    const s = live(at(TODAY), benchSets(3, at(TODAY)));
    const p = projectSession(snap([...history(), s]), s.id, cfg(), TODAY, END)!;
    expect(p).toMatchObject({ counts: false, loadedSets: 3, total: 0 });
    expect(quest(p, "workout_show_up")).toMatchObject({ xp: 0, now: 3, target: 4, cleared: false });
    expect(quest(p, "workout_effort")).toMatchObject({ xp: 0, cleared: false });
    expect(Object.values(p.setXp)).toHaveLength(3);
    expect(Object.values(p.setXp).every(x => x > 0)).toBe(true);
  });

  it("a second session on a day only adds what the day's workout gains: banked quests show as banked", () => {
    const hist = history();
    const morning = session(at(TODAY, 7), benchSets(4, at(TODAY, 7)));
    const s = live(at(TODAY, 18), [lift(EX.row, 60, 8, at(TODAY, 18)), lift(EX.row, 60, 8, at(TODAY, 18))]);
    const p = projectSession(snap([...hist, morning, s]), s.id, cfg(), TODAY, at(TODAY, 19))!;
    const before = runEngine(snap([...hist, morning, s]), cfg(), TODAY);
    const after = runEngine(snap([...hist, morning, { ...s, endedAt: at(TODAY, 19) }]), cfg(), TODAY);

    expect(quest(p, "workout_show_up")).toMatchObject({ xp: 0, banked: 45, cleared: true, now: 6 });
    const effort = quest(p, "workout_effort");
    expect(effort.banked).toBe(booked(before.ledger, TODAY, "workout_effort"));
    expect(effort.xp).toBe(booked(after.ledger, TODAY, "workout_effort") - effort.banked);
    expect(effort.xp).toBeGreaterThan(0);
    expect(p.total).toBe(after.state.totalXp - before.state.totalXp);
    expect(Object.keys(p.setXp).map(Number)).toEqual(s.sets.map(x => x.id));
  });

  it("tracks the loadout's sets: done working sets of this session against the loadout's", () => {
    // ROUTINES: Push Day (id 10) has 3 working sets.
    const when = at(TODAY);
    const warm = lift(EX.bench, 40, 10, when, { kind: "warmup" });
    const two = live(when, [warm, ...benchSets(2, when)], { routineId: 10 });
    const p2 = projectSession(snap([...history(), two]), two.id, cfg(), TODAY, END)!;
    expect(p2.loadout).toEqual({ name: "Push Day", sets: 3 });
    expect(quest(p2, "workout_loadout")).toMatchObject({ xp: 0, now: 2, target: 3, cleared: false });

    const four = live(when, [warm, ...benchSets(4, when)], { routineId: 10 });
    const p4 = projectSession(snap([...history(), four]), four.id, cfg(), TODAY, END)!;
    expect(quest(p4, "workout_loadout")).toMatchObject({ xp: Math.round(25 * 1.125), now: 4, target: 3, cleared: true });

    const free = live(when);
    const pf = projectSession(snap([...history(), free]), free.id, cfg(), TODAY, END)!;
    expect(pf.loadout).toBeNull();
    expect(quest(pf, "workout_loadout")).toMatchObject({ xp: 0, target: null, cleared: false });
  });

  it("names the exercises that beat last time and set a record, with their XP", () => {
    const when = at(TODAY);
    const s = live(when, [62.5, 62.5, 62.5, 62.5].map(kg => lift(EX.bench, kg, 8, when)));
    const p = projectSession(snap([...history(), s]), s.id, cfg(), TODAY, END)!;
    expect(p.beat).toEqual(["Bench Press"]);
    expect(p.records).toEqual(["Bench Press"]);
    expect(quest(p, "workout_beat_last_time")).toMatchObject({ xp: RULES.workout.beatLastTime, now: 1, cleared: true });
    expect(quest(p, "workout_record")).toMatchObject({ xp: RULES.workout.record, now: 1, cleared: true });
  });

  it("lists everything else finishing adds: cardio, and a level-up at 0 XP", () => {
    const when = at(TODAY);
    const sets = [
      ...[62.5, 62.5, 62.5, 62.5, 62.5, 62.5].map(kg => lift(EX.bench, kg, 8, when)),
      ...[EX.row, EX.ohp].flatMap(ex => Array.from({ length: 6 }, () => lift(ex, 60, 8, when))),
    ];
    const s = live(when, sets, { cardio: [cardioBlock(30)] });
    const p = projectSession(snap([...history(), s]), s.id, cfg(), TODAY, END)!;
    expect(p.other).toContainEqual(expect.objectContaining({ key: `cardio:${TODAY}`, kind: "cardio", xp: 30 }));
    expect(p.after.level).toBeGreaterThan(p.before.level);
    expect(p.other).toContainEqual(expect.objectContaining({ kind: "level_up", level: p.after.level, xp: 0 }));
    const questXp = p.quests.reduce((n, q) => n + q.xp, 0);
    expect(questXp + p.other.reduce((n, g) => n + g.xp, 0)).toBe(p.total);
  });

  it("projects nothing on a paused day, while the System is off, or before the start date", () => {
    const s = live(at(TODAY));
    const sessions = [...history(), s];
    const cases = [
      ["paused", cfg({ pauses: [{ start: TODAY, end: TODAY, declaredOn: "2026-12-14" }] })],
      ["off", cfg({ enabled: false })],
      ["not_started", cfg({ startDate: "2026-12-16" })],
    ] as const;
    for (const [blocked, config] of cases) {
      const p = projectSession(snap(sessions), s.id, config, TODAY, END)!;
      expect(p.blocked).toBe(blocked);
      expect(p.setXp).toEqual({});
      expect(p.total).toBe(0);
      expect(p.quests.every(q => q.xp === 0 && !q.cleared)).toBe(true);
    }
  });

  it("puts the workout on the local day the session started (time-zone day boundary)", () => {
    // Athens is UTC+2 in December: 21:30Z is 23:30 on the 14th, 22:30Z is 00:30 on the 15th.
    const athens = cfg({ tz: "Europe/Athens" });
    const lateEvening = live("2026-12-14T21:30:00Z", benchSets(6, "2026-12-14T21:40:00Z"));
    const p1 = projectSession(snap([...history(), lateEvening]), lateEvening.id, athens, TODAY, "2026-12-14T23:00:00Z")!;
    expect(p1.day).toBe("2026-12-14");
    expect(p1.counts).toBe(true);
    expect(quest(p1, "workout_show_up").xp).toBeGreaterThan(0);
    const after1 = runEngine(snap([...history(), { ...lateEvening, endedAt: "2026-12-14T23:00:00Z" }]), athens, TODAY);
    expect(after1.ledger.find(e => e.kind === "workout_show_up" && e.day === "2026-12-14")).toBeTruthy();

    const pastMidnight = live("2026-12-14T22:30:00Z", benchSets(6, "2026-12-14T22:40:00Z"));
    const p2 = projectSession(snap([...history(), pastMidnight]), pastMidnight.id, athens, TODAY, "2026-12-14T23:30:00Z")!;
    expect(p2.day).toBe(TODAY);
  });

  it("the finish tally of a just-finished session is the projection it had while live", () => {
    const s = live(at(TODAY), benchSets(6, at(TODAY)), { routineId: 10 });
    const hist = history();
    const projected = projectSession(snap([...hist, s]), s.id, cfg(), TODAY, END)!;
    const tally = projectSession(snap([...hist, { ...s, endedAt: END }]), s.id, cfg(), TODAY, "2026-12-15T23:59:00Z")!;
    expect(tally.finished).toBe(true);
    expect({ ...tally, finished: false }).toEqual(projected);
  });

  it("reuses the current engine result when it is given, with the same answer", () => {
    const s = live(at(TODAY));
    const sn = snap([...history(), s]);
    const fresh = projectSession(sn, s.id, cfg(), TODAY, END);
    expect(projectSession(sn, s.id, cfg(), TODAY, END, RULES, runEngine(sn, cfg(), TODAY))).toEqual(fresh);
    const done = snap([...history(), { ...s, endedAt: END }]);
    expect(projectSession(done, s.id, cfg(), TODAY, END, RULES, runEngine(done, cfg(), TODAY))).toEqual(projectSession(done, s.id, cfg(), TODAY, END));
  });

  it("returns null for a session that isn't in the snapshot", () => {
    expect(projectSession(snap(history()), 999_999, cfg(), TODAY, END)).toBeNull();
  });
});

describe("ledgerGains", () => {
  const e = (key: string, xp: number, o: Partial<LedgerEntry> = {}): LedgerEntry => ({ key, day: TODAY, kind: "workout_effort", xp, reason: key, ...o });

  it("keeps new entries and XP differences, in the new ledger's order, and drops unchanged ones", () => {
    const before = [e("a", 10), e("b", 20), e("level:3", 0, { kind: "level_up", level: 3 })];
    const after = [e("a", 10), e("b", 35), e("c", 5), e("level:3", 0, { kind: "level_up", level: 3 }), e("level:4", 0, { kind: "level_up", level: 4 })];
    expect(ledgerGains(before, after)).toEqual([
      { key: "b", day: TODAY, kind: "workout_effort", xp: 15, reason: "b" },
      { key: "c", day: TODAY, kind: "workout_effort", xp: 5, reason: "c" },
      { key: "level:4", day: TODAY, kind: "level_up", xp: 0, reason: "level:4", level: 4 },
    ]);
  });

  it("books entries with XP that disappeared as negative, and ignores vanished 0-XP ones", () => {
    const before = [e("gone", 25), e("warning", 0, { kind: "decay_warning" })];
    expect(ledgerGains(before, [])).toEqual([{ key: "gone", day: TODAY, kind: "workout_effort", xp: -25, reason: "gone" }]);
  });
});
