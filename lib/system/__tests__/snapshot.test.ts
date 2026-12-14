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
