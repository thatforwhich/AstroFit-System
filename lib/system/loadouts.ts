// Loadouts' own numbers (SPEC §14, R5): pure helpers shared by the server and the loadout editor.
// A loadout's lift block either has numbers of its own (weight × reps for each set, warm-ups
// included) or none, and then a workout fills it from last time plus progression, as before.
// The numbers live in `system_loadout_sets` (store.ts). Weights are kg here; pages convert them
// only for display and input (lib/units.ts). No DB and no clock, so pages can import this file.

import { fmtWeight, type WeightUnit } from "../units";
import type { LoadoutSetDTO, LogType, PrevSet, SetKind, Suggestion } from "../types";

export type LoadoutSet = LoadoutSetDTO;

/** A set a new workout block starts with. */
export type PlannedSet = { kind: SetKind; weightKg: number | null; reps: number | null; durationS: number | null };

export const SET_KINDS: readonly SetKind[] = ["normal", "warmup", "drop", "failure"];
/** Sets per loadout exercise, warm-ups included. The same cap the loadout's set count always had. */
export const MAX_LOADOUT_SETS = 20;
export const MAX_LOADOUT_WEIGHT_KG = 2000;
export const MAX_LOADOUT_REPS = 1000;

export const isWarmup = (s: { kind: SetKind }) => s.kind === "warmup";

/** Working sets: everything but warm-ups, as `sets_count` and Loadout complete (SPEC §4) count them. */
export const workingCount = (sets: readonly { kind: SetKind }[]) => sets.filter(s => !isWarmup(s)).length;

/** True when a list holds any number at all. A list of blank sets is no numbers. */
export const hasNumbers = (sets: readonly LoadoutSet[] | null | undefined) =>
  !!sets?.some(s => s.weightKg != null || s.reps != null);

/** `count` blank normal sets: how the editor shows a block that has no numbers yet. */
export const blankSets = (count: number): LoadoutSet[] =>
  Array.from({ length: Math.max(1, Math.min(MAX_LOADOUT_SETS, Math.round(count) || 1)) }, () => ({ kind: "normal", weightKg: null, reps: null }));

// ── Input ───────────────────────────────────────────────────────────────────

export type CleanedSets = { ok: true; sets: LoadoutSet[] | null } | { ok: false; error: string };

/**
 * Checks a loadout block's numbers from a request. `sets: null` means no numbers: nothing was sent,
 * or every set is blank. Reps are whole numbers (0 counts as blank); weights are kg.
 */
export function cleanLoadoutSets(v: unknown): CleanedSets {
  if (v == null) return { ok: true, sets: null };
  if (!Array.isArray(v)) return { ok: false, error: "Sets must be a list" };
  if (v.length > MAX_LOADOUT_SETS) return { ok: false, error: `At most ${MAX_LOADOUT_SETS} sets per exercise` };
  const out: LoadoutSet[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") return { ok: false, error: "Invalid set" };
    const s = raw as Record<string, unknown>;
    const kind = s.kind ?? "normal";
    if (!SET_KINDS.includes(kind as SetKind)) return { ok: false, error: "Invalid set type" };
    const w = s.weightKg, r = s.reps;
    if (w != null && (typeof w !== "number" || !Number.isFinite(w) || w < 0 || w > MAX_LOADOUT_WEIGHT_KG)) {
      return { ok: false, error: `Weight must be a number from 0 to ${MAX_LOADOUT_WEIGHT_KG} kg` };
    }
    if (r != null && (typeof r !== "number" || !Number.isFinite(r) || r < 0 || r > MAX_LOADOUT_REPS)) {
      return { ok: false, error: `Reps must be a number from 0 to ${MAX_LOADOUT_REPS}` };
    }
    const reps = r == null ? null : Math.round(r);
    out.push({ kind: kind as SetKind, weightKg: w == null ? null : w, reps: reps ? reps : null });
  }
  if (!hasNumbers(out)) return { ok: true, sets: null };
  if (!workingCount(out)) return { ok: false, error: "Each exercise needs at least one working set" };
  return { ok: true, sets: out };
}

// ── "Same for every set" ────────────────────────────────────────────────────

/** The editor's shortcut: the warm-ups as they are, then `count` normal sets of the same weight × reps. */
export function sameForEverySet(warmups: readonly LoadoutSet[], count: number, weightKg: number | null, reps: number | null): LoadoutSet[] {
  const lead = warmups.filter(isWarmup).slice(0, MAX_LOADOUT_SETS - 1);
  const n = Math.max(1, Math.min(MAX_LOADOUT_SETS - lead.length, Math.round(count) || 1));
  return [...lead, ...Array.from({ length: n }, () => ({ kind: "normal" as const, weightKg, reps }))];
}

/**
 * The shortcut's numbers when a list is in its shape (any warm-ups first, then normal sets that
 * share one weight and rep count), else null.
 */
export function sharedNumbers(sets: readonly LoadoutSet[]): { count: number; weightKg: number | null; reps: number | null } | null {
  const lead = sets.findIndex(s => !isWarmup(s));
  if (lead < 0) return null;
  const work = sets.slice(lead);
  const [first] = work;
  const same = work.every(s => s.kind === "normal" && s.weightKg === first.weightKg && s.reps === first.reps);
  return same ? { count: work.length, weightKg: first.weightKg, reps: first.reps } : null;
}

// ── Seeding a workout ───────────────────────────────────────────────────────

export type SeedInput = {
  /** The loadout block's own numbers, if it has any. */
  loadout?: readonly LoadoutSet[] | null;
  /** The last finished session's done sets of this exercise (Strong's "Previous" column). */
  previous: readonly PrevSet[];
  /** What progression says after last time, if anything. */
  suggestion: Pick<Suggestion, "status" | "lastWeightKg" | "nextWeightKg" | "repMin"> | null;
  /** Working sets wanted (a loadout block's `sets_count`), when there is a number. */
  count?: number | null;
  repMin?: number | null;
  targetWeightKg?: number | null;
};

/**
 * The sets a new lift block starts with (SPEC §14). A loadout block with numbers of its own starts
 * with exactly those, every time, whatever was lifted since. Anything else starts from last time
 * plus progression (`lastTimePlan`).
 */
export function seedPlan(o: SeedInput): PlannedSet[] {
  if (o.loadout?.length) return o.loadout.map(s => ({ kind: s.kind, weightKg: s.weightKg, reps: s.reps, durationS: null }));
  return lastTimePlan(o);
}

/**
 * AstroFit's prefill, unchanged since before loadouts had numbers: last time's sets, padded with
 * copies of the last one up to `count` working sets, with the weight raised where progression says
 * "increase". With no history: `count` sets (default 3) of the target weight at the bottom of the
 * rep range.
 */
export function lastTimePlan(o: Omit<SeedInput, "loadout">): PlannedSet[] {
  const sug = o.suggestion;
  if (o.previous.length) {
    let plan: PlannedSet[] = o.previous.map(p => ({ kind: p.kind, weightKg: p.weightKg, reps: p.reps, durationS: p.durationS }));
    if (o.count && o.count > workingCount(plan)) {
      const last = plan[plan.length - 1];
      while (workingCount(plan) < o.count) plan.push({ ...last, kind: "normal" });
    }
    if (sug?.status === "increase") {
      plan = plan.map(p => (p.kind === "normal" || p.kind === "failure") && Math.abs((p.weightKg ?? 0) - sug.lastWeightKg) < 0.01
        ? { ...p, weightKg: sug.nextWeightKg, reps: sug.repMin }
        : p);
    }
    return plan;
  }
  const n = o.count ?? 3;
  return Array.from({ length: n }, () => ({ kind: "normal" as SetKind, weightKg: o.targetWeightKg ?? null, reps: o.repMin ?? null, durationS: null }));
}

// ── The save prompt ─────────────────────────────────────────────────────────

/** Weights as the user reads them: the same when they show the same in their unit (0.1 steps). */
function sameWeight(a: number | null, b: number | null, unit: WeightUnit) {
  if (a == null || b == null) return a === b;
  return fmtWeight(a, unit) === fmtWeight(b, unit);
}

/** True when two lists have the same working sets: how many, and each one's weight and reps. Warm-ups and kinds aside. */
export function sameWorkingNumbers(a: readonly LoadoutSet[], b: readonly LoadoutSet[], unit: WeightUnit): boolean {
  const wa = a.filter(s => !isWarmup(s)), wb = b.filter(s => !isWarmup(s));
  return wa.length === wb.length && wa.every((s, i) => s.reps === wb[i].reps && sameWeight(s.weightKg, wb[i].weightKg, unit));
}

/** A loadout block, as far as the save prompt needs it. */
export type LoadoutBlockIn = { kind: "lift" | "cardio"; exerciseId: number | null; logType: LogType | null; sets: readonly LoadoutSet[] | null | undefined };
/** One lift block of a finished workout: its done sets in order. */
export type WorkoutLiftIn = { exerciseId: number; sets: readonly LoadoutSet[] };
export type LoadoutMatch = {
  /** The block's index in the loadout. */
  index: number;
  exerciseId: number;
  /** The loadout's numbers for it, or null when it has none. */
  before: LoadoutSet[] | null;
  /** Today's done sets, warm-ups included: what "Save" writes. */
  today: LoadoutSet[];
  differs: boolean;
};

/**
 * Pairs a finished workout with the loadout it was started from (SPEC §14's save prompt). Each
 * loadout lift block takes the first unused workout block of the same exercise, so reordering,
 * extra exercises and a skipped one change nothing. Timed exercises have no numbers and are left
 * out, and so is a block without a working set today. A pair `differs` when the loadout has no
 * numbers for it yet, or the working sets differ in count, weight or reps.
 */
export function matchWorkout(loadout: readonly LoadoutBlockIn[], workout: readonly WorkoutLiftIn[], unit: WeightUnit): LoadoutMatch[] {
  const used = new Set<number>();
  const out: LoadoutMatch[] = [];
  loadout.forEach((b, index) => {
    if (b.kind !== "lift" || b.exerciseId == null || b.logType === "time") return;
    // A block with only warm-ups done doesn't take the slot: a later block of the exercise with work can.
    const j = workout.findIndex((w, k) => !used.has(k) && w.exerciseId === b.exerciseId && workingCount(w.sets) > 0);
    if (j < 0) return;
    used.add(j);
    const today = workout[j].sets.slice(0, MAX_LOADOUT_SETS).map(s => ({ kind: s.kind, weightKg: s.weightKg, reps: s.reps }));
    if (!workingCount(today)) return;
    const before = hasNumbers(b.sets) ? b.sets!.map(s => ({ ...s })) : null;
    out.push({ index, exerciseId: b.exerciseId, before, today, differs: !before || !sameWorkingNumbers(before, today, unit) });
  });
  return out;
}

/**
 * Working sets in a few words, in the user's unit: "3 × 8 at 60 kg", "60 × 8, 62.5 × 6 kg", or, when
 * only some sets have a weight, "60 kg × 8, 10 reps".
 */
export function describeSets(sets: readonly LoadoutSet[] | null | undefined, unit: WeightUnit): string {
  const work = (sets ?? []).filter(s => !isWarmup(s));
  if (!work.length) return "";
  const reps = (s: LoadoutSet) => (s.reps == null ? "–" : String(s.reps));
  const [first] = work;
  if (work.every(s => s.reps === first.reps && sameWeight(s.weightKg, first.weightKg, unit))) {
    return first.weightKg == null ? `${work.length} × ${reps(first)}` : `${work.length} × ${reps(first)} at ${fmtWeight(first.weightKg, unit)} ${unit}`;
  }
  if (work.every(s => s.weightKg == null)) return `${work.map(reps).join(", ")} reps`;
  if (work.every(s => s.weightKg != null)) return `${work.map(s => `${fmtWeight(s.weightKg!, unit)} × ${reps(s)}`).join(", ")} ${unit}`;
  return work.map(s => (s.weightKg == null ? `${reps(s)} reps` : `${fmtWeight(s.weightKg, unit)} ${unit} × ${reps(s)}`)).join(", ");
}
