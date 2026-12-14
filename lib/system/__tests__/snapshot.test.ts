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

function addSession(userId: number, startedAt: string) {
  return Number(db.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (?, 'Synthetic', ?, ?)").run(userId, startedAt, startedAt).lastInsertRowid);
}

function addBlock(sessionId: number, exerciseId: number | null, kind: "lift" | "cardio" = "lift") {
  return Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, ?, ?)").run(sessionId, kind, exerciseId).lastInsertRowid);
}

function addSet(blockId: number, o: { reps?: number; duration?: number; kind?: string; done?: 0 | 1; doneAt?: string | null }) {
  db.prepare("INSERT INTO sets (block_id, kind, reps, duration_s, done, done_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(blockId, o.kind ?? "normal", o.reps ?? null, o.duration ?? null, o.done ?? 1, o.doneAt ?? null);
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
    addBlock(s1, null, "cardio");
    db.prepare("INSERT INTO body_entries (user_id, date, weight_kg) VALUES (1, '2026-12-01', 80.5)").run();

    const snap = loadSnapshot(db, 1);
    expect(snap.userId).toBe(1);
    expect(snap.sessions).toHaveLength(1);
    expect(snap.sessions[0]).toMatchObject({ id: s1, name: "Synthetic", startedAt: "2026-12-01T10:00:00Z", source: "app", routineId: null });
    expect(snap.sessions[0].sets.map(s => [s.kind, s.reps])).toEqual([["normal", 20], ["warmup", 5]]);
    expect(snap.bodyEntries).toEqual([{ id: 1, date: "2026-12-01", weightKg: 80.5 }]);
  });

  it("is scoped to one user", () => {
    const s2 = addSession(2, "2026-12-01T10:00:00Z");
    addSet(addBlock(s2, builtin("Push Up", "bodyweight")), { reps: 20, doneAt: "2026-12-01T10:05:00Z" });
    db.prepare("INSERT INTO body_entries (user_id, date, weight_kg) VALUES (2, '2026-12-01', 70)").run();
    db.prepare("INSERT INTO exercises (name, equipment, created_by) VALUES ('Sit Up', 'bodyweight', 2)").run();

    const snap = loadSnapshot(db, 1);
    expect(snap.sessions).toEqual([]);
    expect(snap.bodyEntries).toEqual([]);
    expect(snap.exercises.some(e => e.name === "Sit Up")).toBe(false);
  });

  it("finds the seeded built-ins the daily mapping needs, and the user's custom Sit Up", () => {
    const sitUp = Number(db.prepare("INSERT INTO exercises (name, equipment, created_by) VALUES ('Sit Up', 'bodyweight', 1)").run().lastInsertRowid);
    const m = resolveDailyMapping(loadSnapshot(db, 1).exercises);
    expect(m.pushup).toEqual([builtin("Push Up", "bodyweight")]);
    expect(m.situp).toEqual([builtin("Crunch", "bodyweight"), sitUp]);
    expect(m.squat).toEqual([builtin("Squat", "bodyweight")]);
    expect(m.plank).toEqual([builtin("Plank", "bodyweight")]);
  });

  it("reads the active program, its weekdays, routines with prescribed lift sets, and log types", () => {
    const bench = builtin("Bench Press", "barbell");
    const r1 = Number(db.prepare("INSERT INTO routines (user_id, name) VALUES (1, 'Push Day')").run().lastInsertRowid);
    const r2 = Number(db.prepare("INSERT INTO routines (user_id, name) VALUES (1, 'Empty')").run().lastInsertRowid);
    db.prepare("INSERT INTO routine_blocks (routine_id, kind, exercise_id, sets_count) VALUES (?, 'lift', ?, 3), (?, 'lift', ?, 2), (?, 'cardio', NULL, 1)")
      .run(r1, bench, r1, bench, r1);
    const old = Number(db.prepare("INSERT INTO programs (user_id, name, goal, active, created_at) VALUES (1, 'Old', 'strength', 0, '2026-10-01T00:00:00.000Z')").run().lastInsertRowid);
    const cur = Number(db.prepare("INSERT INTO programs (user_id, name, goal, active, created_at) VALUES (1, 'Current', 'strength', 1, '2026-11-01T09:00:00.000Z')").run().lastInsertRowid);
    db.prepare("INSERT INTO program_days (program_id, weekday, routine_id) VALUES (?, 1, ?), (?, 4, ?), (?, 2, ?)").run(cur, r1, cur, r2, old, r1);
    db.prepare("INSERT INTO programs (user_id, name, goal, active) VALUES (2, 'Bob', 'strength', 1)").run();

    const snap = loadSnapshot(db, 1);
    expect(snap.activeProgram).toEqual({ id: cur, createdAt: "2026-11-01T09:00:00.000Z", days: [{ weekday: 1, routineId: r1 }, { weekday: 4, routineId: r2 }] });
    expect(snap.routines).toEqual([{ id: r1, name: "Push Day", liftSets: 5 }, { id: r2, name: "Empty", liftSets: 0 }]);
    expect(snap.exercises.find(e => e.id === bench)?.logType).toBe("weight_reps");
    expect(snap.exercises.find(e => e.name === "Plank")?.logType).toBe("time");
    expect(snap.exercises.find(e => e.id === bench)?.pattern).toBe("h_push");
    expect(snap.exercises.find(e => e.id === builtin("Deadlift", "barbell"))?.pattern).toBe("hinge");
    expect(loadSnapshot(db, 2).routines).toEqual([]);
  });

  it("has no active program when none is active", () => {
    db.prepare("INSERT INTO programs (user_id, name, goal, active) VALUES (1, 'Off', 'strength', 0)").run();
    expect(loadSnapshot(db, 1).activeProgram).toBeNull();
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
});
