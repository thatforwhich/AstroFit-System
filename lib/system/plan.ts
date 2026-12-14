// SPEC §4: plan quests on training days. Pure.
// A training day is a weekday with a program_days row in the active program. Weekdays use
// JavaScript's getDay() convention (0 = Sunday), as upstream's Today page and lib/builder.ts do.

import { addDays, localDay } from "../tz";
import { isFinished, isWorking, type LiftHistory } from "./lifts";
import type { Rules } from "./rules";
import type { Snapshot, SnapshotSession } from "./snapshot";

export type PlannedDay = {
  day: string;
  routineId: number;
  routineName: string;
  /** Prescribed working sets: the routine's lift sets. */
  prescribedSets: number;
};

export type PlanOutcome = PlannedDay & {
  /** The session that cleared "Show up", if any. */
  sessionId: number | null;
  /** Local day of that session: the planned day, or the next day for a make-up. */
  doneOn: string | null;
  madeUp: boolean;
};

export type PlanEvent = {
  key: string;
  day: string;
  kind: "plan_show_up" | "plan_full_volume" | "plan_beat_last_time" | "plan_record" | "plan_missed";
  xp: number;
  reason: string;
};

/** 0 = Sunday … 6 = Saturday for a YYYY-MM-DD day. */
export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

/**
 * Training days in [from, to]. Only the active program counts, and only from the local day it
 * was created: there is no record of which program was active before that.
 */
export function plannedDays(snapshot: Snapshot, from: string, to: string, tz: string): PlannedDay[] {
  const program = snapshot.activeProgram;
  if (!program || program.days.length === 0) return [];
  const created = localDay(program.createdAt, tz);
  const routines = new Map(snapshot.routines.map(r => [r.id, r]));
  const byWeekday = new Map(program.days.map(d => [d.weekday, d.routineId]));
  const out: PlannedDay[] = [];
  for (let day = from > created ? from : created; day <= to; day = addDays(day, 1)) {
    const routineId = byWeekday.get(weekdayOf(day));
    if (routineId == null) continue;
    const r = routines.get(routineId);
    out.push({ day, routineId, routineName: r?.name ?? "", prescribedSets: r?.liftSets ?? 0 });
  }
  return out;
}

const sessionDay = (s: SnapshotSession, tz: string) => localDay(s.startedAt, tz);

/**
 * Matches finished sessions to planned days. A session clears at most one planned day.
 * On-time sessions are matched first (earliest session wins), then make-ups: a session of the
 * same routine on the next local day that wasn't needed for that day's own plan.
 */
export function matchPlan(snapshot: Snapshot, planned: PlannedDay[], tz: string, rules: Rules): PlanOutcome[] {
  const finished = snapshot.sessions
    .filter(s => isFinished(s) && s.routineId != null)
    .sort((a, b) => a.startedAt.localeCompare(b.startedAt) || a.id - b.id);
  const dayOf = new Map(finished.map(s => [s.id, sessionDay(s, tz)]));
  const used = new Set<number>();
  const find = (day: string, routineId: number) =>
    finished.find(s => !used.has(s.id) && s.routineId === routineId && dayOf.get(s.id) === day);

  const out: PlanOutcome[] = planned.map(p => ({ ...p, sessionId: null, doneOn: null, madeUp: false }));
  for (const o of out) {
    const s = find(o.day, o.routineId);
    if (s) { used.add(s.id); o.sessionId = s.id; o.doneOn = o.day; }
  }
  for (const o of out) {
    if (o.sessionId != null) continue;
    for (let late = 1; late <= rules.makeupDays && o.sessionId == null; late++) {
      const day = addDays(o.day, late);
      const s = find(day, o.routineId);
      if (s) { used.add(s.id); o.sessionId = s.id; o.doneOn = day; o.madeUp = true; }
    }
  }
  return out;
}

/** Ledger events for matched plan days, up to `today`. */
export function planEvents(
  snapshot: Snapshot, outcomes: PlanOutcome[], history: LiftHistory, today: string, rules: Rules,
): PlanEvent[] {
  const sessions = new Map(snapshot.sessions.map(s => [s.id, s]));
  const events: PlanEvent[] = [];
  const x = rules.plan;
  for (const o of outcomes) {
    const key = `plan:${o.day}`;
    const session = o.sessionId != null ? sessions.get(o.sessionId) : undefined;
    if (!session || !o.doneOn) {
      const windowEnds = addDays(o.day, rules.makeupDays);
      // SPEC §6.2: the make-up window passed with no session. Dated the window's last day.
      if (windowEnds < today) events.push({ key, day: windowEnds, kind: "plan_missed", xp: rules.penalty.planMissedXp, reason: `Planned session missed: ${o.routineName}` });
      continue;
    }
    const day = o.doneOn;
    events.push({ key, day, kind: "plan_show_up", xp: x.showUp, reason: o.madeUp ? `Made up planned session: ${o.routineName}` : `Showed up: ${o.routineName}` });
    if (o.madeUp) continue; // a make-up only clears "Show up"

    const working = session.sets.filter(isWorking).length;
    if (o.prescribedSets > 0 && working >= o.prescribedSets) {
      events.push({ key: `${key}:full_volume`, day, kind: "plan_full_volume", xp: x.fullVolume, reason: `Full volume: ${working}/${o.prescribedSets} working sets` });
    }
    let beatXp = 0;
    for (const ex of history.beatLastTime(session)) {
      const xp = Math.min(x.beatLastTime, x.beatLastTimeMax - beatXp);
      if (xp <= 0) break;
      beatXp += xp;
      events.push({ key: `${key}:beat:${ex}`, day, kind: "plan_beat_last_time", xp, reason: "Beat last time" });
    }
    let recordXp = 0;
    for (const ex of history.records(session)) {
      const xp = Math.min(x.record, x.recordMax - recordXp);
      if (xp <= 0) break;
      recordXp += xp;
      events.push({ key: `${key}:record:${ex}`, day, kind: "plan_record", xp, reason: "New e1RM record" });
    }
  }
  return events;
}
