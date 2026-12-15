// Server-side glue between the pure engine and AstroFit: loads the snapshot, runs the engine for
// "today" in the user's stored zone (the clock lives here, never in the engine), caches the result,
// tracks which System messages were shown, and writes the quick-log "Daily Quest" session through
// AstroFit's own repo functions. Server-only: it uses lib/db.ts.

import { createHash } from "crypto";
import { bad, notFound } from "../api";
import { db, nowIso } from "../db";
import { addLiftBlock, addSet, createSession, deleteSet, getSession, updateSet } from "../repo/sessions";
import type { UserRow } from "../api";
import { addDays, localDay, safeTz } from "../tz";
import { resolveDailyMapping, runEngine, weeklyTargetOf, type EngineResult, type LedgerEntry, type LedgerKind, type Pause, type SystemConfig } from "./engine";
import { DAILY_PARTS, RULES, RULES_VERSION, type DailyPart } from "./rules";
import { bodyweightSummary } from "./bodyweight";
import { remaining } from "./notify";
import { projectSession } from "./projection";
import { loadSnapshot, type Snapshot } from "./snapshot";
import {
  ensureSystemTables, getConfig, markSeen, readCache, saveConfig, seenKeys, writeCache, type StoredConfig,
} from "./store";

/** Name of the session the quick-log button creates or extends. */
export const DAILY_SESSION_NAME = "Daily Quest";

/** Ledger kinds that pop up as a System window when the page opens (SPEC §13). */
export const POPUP_KINDS: readonly LedgerKind[] = [
  "level_up", "rank_up", "rank_down", "rank_decay", "trial_cleared", "comeback",
  "decay_warning", "daily_missed", "penalty_failed", "week_short",
];
/** At most this many popups at once; older unseen ones are still listed in the ledger. */
export const MAX_POPUPS = 5;
export const LEDGER_PAGE = 50;

/** Quick-log limits per set, so a typo can't log 100,000 push-ups. */
const MAX_REPS = 1000;
const MAX_PLANK_S = 3600;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: unknown): s is string => typeof s === "string" && DAY_RE.test(s) && addDays(s, 0) === s;

/**
 * Bumped when what the engine writes changes but no rule does, so cached results are recomputed
 * at once rather than at the next new set or local midnight. 1 (R3): ledger reasons and weekly
 * progress name ranks and count dailies and weigh-ins. A rule change bumps RULES_VERSION instead.
 */
export const OUTPUT_VERSION = 1;

/**
 * SPEC §15's history stamp. A hash of the snapshot itself rather than max(done_at, ended_at, body id):
 * that also catches edits and deletes, which don't move any maximum. Today is part of it because
 * the result depends on it, and so are the config and OUTPUT_VERSION.
 */
export function historyStamp(snapshot: Snapshot, config: StoredConfig, today: string): string {
  return createHash("sha1").update(JSON.stringify(snapshot)).update(JSON.stringify({ ...config, updatedAt: undefined }))
    .update(`|${today}|out:${OUTPUT_VERSION}`).digest("hex");
}

export type Computed = { config: StoredConfig; snapshot: Snapshot; today: string; result: EngineResult; cached: boolean };

/** Runs the engine for a user, or reuses the cache when nothing changed. Null when never set up. */
export function compute(userId: number, now = nowIso()): Computed | null {
  ensureSystemTables(db);
  const config = getConfig(db, userId);
  if (!config) return null;
  const tz = safeTz(config.tz);
  const today = localDay(now, tz);
  const snapshot = loadSnapshot(db, userId);
  const stamp = historyStamp(snapshot, config, today);
  const cache = readCache(db, userId);
  if (cache && cache.rulesVersion === RULES_VERSION && cache.historyStamp === stamp) {
    return { config, snapshot, today, result: cache.result, cached: true };
  }
  const result = runEngine(snapshot, config, today, RULES);
  writeCache(db, userId, stamp, result, now);
  return { config, snapshot, today, result, cached: false };
}

// Pure; lives with the push planner, which needs it too.
export { remaining } from "./notify";
type Amounts = Record<DailyPart, number>;

function mappingView(c: Computed) {
  const mapping = resolveDailyMapping(c.snapshot.exercises, c.config.dailyMap, RULES);
  const names = new Map(c.snapshot.exercises.map(e => [e.id, e.name + (e.equipment && e.equipment !== "bodyweight" ? ` (${e.equipment})` : "")]));
  const out = {} as Record<DailyPart, { id: number; name: string }[]>;
  for (const p of DAILY_PARTS) out[p] = mapping[p].map(id => ({ id, name: names.get(id) ?? `#${id}` }));
  return out;
}

function unseenPopups(userId: number, result: EngineResult) {
  const seen = seenKeys(db, userId);
  return result.ledger.filter(e => POPUP_KINDS.includes(e.kind) && !seen.has(e.key));
}

/**
 * GET /api/system/popups: the unseen System windows only, for the app-wide popup (M5), with what
 * their scrolls need to say (R3): today, the level and the XP to the next one.
 */
export function popupsView(userId: number, now?: string) {
  const c = compute(userId, now);
  if (!c || !c.config.enabled) return { popups: [] as LedgerEntry[], unseenCount: 0, context: null };
  const unseen = unseenPopups(userId, c.result);
  const { level, xpToNext } = c.result.state;
  return { popups: unseen.slice(-MAX_POPUPS), unseenCount: unseen.length, context: { today: c.today, level, xpToNext } };
}

/**
 * GET /api/system/live?session=N (R4): the workout screen's live view, what finishing that session
 * now would add (SPEC §4, §14). For a finished session it is the finish tally. The engine's cached
 * result is the "unfinished" side of a live session, so only the "finished" side runs here.
 */
export function sessionView(userId: number, sessionId: number, now = nowIso()) {
  const c = compute(userId, now);
  if (!c) return { configured: false as const };
  const p = projectSession(c.snapshot, sessionId, c.config, c.today, now, RULES, c.result);
  if (!p) throw notFound("Workout not found");
  return { configured: true as const, ...p };
}

/** The response of GET /api/system. */
export function systemView(userId: number, opts: { offset?: number; now?: string } = {}) {
  const c = compute(userId, opts.now);
  if (!c) return { configured: false as const, rulesVersion: RULES_VERSION };
  const { config, result } = c;

  const unseen = unseenPopups(userId, result);
  const newestFirst = [...result.ledger].reverse();
  const offset = Math.max(0, Math.floor(opts.offset ?? 0));

  return {
    configured: true as const,
    rulesVersion: result.rulesVersion,
    today: c.today,
    config: {
      enabled: config.enabled, startDate: config.startDate, tz: config.tz, pauses: config.pauses ?? [],
      dailyMap: config.dailyMap ?? {}, weightedVariant: config.weightedVariant ?? [], weeklyTarget: weeklyTargetOf(config, RULES),
    },
    state: result.state,
    daily: result.today,
    penalty: result.penalty,
    workout: result.workout,
    weeklyTarget: result.weeklyTarget,
    week: result.week,
    trials: result.trials,
    stats: result.stats,
    decay: result.decay,
    paused: result.paused,
    mapping: mappingView(c),
    /** Home's bodyweight card (SPEC §14): latest weigh-in and the 7-day average, in kg. */
    bodyweight: bodyweightSummary(c.snapshot.bodyEntries, c.today),
    quickLog: remaining(result),
    popups: unseen.slice(-MAX_POPUPS),
    unseenCount: unseen.length,
    ledger: { total: newestFirst.length, offset, entries: newestFirst.slice(offset, offset + LEDGER_PAGE) },
  };
}

/** Marks popups as shown. `all` marks every popup-kind entry in the current ledger. */
export function markPopupsSeen(userId: number, p: { keys?: unknown; all?: unknown }, now = nowIso()) {
  ensureSystemTables(db);
  let keys: string[] = Array.isArray(p.keys) ? p.keys.filter((k): k is string => typeof k === "string").slice(0, 500) : [];
  if (p.all === true) {
    const c = compute(userId, now);
    if (c) keys = [...keys, ...c.result.ledger.filter((e: LedgerEntry) => POPUP_KINDS.includes(e.kind)).map(e => e.key)];
  }
  markSeen(db, userId, keys, now);
  return { ok: true, marked: keys.length };
}

// ── Config ──────────────────────────────────────────────────────────────────

const MAX_PAUSE_DAYS = RULES.pause.maxDaysPerQuarter;
const { min: MIN_TARGET, max: MAX_TARGET } = RULES.weeklyTarget;

/**
 * PUT /api/system/config. Fields are optional; only the ones sent change.
 * - enabled, startDate (YYYY-MM-DD), tz (IANA name)
 * - dailyMap: { pushup?: id[] | null, ... } (null or [] clears a part's override), weightedVariant: id[]
 * - weeklyTarget: counted workouts a week, a whole number from 1 to 7
 * - addPause: { start, end } declared today; removePause: start of a pause that hasn't begun
 * The first call creates the config: tz defaults to UTC and startDate to today in that zone.
 */
export function updateConfig(userId: number, body: Record<string, unknown>, now = nowIso()) {
  ensureSystemTables(db);
  const prev = getConfig(db, userId);

  let tz = prev?.tz ?? "UTC";
  if (body.tz !== undefined) {
    if (typeof body.tz !== "string" || safeTz(body.tz) !== body.tz) throw bad("Unknown time zone");
    tz = body.tz;
  }
  const today = localDay(now, tz);
  const next: SystemConfig = {
    enabled: prev?.enabled ?? false,
    startDate: prev?.startDate ?? today,
    tz,
    pauses: [...(prev?.pauses ?? [])],
    dailyMap: { ...(prev?.dailyMap ?? {}) },
    weightedVariant: prev?.weightedVariant,
    weeklyTarget: prev?.weeklyTarget,
  };

  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") throw bad("enabled must be true or false");
    next.enabled = body.enabled;
  }
  if (body.startDate !== undefined) {
    if (!isDay(body.startDate)) throw bad("startDate must be a YYYY-MM-DD day");
    next.startDate = body.startDate;
  }
  if (body.weeklyTarget !== undefined) {
    const t = body.weeklyTarget;
    if (typeof t !== "number" || !Number.isInteger(t) || t < MIN_TARGET || t > MAX_TARGET) {
      throw bad(`weeklyTarget must be a whole number from ${MIN_TARGET} to ${MAX_TARGET}`);
    }
    next.weeklyTarget = t;
  }

  const known = new Set(loadSnapshot(db, userId).exercises.map(e => e.id));
  const checkIds = (v: unknown, what: string) => {
    if (!Array.isArray(v) || v.length > 50 || !v.every(n => Number.isInteger(n) && known.has(n as number))) throw bad(`${what}: unknown exercise`);
    return v as number[];
  };
  if (body.dailyMap !== undefined) {
    if (!body.dailyMap || typeof body.dailyMap !== "object") throw bad("dailyMap must be an object");
    const src = body.dailyMap as Record<string, unknown>;
    for (const k of Object.keys(src)) if (!DAILY_PARTS.includes(k as DailyPart)) throw bad(`Unknown daily part: ${k}`);
    for (const part of DAILY_PARTS) {
      if (!(part in src)) continue;
      const v = src[part];
      if (v == null || (Array.isArray(v) && v.length === 0)) delete next.dailyMap![part];
      else next.dailyMap![part] = checkIds(v, part);
    }
  }
  if (body.weightedVariant !== undefined) {
    next.weightedVariant = body.weightedVariant == null ? undefined : checkIds(body.weightedVariant, "weightedVariant");
    if (next.weightedVariant?.length === 0) next.weightedVariant = undefined;
  }

  if (body.addPause !== undefined) {
    const p = body.addPause as { start?: unknown; end?: unknown } | null;
    if (!p || !isDay(p.start) || !isDay(p.end)) throw bad("A pause needs start and end days");
    if (p.end < p.start) throw bad("A pause can't end before it starts");
    if (p.start < today) throw bad("Pauses are declared ahead of time: start today or later");
    if (addDays(p.start, MAX_PAUSE_DAYS - 1) < p.end) throw bad(`A pause is at most ${MAX_PAUSE_DAYS} days`);
    if (next.pauses!.some(q => q.start <= p.end! && p.start! <= q.end)) throw bad("That overlaps another pause");
    const pause: Pause = { start: p.start, end: p.end, declaredOn: today };
    next.pauses!.push(pause);
  }
  if (body.removePause !== undefined) {
    const i = next.pauses!.findIndex(q => q.start === body.removePause);
    if (i < 0) throw bad("No pause starts that day");
    if (next.pauses![i].start <= today) throw bad("A pause that has started can't be removed");
    next.pauses!.splice(i, 1);
  }

  // saveConfig keeps only well-formed overrides (cleanOverrides).
  saveConfig(db, userId, next, now);
  return systemView(userId, { now });
}

// ── Quick log ───────────────────────────────────────────────────────────────

function parseAmounts(body: Record<string, unknown>, fallback: Amounts): Amounts {
  const out = {} as Amounts;
  for (const p of DAILY_PARTS) {
    const v = body[p] === undefined ? fallback[p] : body[p];
    const max = p === "plank" ? MAX_PLANK_S : MAX_REPS;
    if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > max) throw bad(`${p}: a whole number from 0 to ${max}`);
    out[p] = v;
  }
  return out;
}

/**
 * SPEC §3 quick log: adds one done set per part (reps, or seconds for the plank) to today's
 * "Daily Quest" session, creating it as a finished session if there isn't one yet. Parts left out
 * of the body default to what's still needed today. Uses AstroFit's own session functions only.
 */
export function quickLogDaily(user: UserRow, body: Record<string, unknown>, now = nowIso()) {
  const c = compute(user.id, now);
  if (!c || !c.config.enabled) throw bad("The System is off");
  const amounts = parseAmounts(body, remaining(c.result));
  if (DAILY_PARTS.every(p => amounts[p] === 0)) throw bad("Nothing to log");

  const mapping = resolveDailyMapping(c.snapshot.exercises, c.config.dailyMap, RULES);
  const tz = safeTz(c.config.tz);
  const existing = [...c.snapshot.sessions].reverse()
    .find(s => s.name === DAILY_SESSION_NAME && localDay(s.startedAt, tz) === c.today);

  db.transaction(() => {
    const sid = existing?.id ?? createSession(user, { name: DAILY_SESSION_NAME, startedAt: now, endedAt: now });
    const blocks = getSession(user, sid).blocks;
    for (const part of DAILY_PARTS) {
      const n = amounts[part];
      if (!n) continue;
      const exerciseId = mapping[part][0];
      if (exerciseId == null) throw bad(`No exercise is mapped to ${part}`);
      const found = blocks.find(b => b.kind === "lift" && b.exercise.id === exerciseId);
      let setId: number;
      if (found) {
        setId = addSet(user.id, found.id);
      } else {
        // addLiftBlock seeds sets from last time; keep one and overwrite it below.
        const blockId = addLiftBlock(user, sid, exerciseId, { setsCount: 1 });
        const seeded = getSession(user, sid).blocks.find(b => b.id === blockId);
        const sets = seeded && seeded.kind === "lift" ? seeded.sets : [];
        if (!sets.length) setId = addSet(user.id, blockId);
        else {
          setId = sets[0].id;
          for (const s of sets.slice(1)) deleteSet(user.id, s.id);
        }
      }
      updateSet(user.id, setId, part === "plank"
        ? { kind: "normal", weightKg: null, reps: null, durationS: n, done: true }
        : { kind: "normal", weightKg: null, reps: n, durationS: null, done: true });
    }
  })();

  return { logged: amounts, ...systemView(user.id, { now }) };
}
