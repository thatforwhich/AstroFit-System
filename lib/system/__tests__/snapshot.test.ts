// Runs snapshot queries against an in-memory DB built with upstream's own migrations and synthetic rows.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import { migrate } from "../../db";
import { loadSnapshot } from "../snapshot";
import { resolveDailyMapping, runEngine } from "../engine";

let db: Database.Database;

function builtin(name: string, equipment: string) {
  return (db.prepare("SELECT id FROM exercises WHERE is_builtin = 1 AND name = ? AND equipment = ?").get(name, equipment) as { id: number }).id;
}

function addSession(userId: number, startedAt: string, routineId: number | null = null) {
  return Number(db.prepare("INSERT INTO sessions (user_id, routine_id, name, started_at, ended_at) VALUES (?, ?, 'Synthetic', ?, ?)")
    .run(userId, routineId, startedAt, startedAt).lastInsertRowid);
}

function addBlock(sessionId: number, exerciseId: number | null, kind: "lift" | "cardio" = "lift") {
  return Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, ?, ?)").run(sessionId, kind, exerciseId).lastInsertRowid);
}

function addSet(blockId: number, o: { reps?: number; weight?: number; duration?: number; kind?: string; done?: 0 | 1; doneAt?: string | null }) {
  db.prepare("INSERT INTO sets (block_id, kind, weight_kg, reps, duration_s, done, done_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(blockId, o.kind ?? "normal", o.weight ?? null, o.reps ?? null, o.duration ?? null, o.done ?? 1, o.doneAt ?? null);
}

/** A cardio block with its cardio row. */
function addCardio(sessionId: number, durationS: number | null, done: 0 | 1 = 1, distanceM: number | null = null) {
  const block = addBlock(sessionId, null, "cardio");
  db.prepare("INSERT INTO cardio (block_id, duration_s, distance_m, done) VALUES (?, ?, ?, ?)").run(block, durationS, distanceM, done);
  return block;
}

/** A routine (loadout) with `[kind, sets_count]` blocks. */
function addRoutine(userId: number, name: string, blocks: ["lift" | "cardio", number][] = []) {
  const id = Number(db.prepare("INSERT INTO routines (user_id, name) VALUES (?, ?)").run(userId, name).lastInsertRowid);
  for (const [kind, sets] of blocks) {
    db.prepare("INSERT INTO routine_blocks (routine_id, kind, exercise_id, sets_count) VALUES (?, ?, ?, ?)")
      .run(id, kind, kind === "lift" ? builtin("Bench Press", "barbell") : null, sets);
  }
  return id;
}

/** A custom exercise with a raw primary_muscles value. */
function addExercise(userId: number, name: string, primaryMuscles: string) {
  return Number(db.prepare("INSERT INTO exercises (name, equipment, primary_muscles, created_by) VALUES (?, 'other', ?, ?)")
    .run(name, primaryMuscles, userId).lastInsertRowid);
}

beforeEach(() => {
  db = new Database(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users (id, username, password) VALUES (1, 'alice', 'x'), (2, 'bob', 'x')").run();
});

describe("snapshot", () => {
  it("reads the user's sessions, done lift sets and body entries as plain objects", () => {
    const s1 = addSession(1, "2026-12-01T10:00:00Z");
    const pu = addBlock(s1, builtin("Push Up", "bodyweight"));
    addSet(pu, { reps: 20, doneAt: "2026-12-01T10:05:00Z" });
    addSet(pu, { reps: 5, kind: "warmup", doneAt: "2026-12-01T10:01:00Z" });
    addSet(pu, { reps: 99, done: 0 });
    db.prepare("INSERT INTO body_entries (user_id, date, weight_kg) VALUES (1, '2026-12-01', 80.5)").run();

    const snap = loadSnapshot(db, 1);
    expect(snap.userId).toBe(1);
    expect(snap.sessions).toHaveLength(1);
    expect(snap.sessions[0]).toMatchObject({ id: s1, name: "Synthetic", startedAt: "2026-12-01T10:00:00Z", source: "app", routineId: null, cardio: [] });
    expect(snap.sessions[0].sets.map(s => [s.kind, s.reps])).toEqual([["normal", 20], ["warmup", 5]]);
    expect(snap.bodyEntries).toEqual([{ id: 1, date: "2026-12-01", weightKg: 80.5 }]);
  });

  it("is scoped to one user", () => {
    const s2 = addSession(2, "2026-12-01T10:00:00Z");
    addSet(addBlock(s2, builtin("Push Up", "bodyweight")), { reps: 20, doneAt: "2026-12-01T10:05:00Z" });
    addCardio(s2, 1800);
    db.prepare("INSERT INTO body_entries (user_id, date, weight_kg) VALUES (2, '2026-12-01', 70)").run();
    db.prepare("INSERT INTO exercises (name, equipment, created_by) VALUES ('Sit Up', 'bodyweight', 2)").run();
    addRoutine(2, "Bob's Day", [["lift", 3]]);

    const snap = loadSnapshot(db, 1);
    expect(snap.sessions).toEqual([]);
    expect(snap.bodyEntries).toEqual([]);
    expect(snap.routines).toEqual([]);
    expect(snap.exercises.some(e => e.name === "Sit Up")).toBe(false);
    // Bob's own snapshot has them.
    expect(loadSnapshot(db, 2).sessions[0].cardio).toHaveLength(1);
  });

  it("finds the seeded built-ins the daily mapping needs, and the user's custom Sit Up", () => {
    const sitUp = Number(db.prepare("INSERT INTO exercises (name, equipment, created_by) VALUES ('Sit Up', 'bodyweight', 1)").run().lastInsertRowid);
    const m = resolveDailyMapping(loadSnapshot(db, 1).exercises);
    expect(m.pushup).toEqual([builtin("Push Up", "bodyweight")]);
    expect(m.situp).toEqual([builtin("Crunch", "bodyweight"), sitUp]);
    expect(m.squat).toEqual([builtin("Squat", "bodyweight")]);
    expect(m.plank).toEqual([builtin("Plank", "bodyweight")]);
  });

  it("reads loadouts with their working sets: sets_count summed over lift blocks only", () => {
    const push = addRoutine(1, "Push Day", [["lift", 3], ["lift", 2], ["cardio", 1]]);
    const empty = addRoutine(1, "Empty");
    const run = addRoutine(1, "Run", [["cardio", 4]]);
    addRoutine(2, "Bob's Day", [["lift", 5]]);
    const s = addSession(1, "2026-12-01T10:00:00Z", push);

    const snap = loadSnapshot(db, 1);
    expect(snap.routines).toEqual([{ id: push, name: "Push Day", liftSets: 5 }, { id: empty, name: "Empty", liftSets: 0 }, { id: run, name: "Run", liftSets: 0 }]);
    expect(snap.sessions.find(x => x.id === s)?.routineId).toBe(push);
  });

  it("reads log types, movement patterns and each exercise's first primary muscle", () => {
    const own = addExercise(1, "Hip Thrust", '["glutes", "hamstrings"]');
    const none = addExercise(1, "No Muscles", "[]");
    const bad = addExercise(1, "Bad JSON", "glutes, hamstrings");
    const notList = addExercise(1, "Not A List", '{"0": "chest"}');

    const ex = new Map(loadSnapshot(db, 1).exercises.map(e => [e.id, e]));
    expect(ex.get(builtin("Bench Press", "barbell"))).toMatchObject({ logType: "weight_reps", pattern: "h_push", primaryMuscle: "chest" });
    expect(ex.get(builtin("Deadlift", "barbell"))).toMatchObject({ logType: "weight_reps", pattern: "hinge", primaryMuscle: "hamstrings" });
    expect(ex.get(builtin("Plank", "bodyweight"))).toMatchObject({ logType: "time", primaryMuscle: "abs" });
    expect(ex.get(own)).toMatchObject({ isBuiltin: false, createdBy: 1, pattern: null, primaryMuscle: "glutes" });
    expect([none, bad, notList].map(id => ex.get(id)?.primaryMuscle)).toEqual([null, null, null]);
  });

  it("reads done cardio blocks with their duration and distance; lift sets come only from lift blocks", () => {
    const s = addSession(1, "2026-12-01T10:00:00Z");
    const bench = addBlock(s, builtin("Bench Press", "barbell"));
    addSet(bench, { weight: 60, reps: 8, doneAt: "2026-12-01T10:05:00Z" });
    const run = addCardio(s, 1200, 1, 5200);
    addCardio(s, 900, 0); // not done
    addBlock(s, null, "cardio"); // no cardio row
    const untimed = addCardio(s, null);
    addSet(run, { reps: 10, doneAt: "2026-12-01T10:30:00Z" }); // a set row under a cardio block
    db.prepare("INSERT INTO cardio (block_id, duration_s, done) VALUES (?, 600, 1)").run(bench); // a cardio row under a lift block

    const [session] = loadSnapshot(db, 1).sessions;
    expect(session.cardio).toEqual([{ blockId: run, durationS: 1200, distanceM: 5200 }, { blockId: untimed, durationS: null, distanceM: null }]);
    expect(session.sets.map(x => [x.blockId, x.weightKg, x.reps])).toEqual([[bench, 60, 8]]);
  });

  it("end to end: a synthetic daily logged in the DB clears in the engine", () => {
    const s = addSession(1, "2026-12-01T18:00:00Z");
    const at = "2026-12-01T18:10:00Z";
    addSet(addBlock(s, builtin("Push Up", "bodyweight")), { reps: 20, doneAt: at });
    addSet(addBlock(s, builtin("Crunch", "bodyweight")), { reps: 20, doneAt: at });
    addSet(addBlock(s, builtin("Squat", "bodyweight")), { reps: 30, doneAt: at });
    addSet(addBlock(s, builtin("Plank", "bodyweight")), { duration: 60, doneAt: at });
    const r = runEngine(loadSnapshot(db, 1), { enabled: true, startDate: "2026-12-01", tz: "UTC" }, "2026-12-01");
    expect(r.today.status).toBe("cleared");
    expect(r.state.totalXp).toBe(100);
  });

  it("end to end: a loaded workout from a loadout, plus cardio, earns workout and cardio XP", () => {
    const s = addSession(1, "2026-12-01T18:00:00Z", addRoutine(1, "Push Day", [["lift", 4]]));
    const bench = addBlock(s, builtin("Bench Press", "barbell"));
    for (let i = 0; i < 4; i++) addSet(bench, { weight: 60, reps: 8, doneAt: "2026-12-01T18:10:00Z" });
    addCardio(s, 20 * 60);
    const r = runEngine(loadSnapshot(db, 1), { enabled: true, startDate: "2026-12-01", tz: "UTC" }, "2026-12-01");
    // Effort: 4 sets at 60 kg of a first-time e1RM of 76 kg, 0.38 INOL each, 25 XP per INOL.
    expect(r.ledger.map(e => `${e.kind}:${e.xp}`)).toEqual(["workout_show_up:40", "workout_effort:38", "workout_loadout:25", "cardio:20"]);
    expect(r.workout).toMatchObject({ loadedSets: 4, counts: true });
  });
});
