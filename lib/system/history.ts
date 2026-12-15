// Progress history (SPEC §14): the latest workout days, each with the XP the System booked for it.
// Pure: the snapshot and the engine's ledger in, rows out.

import { localDay } from "../tz";
import type { LedgerEntry, LedgerKind } from "./engine";
import { WORKOUT_QUESTS } from "./projection";
import type { Snapshot } from "./snapshot";

/** What a workout day earns: its workout quests (SPEC §4) and its cardio (SPEC §10b). */
const DAY_KINDS: readonly LedgerKind[] = [...WORKOUT_QUESTS, "cardio"];

export type HistoryDay = {
  /** The local day. */
  day: string;
  /** The day's finished sessions, oldest first. */
  sessions: { id: number; name: string }[];
  /** Done lift sets that aren't warm-ups. */
  sets: number;
  /** Start to finish, summed over the sessions. */
  durationS: number;
  /** Cardio distance logged that day, in meters (0 if none). */
  distanceM: number;
  /** XP the day's workout quests and cardio booked; null when the System is off. */
  xp: number | null;
};

/**
 * The latest `limit` local days with a finished session, newest first. One row a day, because the
 * System judges one workout per local day (SPEC §4). Sessions named `skipName` (the quick-log
 * daily quest's own session) are left out.
 */
export function historyDays(snapshot: Snapshot, ledger: LedgerEntry[] | null, tz: string, limit: number, skipName?: string): HistoryDay[] {
  const byDay = new Map<string, HistoryDay>();
  for (const s of snapshot.sessions) {
    if (!s.endedAt || s.name === skipName) continue;
    const day = localDay(s.startedAt, tz);
    let d = byDay.get(day);
    if (!d) byDay.set(day, (d = { day, sessions: [], sets: 0, durationS: 0, distanceM: 0, xp: null }));
    d.sessions.push({ id: s.id, name: s.name });
    d.sets += s.sets.filter(x => x.kind !== "warmup").length;
    d.durationS += Math.max(0, Math.round((Date.parse(s.endedAt) - Date.parse(s.startedAt)) / 1000));
    d.distanceM += s.cardio.reduce((n, c) => n + (c.distanceM ?? 0), 0);
  }
  const days = [...byDay.values()].sort((a, b) => b.day.localeCompare(a.day)).slice(0, Math.max(0, limit));
  if (ledger) {
    const xp = new Map<string, number>();
    for (const e of ledger) if (DAY_KINDS.includes(e.kind)) xp.set(e.day, (xp.get(e.day) ?? 0) + e.xp);
    for (const d of days) d.xp = xp.get(d.day) ?? 0;
  }
  return days;
}
