// The System's own storage: `system_*` tables in AstroFit's database, created idempotently on
// first use. Deliberately NOT in upstream's MIGRATIONS (which would collide with upstream's future
// migrations and make backups unreadable to upstream builds). Never create a table named
// `xp_events`: upstream treats a DB containing it as v1 and converts it on boot. See SPEC.md §15.
//
// Every function takes the database as a parameter, so nothing opens the DB on import and tests
// can use an in-memory database.

import type Database from "better-sqlite3";
import { BODYWEIGHT, DAILY_PARTS, WEEKLY_TARGET, type DailyPart } from "./rules";
import type { BodyweightTarget } from "./bodyweight";
import { isCheckinKind, type ConfirmedCheckin } from "./checkins";
import type { DailyMapping, EngineResult, Pause, SystemConfig } from "./engine";
import type { LoadoutSet } from "./loadouts";

/** Bump when the shape of the `system_*` tables changes, and add a step to `STEPS`. */
export const SYSTEM_SCHEMA_VERSION = 3;
export const SCHEMA_SETTING = "system_schema_version";

const STEPS: string[] = [
  // 1: config, cache, seen messages
  `CREATE TABLE IF NOT EXISTS system_config (
     user_id    INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     enabled    INTEGER NOT NULL DEFAULT 0,
     start_date TEXT NOT NULL,
     tz         TEXT NOT NULL DEFAULT 'UTC',
     pauses     TEXT NOT NULL DEFAULT '[]',
     overrides  TEXT NOT NULL DEFAULT '{}',
     updated_at TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS system_cache (
     user_id       INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     rules_version INTEGER NOT NULL,
     history_stamp TEXT NOT NULL,
     state         TEXT NOT NULL,
     ledger        TEXT NOT NULL,
     computed_at   TEXT NOT NULL
   );
   CREATE TABLE IF NOT EXISTS system_seen (
     user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     event_key TEXT NOT NULL,
     seen_at   TEXT NOT NULL,
     PRIMARY KEY (user_id, event_key)
   );`,
  // 2 (R5): a loadout's own numbers, one row per set of a routine block. The block belongs to the
  // user's routine, so deleting the block, its routine or the user removes them.
  `CREATE TABLE IF NOT EXISTS system_loadout_sets (
     routine_block_id INTEGER NOT NULL REFERENCES routine_blocks(id) ON DELETE CASCADE,
     position         INTEGER NOT NULL,
     kind             TEXT    NOT NULL DEFAULT 'normal' CHECK (kind IN ('normal','warmup','drop','failure')),
     weight_kg        REAL,
     reps             INTEGER,
     PRIMARY KEY (routine_block_id, position)
   );`,
  // 3 (R8, SPEC §10a): confirmed check-ins, at most one a local day.
  `CREATE TABLE IF NOT EXISTS system_checkins (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     day     TEXT    NOT NULL,
     kind    TEXT    NOT NULL CHECK (kind IN ('rest','eat','stretch')),
     at      TEXT    NOT NULL,
     PRIMARY KEY (user_id, day)
   );`,
];

function currentVersion(database: Database.Database): number {
  const r = database.prepare("SELECT value FROM settings WHERE key = ?").get(SCHEMA_SETTING) as { value: string } | undefined;
  return r ? Number(r.value) || 0 : 0;
}

/**
 * Creates or upgrades the System tables. Cheap and safe to call on every request: it only writes
 * when the stored version is behind. Called per request rather than once per process because a
 * backup restore swaps the database file underneath the process.
 */
export function ensureSystemTables(database: Database.Database) {
  const v = currentVersion(database);
  if (v >= SYSTEM_SCHEMA_VERSION) return;
  database.transaction(() => {
    for (let i = v; i < STEPS.length; i++) database.exec(STEPS[i]);
    database.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(SCHEMA_SETTING, String(SYSTEM_SCHEMA_VERSION));
  })();
}

// ── Config ──────────────────────────────────────────────────────────────────

/** Per-user overrides stored as JSON in `system_config.overrides`. */
export type SystemOverrides = {
  dailyMap?: Partial<DailyMapping>;
  weightedVariant?: number[];
  /** SPEC §5: counted workouts a week. Absent means the default. */
  weeklyTarget?: number;
  /** SPEC §11: goal weight and weekly rate (kg), and the local day they were set. Absent: no target. */
  bodyweightTarget?: BodyweightTarget;
};

export type StoredConfig = SystemConfig & { updatedAt: string };

type ConfigRow = { enabled: number; start_date: string; tz: string; pauses: string; overrides: string; updated_at: string };

function parseJson<T>(s: string, fallback: T): T {
  try { return JSON.parse(s) as T; } catch { return fallback; }
}

/** A stored bodyweight target, if it is well formed and inside the accepted bounds; null otherwise. */
export function cleanBodyweightTarget(v: unknown): BodyweightTarget | null {
  if (!v || typeof v !== "object") return null;
  const { goalKg, ratePerWeek, setOn } = v as Record<string, unknown>;
  const { goalKg: g, ratePerWeek: r } = BODYWEIGHT;
  if (typeof goalKg !== "number" || !Number.isFinite(goalKg) || goalKg < g.min || goalKg > g.max) return null;
  if (typeof ratePerWeek !== "number" || !Number.isFinite(ratePerWeek) || Math.abs(ratePerWeek) < r.min || Math.abs(ratePerWeek) > r.max) return null;
  if (typeof setOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(setOn)) return null;
  return { goalKg, ratePerWeek, setOn };
}

/** Keeps only well-formed parts of a stored override, so a bad row can't break the engine. */
export function cleanOverrides(o: unknown): SystemOverrides {
  const out: SystemOverrides = {};
  if (!o || typeof o !== "object") return out;
  const src = o as Record<string, unknown>;
  const ids = (v: unknown) => Array.isArray(v) ? [...new Set(v.map(Number).filter(n => Number.isInteger(n) && n > 0))] : null;
  if (src.dailyMap && typeof src.dailyMap === "object") {
    const map: Partial<DailyMapping> = {};
    for (const part of DAILY_PARTS) {
      const list = ids((src.dailyMap as Record<DailyPart, unknown>)[part]);
      if (list && list.length) map[part] = list;
    }
    if (Object.keys(map).length) out.dailyMap = map;
  }
  const wv = ids(src.weightedVariant);
  if (wv && wv.length) out.weightedVariant = wv;
  const t = src.weeklyTarget;
  if (typeof t === "number" && Number.isInteger(t) && t >= WEEKLY_TARGET.min && t <= WEEKLY_TARGET.max) out.weeklyTarget = t;
  const bt = cleanBodyweightTarget(src.bodyweightTarget);
  if (bt) out.bodyweightTarget = bt;
  return out;
}

export function getConfig(database: Database.Database, userId: number): StoredConfig | null {
  const r = database.prepare("SELECT enabled, start_date, tz, pauses, overrides, updated_at FROM system_config WHERE user_id = ?")
    .get(userId) as ConfigRow | undefined;
  if (!r) return null;
  const overrides = cleanOverrides(parseJson(r.overrides, {}));
  const pauses = parseJson<Pause[]>(r.pauses, []);
  return {
    enabled: r.enabled === 1,
    startDate: r.start_date,
    tz: r.tz,
    pauses: Array.isArray(pauses) ? pauses : [],
    ...overrides,
    updatedAt: r.updated_at,
  };
}

export function saveConfig(database: Database.Database, userId: number, c: SystemConfig, now: string) {
  const overrides = cleanOverrides({
    dailyMap: c.dailyMap, weightedVariant: c.weightedVariant, weeklyTarget: c.weeklyTarget, bodyweightTarget: c.bodyweightTarget,
  });
  database.prepare(`INSERT INTO system_config (user_id, enabled, start_date, tz, pauses, overrides, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, start_date = excluded.start_date, tz = excluded.tz,
      pauses = excluded.pauses, overrides = excluded.overrides, updated_at = excluded.updated_at`)
    .run(userId, c.enabled ? 1 : 0, c.startDate, c.tz, JSON.stringify(c.pauses ?? []), JSON.stringify(overrides), now);
}

// ── Check-ins (R8, SPEC §10a) ───────────────────────────────────────────────

/** The user's confirmed check-ins, oldest first. */
export function readCheckins(database: Database.Database, userId: number): ConfirmedCheckin[] {
  return (database.prepare("SELECT day, kind, at FROM system_checkins WHERE user_id = ? ORDER BY day").all(userId) as ConfirmedCheckin[])
    .filter(c => isCheckinKind(c.kind));
}

/** Records a confirmed check-in. False when that day already has one. */
export function addCheckin(database: Database.Database, userId: number, c: ConfirmedCheckin): boolean {
  return database.prepare("INSERT OR IGNORE INTO system_checkins (user_id, day, kind, at) VALUES (?, ?, ?, ?)")
    .run(userId, c.day, c.kind, c.at).changes === 1;
}

// ── Cache ───────────────────────────────────────────────────────────────────

export type CachedResult = { rulesVersion: number; historyStamp: string; result: EngineResult; computedAt: string };

export function readCache(database: Database.Database, userId: number): CachedResult | null {
  const r = database.prepare("SELECT rules_version, history_stamp, state, ledger, computed_at FROM system_cache WHERE user_id = ?")
    .get(userId) as { rules_version: number; history_stamp: string; state: string; ledger: string; computed_at: string } | undefined;
  if (!r) return null;
  const state = parseJson<Omit<EngineResult, "ledger"> | null>(r.state, null);
  const ledger = parseJson<EngineResult["ledger"] | null>(r.ledger, null);
  if (!state || !Array.isArray(ledger)) return null;
  return { rulesVersion: r.rules_version, historyStamp: r.history_stamp, result: { ...state, ledger }, computedAt: r.computed_at };
}

export function writeCache(database: Database.Database, userId: number, historyStamp: string, result: EngineResult, now: string) {
  const { ledger, ...state } = result;
  database.prepare(`INSERT INTO system_cache (user_id, rules_version, history_stamp, state, ledger, computed_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET rules_version = excluded.rules_version, history_stamp = excluded.history_stamp,
      state = excluded.state, ledger = excluded.ledger, computed_at = excluded.computed_at`)
    .run(userId, result.rulesVersion, historyStamp, JSON.stringify(state), JSON.stringify(ledger), now);
}

// ── Seen messages ───────────────────────────────────────────────────────────

export function seenKeys(database: Database.Database, userId: number): Set<string> {
  return new Set((database.prepare("SELECT event_key FROM system_seen WHERE user_id = ?").all(userId) as { event_key: string }[])
    .map(r => r.event_key));
}

export function markSeen(database: Database.Database, userId: number, keys: string[], now: string) {
  const ins = database.prepare("INSERT OR IGNORE INTO system_seen (user_id, event_key, seen_at) VALUES (?, ?, ?)");
  database.transaction(() => { for (const k of keys) ins.run(userId, String(k).slice(0, 200), now); })();
}

// ── Loadout numbers (R5) ────────────────────────────────────────────────────
// Rows are keyed by routine block, so these helpers don't check who owns a block: callers pass
// blocks they already read through a user-scoped query (lib/repo/routines.ts, startFromRoutine).
// They make sure the table exists, because they run on upstream's request paths.

/** A loadout's own numbers by routine block id (SPEC §14). Blocks without numbers are left out. */
export function readLoadoutSets(database: Database.Database, blockIds: readonly number[]): Map<number, LoadoutSet[]> {
  const out = new Map<number, LoadoutSet[]>();
  if (!blockIds.length) return out;
  ensureSystemTables(database);
  const rows = database.prepare(
    `SELECT routine_block_id, kind, weight_kg, reps FROM system_loadout_sets
     WHERE routine_block_id IN (SELECT value FROM json_each(?)) ORDER BY routine_block_id, position`,
  ).all(JSON.stringify(blockIds)) as { routine_block_id: number; kind: LoadoutSet["kind"]; weight_kg: number | null; reps: number | null }[];
  for (const r of rows) {
    const list = out.get(r.routine_block_id) ?? [];
    list.push({ kind: r.kind, weightKg: r.weight_kg, reps: r.reps });
    out.set(r.routine_block_id, list);
  }
  return out;
}

/** Replaces one routine block's numbers; an empty list removes them. Callers check the list (`cleanLoadoutSets`). */
export function writeLoadoutSets(database: Database.Database, blockId: number, sets: readonly LoadoutSet[]) {
  ensureSystemTables(database);
  const ins = database.prepare("INSERT INTO system_loadout_sets (routine_block_id, position, kind, weight_kg, reps) VALUES (?, ?, ?, ?, ?)");
  database.transaction(() => {
    database.prepare("DELETE FROM system_loadout_sets WHERE routine_block_id = ?").run(blockId);
    sets.forEach((s, i) => ins.run(blockId, i, s.kind, s.weightKg, s.reps));
  })();
}
