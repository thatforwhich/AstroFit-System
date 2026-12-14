// The System's only window into upstream AstroFit tables. Read-only queries, returned as plain
// objects. If upstream's schema changes, this file (and its test) is the only System code that
// should need to change. Takes the database as a parameter so it never opens the DB on import.

import type Database from "better-sqlite3";

export type SnapshotExercise = {
  id: number;
  name: string;
  equipment: string;
  isBuiltin: boolean;
  /** Owner of a custom exercise; null for built-ins. */
  createdBy: number | null;
};

export type SetKind = "normal" | "warmup" | "drop" | "failure";

/** A done set from a lift block. Not-done sets and cardio blocks are never included. */
export type SnapshotSet = {
  id: number;
  blockId: number;
  exerciseId: number | null;
  kind: SetKind;
  weightKg: number | null;
  reps: number | null;
  durationS: number | null;
  rpe: number | null;
  /** UTC ISO timestamp, or null for sets saved without one. */
  doneAt: string | null;
};

export type SnapshotSession = {
  id: number;
  routineId: number | null;
  name: string;
  startedAt: string;
  endedAt: string | null;
  source: string;
  sets: SnapshotSet[];
};

export type SnapshotBodyEntry = {
  id: number;
  /** Bare YYYY-MM-DD, already a local day. */
  date: string;
  weightKg: number | null;
};

export type Snapshot = {
  userId: number;
  exercises: SnapshotExercise[];
  sessions: SnapshotSession[];
  bodyEntries: SnapshotBodyEntry[];
};

export function loadSnapshot(database: Database.Database, userId: number): Snapshot {
  const exercises = (database.prepare(
    `SELECT id, name, equipment, is_builtin, created_by FROM exercises
     WHERE is_builtin = 1 OR created_by = ? ORDER BY id`,
  ).all(userId) as { id: number; name: string; equipment: string; is_builtin: number; created_by: number | null }[])
    .map(e => ({ id: e.id, name: e.name, equipment: e.equipment, isBuiltin: e.is_builtin === 1, createdBy: e.created_by }));

  const sessionRows = database.prepare(
    `SELECT id, routine_id, name, started_at, ended_at, source FROM sessions
     WHERE user_id = ? ORDER BY started_at, id`,
  ).all(userId) as { id: number; routine_id: number | null; name: string; started_at: string; ended_at: string | null; source: string }[];

  const sessions: SnapshotSession[] = sessionRows.map(s => ({
    id: s.id, routineId: s.routine_id, name: s.name, startedAt: s.started_at, endedAt: s.ended_at, source: s.source, sets: [],
  }));
  const byId = new Map(sessions.map(s => [s.id, s]));

  const setRows = database.prepare(
    `SELECT st.id, st.block_id, b.session_id, b.exercise_id, st.kind, st.weight_kg, st.reps, st.duration_s, st.rpe, st.done_at
     FROM sets st
     JOIN blocks b ON b.id = st.block_id
     JOIN sessions s ON s.id = b.session_id
     WHERE s.user_id = ? AND b.kind = 'lift' AND st.done = 1
     ORDER BY b.session_id, b.position, b.id, st.position, st.id`,
  ).all(userId) as {
    id: number; block_id: number; session_id: number; exercise_id: number | null; kind: SetKind;
    weight_kg: number | null; reps: number | null; duration_s: number | null; rpe: number | null; done_at: string | null;
  }[];
  for (const r of setRows) {
    byId.get(r.session_id)?.sets.push({
      id: r.id, blockId: r.block_id, exerciseId: r.exercise_id, kind: r.kind, weightKg: r.weight_kg,
      reps: r.reps, durationS: r.duration_s, rpe: r.rpe, doneAt: r.done_at,
    });
  }

  const bodyEntries = (database.prepare(
    `SELECT id, date, weight_kg FROM body_entries WHERE user_id = ? ORDER BY date, id`,
  ).all(userId) as { id: number; date: string; weight_kg: number | null }[])
    .map(b => ({ id: b.id, date: b.date, weightKg: b.weight_kg }));

  return { userId, exercises, sessions, bodyEntries };
}
