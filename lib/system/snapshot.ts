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
  /** How the exercise is logged, e.g. "weight_reps". Records only count weight_reps exercises. */
  logType: string;
  /** Movement pattern from the exercise library (e.g. "squat", "h_push"); null if none. */
  pattern: string | null;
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

export type SnapshotRoutine = {
  id: number;
  name: string;
  /** Prescribed working sets: the sum of `sets_count` over the routine's lift blocks. */
  liftSets: number;
};

export type SnapshotProgram = {
  id: number;
  /** UTC ISO timestamp the program was created. */
  createdAt: string;
  /** Weekday 0 = Sunday … 6 = Saturday (JavaScript `getDay()`, as upstream's Today page uses). */
  days: { weekday: number; routineId: number }[];
};

export type Snapshot = {
  userId: number;
  exercises: SnapshotExercise[];
  sessions: SnapshotSession[];
  bodyEntries: SnapshotBodyEntry[];
  /** The user's active program, picked the way upstream's Today page does; null if none. */
  activeProgram: SnapshotProgram | null;
  /** The user's routines, for prescribed sets. */
  routines: SnapshotRoutine[];
};

export function loadSnapshot(database: Database.Database, userId: number): Snapshot {
  const exercises = (database.prepare(
    `SELECT id, name, equipment, is_builtin, created_by, log_type, pattern FROM exercises
     WHERE is_builtin = 1 OR created_by = ? ORDER BY id`,
  ).all(userId) as { id: number; name: string; equipment: string; is_builtin: number; created_by: number | null; log_type: string; pattern: string | null }[])
    .map(e => ({ id: e.id, name: e.name, equipment: e.equipment, isBuiltin: e.is_builtin === 1, createdBy: e.created_by, logType: e.log_type, pattern: e.pattern }));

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

  const program = database.prepare(
    `SELECT id, created_at FROM programs WHERE user_id = ? AND active = 1 ORDER BY id DESC LIMIT 1`,
  ).get(userId) as { id: number; created_at: string } | undefined;
  const activeProgram: SnapshotProgram | null = program
    ? {
      id: program.id,
      createdAt: program.created_at,
      days: (database.prepare(`SELECT weekday, routine_id FROM program_days WHERE program_id = ? ORDER BY weekday`)
        .all(program.id) as { weekday: number; routine_id: number }[])
        .map(d => ({ weekday: d.weekday, routineId: d.routine_id })),
    }
    : null;

  const routines = (database.prepare(
    `SELECT r.id, r.name, COALESCE(SUM(CASE WHEN rb.kind = 'lift' THEN rb.sets_count END), 0) lift_sets
     FROM routines r LEFT JOIN routine_blocks rb ON rb.routine_id = r.id
     WHERE r.user_id = ? GROUP BY r.id ORDER BY r.id`,
  ).all(userId) as { id: number; name: string; lift_sets: number }[])
    .map(r => ({ id: r.id, name: r.name, liftSets: r.lift_sets }));

  return { userId, exercises, sessions, bodyEntries, activeProgram, routines };
}
