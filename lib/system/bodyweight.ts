// Bodyweight on Home (SPEC §14): the latest weigh-in and the 7-day average. Pure, display only:
// no XP and no rules. The target lane, trend and projection (SPEC §11) come with R6.

import { addDays } from "../tz";
import type { SnapshotBodyEntry } from "./snapshot";

export type BodyweightSummary = {
  /** The latest weigh-in on or before today (kg), or null. */
  latest: { date: string; weightKg: number } | null;
  /** Mean of the weigh-ins in the 7 days ending today (today and the 6 before), in kg; null if none. */
  avg7: number | null;
  /** How many weigh-ins that average holds. */
  count7: number;
};

/** `entries` are body entries (one per local day); only those with a weight count. */
export function bodyweightSummary(entries: SnapshotBodyEntry[], today: string): BodyweightSummary {
  const weighed = entries
    .filter((e): e is SnapshotBodyEntry & { weightKg: number } => e.weightKg != null && e.weightKg > 0 && e.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const last = weighed[weighed.length - 1];
  const from = addDays(today, -6);
  const recent = weighed.filter(e => e.date >= from);
  return {
    latest: last ? { date: last.date, weightKg: last.weightKg } : null,
    avg7: recent.length ? recent.reduce((n, e) => n + e.weightKg, 0) / recent.length : null,
    count7: recent.length,
  };
}
