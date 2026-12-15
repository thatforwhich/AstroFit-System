// Server glue for the loadout save prompt (SPEC §14): compares a finished workout with the loadout
// it was started from, and on "Yes" writes today's numbers into the loadout. Reads and writes go
// through AstroFit's own repo functions, which scope everything to the user; the comparison is the
// pure `matchWorkout`. Server-only: it uses lib/db.ts.

import { bad, type UserRow } from "../api";
import { db } from "../db";
import { listRoutines, updateRoutine } from "../repo/routines";
import { getSession } from "../repo/sessions";
import type { LoadoutPromptDTO, RoutineDTO, SessionDTO } from "../types";
import { matchWorkout, workingCount, type LoadoutMatch } from "./loadouts";

type Compared = { session: SessionDTO; loadout: RoutineDTO; matches: LoadoutMatch[] };

/** Null when the workout wasn't started from a loadout, or that loadout has been deleted. */
function compare(user: UserRow, sessionId: number): Compared | null {
  const session = getSession(user, sessionId); // 404 for another user's workout
  if (session.routineId == null) return null;
  const loadout = listRoutines(user.id).find(r => r.id === session.routineId);
  if (!loadout) return null;
  const workout = session.blocks.flatMap(b => (b.kind === "lift"
    ? [{ exerciseId: b.exercise.id, sets: b.sets.filter(s => s.done).map(s => ({ kind: s.kind, weightKg: s.weightKg, reps: s.reps })) }]
    : []));
  const blocks = loadout.blocks.map(b => ({ kind: b.kind, exerciseId: b.exerciseId, logType: b.exercise?.logType ?? null, sets: b.sets }));
  return { session, loadout, matches: matchWorkout(blocks, workout, user.weight_unit) };
}

/**
 * The finish screen's question: "Save today's numbers to the loadout?". Null when there is nothing
 * to ask: the workout isn't finished, didn't come from a loadout, or did what the loadout holds.
 */
export function loadoutPrompt(user: UserRow, sessionId: number): LoadoutPromptDTO | null {
  const c = compare(user, sessionId);
  if (!c || !c.session.endedAt) return null;
  const changes = c.matches.filter(m => m.differs).map(m => ({
    exercise: c.loadout.blocks[m.index].exercise?.displayName ?? "Exercise", before: m.before, today: m.today,
  }));
  return changes.length ? { routineId: c.loadout.id, name: c.loadout.name, changes } : null;
}

/**
 * "Yes": every loadout exercise done in this workout takes today's sets as its numbers, and its set
 * count follows (so Loadout complete keeps counting the loadout's working sets). Exercises the
 * workout skipped or added, and the loadout's order, rest and rep ranges, stay as they are.
 */
export function saveToLoadout(user: UserRow, sessionId: number) {
  return db.transaction(() => {
    const c = compare(user, sessionId);
    if (!c) throw bad("This workout didn't come from a loadout");
    if (!c.session.endedAt) throw bad("Finish the workout first");
    const today = new Map(c.matches.map(m => [m.index, m.today]));
    if (!today.size) throw bad("Nothing from the loadout was done in this workout");
    const blocks = c.loadout.blocks.map((b, i) => {
      const sets = today.get(i);
      return sets ? { ...b, sets, setsCount: workingCount(sets) } : b;
    });
    updateRoutine(user.id, c.loadout.id, { blocks });
    return { ok: true, routineId: c.loadout.id, saved: today.size };
  })();
}
