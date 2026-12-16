// R5: loadouts' own numbers (SPEC §14) against a scratch SQLite file built with upstream's own
// migrations, through AstroFit's repo functions. Synthetic rows only; DATABASE_PATH points at a temp file.
import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs"); const os = require("os") as typeof import("os"); const path = require("path") as typeof import("path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "system-loadouts-"));
  process.env.DATABASE_PATH = path.join(d, "astrofit.db");
  process.env.BACKUP_DIR = path.join(d, "backups");
  return d;
});

import { closeDb, db, SCHEMA_VERSION } from "../../db";
import { HttpError, type UserRow } from "../../api";
import { createRoutine, getRoutine, listRoutines, routineFromSession, updateRoutine } from "../../repo/routines";
import {
  addLiftBlock, createSession, finishSession, getSession, startFromBlocks, startFromRoutine, updateSet,
} from "../../repo/sessions";
import type { LiftBlockDTO, LoadoutSetDTO, RoutineBlockDTO } from "../../types";
import { toKg } from "../../units";
import { loadoutPrompt, saveToLoadout } from "../loadoutService";
import { sameForEverySet } from "../loadouts";
import { loadSnapshot } from "../snapshot";
import { ensureSystemTables, getConfig, readLoadoutSets, saveConfig, SCHEMA_SETTING, SYSTEM_SCHEMA_VERSION } from "../store";

const userRow = (id: number) => db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow;
const alice = () => userRow(1);
const bob = () => userRow(2);

function builtin(name: string, equipment: string) {
  return (db.prepare("SELECT id FROM exercises WHERE is_builtin = 1 AND name = ? AND equipment = ?").get(name, equipment) as { id: number }).id;
}
const BENCH = () => builtin("Bench Press", "barbell");
const OHP = () => builtin("Overhead Press", "barbell");
const PLANK = () => builtin("Plank", "bodyweight");

const set = (weightKg: number | null, reps: number | null, kind: LoadoutSetDTO["kind"] = "normal"): LoadoutSetDTO => ({ kind, weightKg, reps });

/** A loadout lift block. `sets` undefined: no numbers of its own. */
function liftBlock(exerciseId: number, sets?: LoadoutSetDTO[] | null, o: Partial<RoutineBlockDTO> = {}): RoutineBlockDTO {
  return {
    kind: "lift", superset: null, exerciseId, activityTypeId: null, setsCount: 3, repMin: 8, repMax: 12, targetWeightKg: null,
    restS: null, targetDurationS: null, targetDistanceM: null, notes: null, ...(sets !== undefined ? { sets } : {}), ...o,
  };
}

/** A finished session in the past with done sets of one exercise: [weight, reps][]. */
function history(userId: number, at: string, exerciseId: number, sets: [number, number][]) {
  const sid = Number(db.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (?, 'Synthetic', ?, ?)").run(userId, at, at).lastInsertRowid);
  const b = Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, 'lift', ?)").run(sid, exerciseId).lastInsertRowid);
  sets.forEach(([w, r], i) => db.prepare("INSERT INTO sets (block_id, position, weight_kg, reps, done, done_at) VALUES (?, ?, ?, ?, 1, ?)").run(b, i, w, r, at));
  return sid;
}

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

/** The lift blocks of a session, as [kind, weight, reps] per set. */
function liftsOf(user: UserRow, sid: number) {
  return getSession(user, sid).blocks.filter((b): b is LiftBlockDTO => b.kind === "lift")
    .map(b => ({ exerciseId: b.exercise.id, sets: b.sets.map(s => [s.kind, s.weightKg, s.reps]) }));
}

/** Ticks every set of a live workout, after `edit` changed it, then finishes it. */
function doWorkout(user: UserRow, sid: number, edit: (blocks: LiftBlockDTO[]) => void = () => {}) {
  edit(getSession(user, sid).blocks.filter((b): b is LiftBlockDTO => b.kind === "lift"));
  for (const b of getSession(user, sid).blocks) if (b.kind === "lift") for (const s of b.sets) updateSet(user.id, s.id, { done: true });
  finishSession(user, sid);
}

const rowsOf = (blockId: number) => db.prepare("SELECT position, kind, weight_kg, reps FROM system_loadout_sets WHERE routine_block_id = ? ORDER BY position").all(blockId);
const countRows = () => (db.prepare("SELECT COUNT(*) n FROM system_loadout_sets").get() as { n: number }).n;
const tables = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(t => t.name);

function statusOf(fn: () => unknown) {
  try { fn(); } catch (e) { return e instanceof HttpError ? e.status : 500; }
  return 200;
}

function reset() {
  closeDb();
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  db.prepare("INSERT INTO users (id, username, password, is_admin, weight_unit) VALUES (1, 'alice', 'x', 1, 'kg'), (2, 'bob', 'x', 0, 'kg')").run();
}

beforeEach(reset);
afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("system_loadout_sets (SPEC §15)", () => {
  it("is created idempotently by the System, with its schema version, outside upstream's migrations", () => {
    // Upstream's migrations alone don't make it.
    expect(tables()).not.toContain("system_loadout_sets");
    ensureSystemTables(db);
    ensureSystemTables(db);
    expect(tables()).toEqual(expect.arrayContaining(["system_config", "system_cache", "system_seen", "system_loadout_sets"]));
    expect(tables()).not.toContain("xp_events");
    expect(SYSTEM_SCHEMA_VERSION).toBeGreaterThanOrEqual(2);
    expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(SCHEMA_SETTING)).toEqual({ value: String(SYSTEM_SCHEMA_VERSION) });
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    const cols = (db.prepare("PRAGMA table_info(system_loadout_sets)").all() as { name: string; pk: number }[]);
    expect(cols.map(c => c.name)).toEqual(["routine_block_id", "position", "kind", "weight_kg", "reps"]);
    expect(cols.filter(c => c.pk).map(c => c.name)).toEqual(["routine_block_id", "position"]);
  });

  it("is added to a database whose System tables are at version 1, keeping their rows", () => {
    ensureSystemTables(db);
    saveConfig(db, 1, { enabled: true, startDate: "2026-12-01", tz: "UTC", pauses: [] }, "2026-12-01T00:00:00Z");
    db.exec("DROP TABLE system_loadout_sets");
    db.prepare("UPDATE settings SET value = '1' WHERE key = ?").run(SCHEMA_SETTING);
    ensureSystemTables(db);
    expect(tables()).toContain("system_loadout_sets");
    expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(SCHEMA_SETTING)).toEqual({ value: String(SYSTEM_SCHEMA_VERSION) });
    expect(getConfig(db, 1)).toMatchObject({ enabled: true, startDate: "2026-12-01" });
  });

  it("goes with its block: re-saving a loadout without it, deleting the block, the loadout or the user", () => {
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH(), [set(60, 8)]), liftBlock(OHP(), [set(40, 8), set(40, 8)])]);
    const [bench, ohp] = getRoutine(1, rid).blocks;
    expect(countRows()).toBe(3);

    // Saving the loadout without OHP drops OHP's numbers; Bench's move to its new block.
    updateRoutine(1, rid, { blocks: [getRoutine(1, rid).blocks[0]] });
    expect(rowsOf(ohp.id!)).toEqual([]);
    expect(rowsOf(bench.id!)).toEqual([]);
    const [bench2] = getRoutine(1, rid).blocks;
    expect(rowsOf(bench2.id!)).toEqual([{ position: 0, kind: "normal", weight_kg: 60, reps: 8 }]);
    expect(countRows()).toBe(1);

    db.prepare("DELETE FROM routine_blocks WHERE id = ?").run(bench2.id);
    expect(countRows()).toBe(0);

    createRoutine(1, "Again", null, [liftBlock(BENCH(), [set(60, 8)])]);
    const other = createRoutine(1, "Other", null, [liftBlock(OHP(), [set(40, 8)])]);
    db.prepare("DELETE FROM routines WHERE id = ?").run(other);
    expect(countRows()).toBe(1);
    db.prepare("DELETE FROM users WHERE id = 1").run();
    expect(countRows()).toBe(0);
  });
});

describe("the loadout editor's numbers (lib/repo/routines.ts)", () => {
  it("stores weight × reps for each set in kg, warm-ups kept, and keeps sets_count at the working sets", () => {
    const sets = sameForEverySet([set(toKg(95, "lb"), 10, "warmup")], 4, toKg(135, "lb"), 5);
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH(), sets, { setsCount: 3 })]);
    const [b] = getRoutine(1, rid).blocks;
    expect(b.sets).toEqual(sets);
    expect(b.sets![1].weightKg).toBeCloseTo(61.235, 3);
    expect(b.setsCount).toBe(4); // the working sets, not what the request said
    expect(db.prepare("SELECT sets_count FROM routine_blocks WHERE id = ?").get(b.id)).toEqual({ sets_count: 4 });
    expect(loadSnapshot(db, 1).routines).toEqual([{ id: rid, name: "Push", liftSets: 4 }]);
  });

  it("leaves a block without numbers as it was: no rows, the set count it was given", () => {
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH(), undefined, { setsCount: 5 }), liftBlock(OHP(), [set(null, null), set(null, null)], { setsCount: 2 })]);
    expect(getRoutine(1, rid).blocks.map(b => [b.sets, b.setsCount])).toEqual([[null, 5], [null, 2]]);
    expect(countRows()).toBe(0);
  });

  it("refuses bad numbers and saves nothing", () => {
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH(), [set(60, 8)])]);
    expect(() => updateRoutine(1, rid, { name: "Renamed", blocks: [liftBlock(BENCH(), [set(-60, 8)])] })).toThrow(/Weight/);
    expect(() => updateRoutine(1, rid, { blocks: [liftBlock(BENCH(), [set(40, 10, "warmup")])] })).toThrow(/working set/);
    expect(statusOf(() => createRoutine(1, "Bad", null, [liftBlock(BENCH(), Array(21).fill(set(60, 8)))]))).toBe(400);
    expect(getRoutine(1, rid)).toMatchObject({ name: "Push", blocks: [{ sets: [set(60, 8)] }] });
    expect(listRoutines(1)).toHaveLength(1);
  });

  it("keeps no numbers for a timed exercise", () => {
    const rid = createRoutine(1, "Core", null, [liftBlock(PLANK(), [set(null, 60)], { setsCount: 2 })]);
    expect(getRoutine(1, rid).blocks[0]).toMatchObject({ sets: null, setsCount: 2 });
  });

  it("saving a workout as a loadout keeps its numbers", () => {
    const sid = history(1, hoursAgo(5), BENCH(), [[60, 8], [62.5, 6]]);
    const rid = routineFromSession(1, sid);
    expect(getRoutine(1, rid).blocks[0]).toMatchObject({ setsCount: 2, sets: [set(60, 8), set(62.5, 6)] });
  });
});

describe("starting a loadout (SPEC §14)", () => {
  it("fills the workout with the loadout's numbers, every time, even after a heavier session since", () => {
    history(1, hoursAgo(48), BENCH(), [[55, 12], [55, 12], [55, 12]]);
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH(), [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(57.5, 10)])]);
    const expected = [{ exerciseId: BENCH(), sets: [["warmup", 40, 10], ["normal", 60, 8], ["normal", 60, 8], ["normal", 57.5, 10]] }];

    const first = startFromRoutine(alice(), rid);
    expect(liftsOf(alice(), first)).toEqual(expected);
    doWorkout(alice(), first);
    db.prepare("UPDATE sessions SET started_at = ?, ended_at = ? WHERE id = ?").run(hoursAgo(3), hoursAgo(2), first);

    // A heavier session since, with every set at the top of the range: progression would add weight.
    history(1, hoursAgo(1), BENCH(), [[70, 12], [70, 12], [70, 12], [70, 12], [70, 12]]);
    const second = startFromRoutine(alice(), rid);
    expect(liftsOf(alice(), second)).toEqual(expected);
    // The Previous column still shows last time.
    const block = getSession(alice(), second).blocks[0] as LiftBlockDTO;
    expect(block.previous.map(p => [p.weightKg, p.reps])).toEqual(Array(5).fill([70, 12]));
  });

  it("fills a block without numbers from last time plus progression", () => {
    history(1, hoursAgo(24), BENCH(), [[60, 12], [60, 12], [60, 12]]);
    history(1, hoursAgo(24), OHP(), [[40, 9], [40, 8]]);
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH()), liftBlock(OHP(), null, { setsCount: 3 }), liftBlock(OHP(), [set(30, 15)])]);
    const sid = startFromRoutine(alice(), rid);
    expect(liftsOf(alice(), sid)).toEqual([
      // Every set at the top of 8–12: add 2.5 kg and drop to the bottom of the range.
      { exerciseId: BENCH(), sets: Array(3).fill(["normal", 62.5, 8]) },
      // Not there yet: last time's sets, padded to the loadout's 3 with the last one.
      { exerciseId: OHP(), sets: [["normal", 40, 9], ["normal", 40, 8], ["normal", 40, 8]] },
      // The same exercise with numbers of its own takes them.
      { exerciseId: OHP(), sets: [["normal", 30, 15]] },
    ]);
  });

  it("still pre-fills an exercise added to an empty workout from last time, loadout or not", () => {
    history(1, hoursAgo(24), BENCH(), [[60, 10], [60, 9]]);
    createRoutine(1, "Push", null, [liftBlock(BENCH(), [set(80, 3)])]);
    const sid = createSession(alice(), {});
    addLiftBlock(alice(), sid, BENCH());
    expect(liftsOf(alice(), sid)).toEqual([{ exerciseId: BENCH(), sets: [["normal", 60, 10], ["normal", 60, 9]] }]);
  });

  it("starts a builder workout with a timed exercise whatever sets came with it, since timed blocks have no numbers", () => {
    const sid = startFromBlocks(alice(), "Built", [liftBlock(PLANK(), [set(60, -8)], { setsCount: 2 })]);
    // Started, and the numbers were dropped: two plain sets from the block (reps from its rep range).
    expect(liftsOf(alice(), sid)).toEqual([{ exerciseId: PLANK(), sets: [["normal", null, 8], ["normal", null, 8]] }]);
  });

  it("starts a builder workout with the numbers it was given, and checks them", () => {
    history(1, hoursAgo(24), BENCH(), [[60, 10]]);
    expect(statusOf(() => startFromBlocks(alice(), "Built", [liftBlock(BENCH(), [set(60, -8)])]))).toBe(400);
    const sid = startFromBlocks(alice(), "Built", [liftBlock(BENCH(), [set(50, 12), set(50, 12)]), liftBlock(OHP())]);
    expect(liftsOf(alice(), sid)).toEqual([
      { exerciseId: BENCH(), sets: [["normal", 50, 12], ["normal", 50, 12]] },
      { exerciseId: OHP(), sets: Array(3).fill(["normal", null, 8]) },
    ]);
  });
});

describe("the save prompt (SPEC §14)", () => {
  const PUSH = () => [liftBlock(BENCH(), [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(60, 8)]), liftBlock(OHP(), [set(40, 8), set(40, 8)])];

  /** Starts the loadout, applies `edit`, ticks every set and finishes. */
  function workoutFrom(rid: number, edit?: (blocks: LiftBlockDTO[]) => void) {
    const sid = startFromRoutine(alice(), rid);
    doWorkout(alice(), sid, edit);
    return sid;
  }

  it("doesn't ask when the workout did the loadout's numbers", () => {
    const rid = createRoutine(1, "Push", null, PUSH());
    expect(loadoutPrompt(alice(), workoutFrom(rid))).toBeNull();
  });

  it("asks when a weight, the reps or the number of sets changed, and names what changes", () => {
    const rid = createRoutine(1, "Push", null, PUSH());
    const weight = workoutFrom(rid, ([bench]) => updateSet(1, bench.sets[1].id, { weightKg: 62.5 }));
    expect(loadoutPrompt(alice(), weight)).toEqual({
      routineId: rid, name: "Push",
      changes: [{ exercise: "Bench Press (Barbell)", before: PUSH()[0].sets, today: [set(40, 10, "warmup"), set(62.5, 8), set(60, 8), set(60, 8)] }],
    });

    const reps = workoutFrom(rid, ([, ohp]) => updateSet(1, ohp.sets[0].id, { reps: 10 }));
    expect(loadoutPrompt(alice(), reps)!.changes.map(c => c.exercise)).toEqual(["Overhead Press (Barbell)"]);

    const extra = workoutFrom(rid, ([, ohp]) => { db.prepare("INSERT INTO sets (block_id, position, weight_kg, reps) VALUES (?, 9, 40, 8)").run(ohp.id); });
    expect(loadoutPrompt(alice(), extra)!.changes[0].today).toHaveLength(3);

    // A set left unticked is dropped at finish: one set fewer.
    const fewer = startFromRoutine(alice(), rid);
    for (const b of getSession(alice(), fewer).blocks) if (b.kind === "lift") b.sets.slice(0, -1).forEach(s => updateSet(1, s.id, { done: true }));
    finishSession(alice(), fewer);
    expect(loadoutPrompt(alice(), fewer)!.changes.map(c => c.today.length)).toEqual([3, 1]);
  });

  it("asks for exercises without numbers yet; never for a workout without a loadout or one not finished", () => {
    history(1, hoursAgo(24), BENCH(), [[60, 10]]);
    const rid = createRoutine(1, "Old", null, [liftBlock(BENCH())]);
    expect(loadoutPrompt(alice(), workoutFrom(rid))).toMatchObject({ changes: [{ before: null }] });

    const empty = createSession(alice(), {});
    addLiftBlock(alice(), empty, BENCH());
    expect(loadoutPrompt(alice(), empty)).toBeNull();
    doWorkout(alice(), empty);
    expect(loadoutPrompt(alice(), empty)).toBeNull();
    expect(statusOf(() => saveToLoadout(alice(), empty))).toBe(400);

    const live = startFromRoutine(alice(), rid);
    expect(loadoutPrompt(alice(), live)).toBeNull();
    expect(() => saveToLoadout(alice(), live)).toThrow(/Finish/);
  });

  it("Yes writes today's numbers and set counts; the snapshot's loadout sets follow; the next start uses them", () => {
    const rid = createRoutine(1, "Push", null, [...PUSH(), liftBlock(PLANK(), undefined, { setsCount: 2 })]);
    expect(loadSnapshot(db, 1).routines[0].liftSets).toBe(3 + 2 + 2);
    const sid = workoutFrom(rid, ([bench, ohp]) => {
      updateSet(1, bench.sets[3].id, { weightKg: 62.5, reps: 6 });
      db.prepare("INSERT INTO sets (block_id, position, weight_kg, reps) VALUES (?, 9, 42.5, 6)").run(ohp.id);
    });
    expect(saveToLoadout(alice(), sid)).toEqual({ ok: true, routineId: rid, saved: 2 });

    const r = getRoutine(1, rid);
    expect(r.blocks.map(b => [b.exerciseId, b.setsCount, b.sets])).toEqual([
      [BENCH(), 3, [set(40, 10, "warmup"), set(60, 8), set(60, 8), set(62.5, 6)]],
      [OHP(), 3, [set(40, 8), set(40, 8), set(42.5, 6)]],
      [PLANK(), 2, null], // timed: not part of the numbers, left as it was
    ]);
    const stored = db.prepare("SELECT sets_count FROM routine_blocks WHERE routine_id = ? ORDER BY position").all(rid);
    expect(stored).toEqual([{ sets_count: 3 }, { sets_count: 3 }, { sets_count: 2 }]);
    expect(loadSnapshot(db, 1).routines[0].liftSets).toBe(3 + 3 + 2);
    expect(loadoutPrompt(alice(), sid)).toBeNull(); // asked and answered

    const next = startFromRoutine(alice(), rid);
    expect(liftsOf(alice(), next).slice(0, 2)).toEqual([
      { exerciseId: BENCH(), sets: [["warmup", 40, 10], ["normal", 60, 8], ["normal", 60, 8], ["normal", 62.5, 6]] },
      { exerciseId: OHP(), sets: [["normal", 40, 8], ["normal", 40, 8], ["normal", 42.5, 6]] },
    ]);
  });

  it("leaves skipped exercises, the order, rest and rep ranges as they were", () => {
    const rid = createRoutine(1, "Push", null, [liftBlock(BENCH(), [set(60, 8)], { restS: 120, repMin: 6, repMax: 8 }), liftBlock(OHP(), [set(40, 8)])]);
    const sid = startFromRoutine(alice(), rid);
    const [bench, ohp] = getSession(alice(), sid).blocks as LiftBlockDTO[];
    updateSet(1, ohp.sets[0].id, { weightKg: 45, done: true }); // Bench skipped
    void bench;
    finishSession(alice(), sid);
    saveToLoadout(alice(), sid);
    expect(getRoutine(1, rid).blocks.map(b => [b.exerciseId, b.sets, b.restS, b.repMin, b.repMax])).toEqual([
      [BENCH(), [set(60, 8)], 120, 6, 8],
      [OHP(), [set(45, 8)], null, 8, 12],
    ]);
  });

  it("No leaves the loadout as it is", () => {
    const rid = createRoutine(1, "Push", null, PUSH());
    const before = getRoutine(1, rid);
    const sid = workoutFrom(rid, ([bench]) => updateSet(1, bench.sets[1].id, { weightKg: 62.5 }));
    expect(loadoutPrompt(alice(), sid)).not.toBeNull();
    // Nothing is written until Yes (only "last done" moved on).
    expect(getRoutine(1, rid)).toEqual({ ...before, lastDone: expect.any(String) });
  });
});

describe("scoped to the user", () => {
  it("another user's loadout and its numbers can't be read, started, changed or saved into", () => {
    const bobs = createRoutine(2, "Bob's push", null, [liftBlock(BENCH(), [set(100, 5)])]);
    const [bobsBlock] = getRoutine(2, bobs).blocks;

    expect(listRoutines(1)).toEqual([]);
    expect(statusOf(() => getRoutine(1, bobs))).toBe(404);
    expect(statusOf(() => startFromRoutine(alice(), bobs))).toBe(404);
    expect(statusOf(() => updateRoutine(1, bobs, { blocks: [liftBlock(BENCH(), [set(1, 1)])] }))).toBe(404);

    // Bob's workout from his loadout: Alice can't ask about it or save it anywhere.
    const bobsWorkout = startFromRoutine(bob(), bobs);
    doWorkout(bob(), bobsWorkout, ([b]) => updateSet(2, b.sets[0].id, { weightKg: 105 }));
    expect(statusOf(() => loadoutPrompt(alice(), bobsWorkout))).toBe(404);
    expect(statusOf(() => saveToLoadout(alice(), bobsWorkout))).toBe(404);

    // A workout of Alice's that points at Bob's loadout (it can't be made through the app) gets nothing either.
    const forged = createSession(alice(), {});
    db.prepare("UPDATE sessions SET routine_id = ? WHERE id = ?").run(bobs, forged);
    addLiftBlock(alice(), forged, BENCH());
    doWorkout(alice(), forged);
    expect(loadoutPrompt(alice(), forged)).toBeNull();
    expect(statusOf(() => saveToLoadout(alice(), forged))).toBe(400);

    expect(getRoutine(2, bobs).blocks[0].sets).toEqual([set(100, 5)]);
    expect([...readLoadoutSets(db, [bobsBlock.id!]).values()]).toEqual([[set(100, 5)]]);
    // Bob can still save his own.
    expect(saveToLoadout(bob(), bobsWorkout)).toMatchObject({ saved: 1 });
    expect(getRoutine(2, bobs).blocks[0].sets).toEqual([set(105, 5)]);
  });
});
