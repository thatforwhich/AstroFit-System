// M4: storage, cache, config, popups and quick log against a scratch SQLite file built with
// upstream's own migrations. Synthetic rows only; DATABASE_PATH points at a temp file.
import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs"); const os = require("os") as typeof import("os"); const path = require("path") as typeof import("path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "system-service-"));
  process.env.DATABASE_PATH = path.join(d, "astrofit.db");
  process.env.BACKUP_DIR = path.join(d, "backups");
  return d;
});

import { closeDb, db, nowIso, SCHEMA_VERSION } from "../../db";
import type { UserRow } from "../../api";
import { activeSession, createSession } from "../../repo/sessions";
import { backupConfig } from "../../backup";
import { makeBackup, restore } from "../../backupCore";
import { RULES_VERSION } from "../rules";
import { compute, markPopupsSeen, quickLogDaily, systemView, updateConfig, DAILY_SESSION_NAME } from "../service";
import { ensureSystemTables, getConfig, readCache, SCHEMA_SETTING, SYSTEM_SCHEMA_VERSION, writeCache } from "../store";
import { addDays, localDay } from "../../tz";

const user = () => db.prepare("SELECT * FROM users WHERE id = 1").get() as UserRow;
const today = () => localDay(nowIso(), "UTC");

function builtin(name: string) {
  return (db.prepare("SELECT id FROM exercises WHERE is_builtin = 1 AND name = ? AND equipment = 'bodyweight'").get(name) as { id: number }).id;
}

/** A finished session with done sets at `at`: [exercise name, reps or seconds][]. */
function logged(at: string, sets: [string, number][], name = "Synthetic") {
  const sid = Number(db.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (1, ?, ?, ?)").run(name, at, at).lastInsertRowid);
  for (const [ex, n] of sets) {
    const b = Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, 'lift', ?)").run(sid, builtin(ex)).lastInsertRowid);
    const timed = ex === "Plank";
    db.prepare("INSERT INTO sets (block_id, reps, duration_s, done, done_at) VALUES (?, ?, ?, 1, ?)").run(b, timed ? null : n, timed ? n : null, at);
  }
  return sid;
}
const E_DAILY: [string, number][] = [["Push Up", 20], ["Crunch", 20], ["Squat", 30], ["Plank", 60]];

function reset() {
  closeDb();
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  db.prepare("INSERT INTO users (id, username, password, is_admin) VALUES (1, 'alice', 'x', 1), (2, 'bob', 'x', 0)").run();
}

beforeEach(reset);
afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("store", () => {
  it("creates system_* tables idempotently, outside upstream's migrations, never xp_events", () => {
    ensureSystemTables(db);
    ensureSystemTables(db);
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(t => t.name);
    expect(tables).toEqual(expect.arrayContaining(["system_config", "system_cache", "system_seen"]));
    expect(tables).not.toContain("xp_events");
    expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(SCHEMA_SETTING)).toEqual({ value: String(SYSTEM_SCHEMA_VERSION) });
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
  });

  it("drops a user's System rows when the user is deleted", () => {
    updateConfig(1, { enabled: true });
    markPopupsSeen(1, { keys: ["level:2"] });
    db.prepare("DELETE FROM users WHERE id = 1").run();
    for (const t of ["system_config", "system_cache", "system_seen"]) {
      expect((db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n).toBe(0);
    }
  });
});

describe("config", () => {
  it("is unconfigured until first set, then defaults start date to today in the zone", () => {
    expect(systemView(1)).toEqual({ configured: false, rulesVersion: RULES_VERSION });
    const v = updateConfig(1, { enabled: true, tz: "Europe/Athens" });
    expect(v.configured && v.config).toMatchObject({ enabled: true, tz: "Europe/Athens", startDate: localDay(nowIso(), "Europe/Athens") });
    expect(systemView(2).configured).toBe(false);
  });

  it("rejects bad input", () => {
    expect(() => updateConfig(1, { tz: "Mars/Olympus" })).toThrow(/time zone/);
    expect(() => updateConfig(1, { startDate: "2026-02-30" })).toThrow(/startDate/);
    expect(() => updateConfig(1, { enabled: "yes" })).toThrow(/enabled/);
    expect(() => updateConfig(1, { dailyMap: { pushup: [999999] } })).toThrow(/unknown exercise/);
    expect(() => updateConfig(1, { dailyMap: { burpee: [1] } })).toThrow(/Unknown daily part/);
  });

  it("maps a daily part to another exercise and clears the override with null", () => {
    const diamond = Number(db.prepare("INSERT INTO exercises (name, equipment, created_by) VALUES ('Diamond Push Up', 'bodyweight', 1)").run().lastInsertRowid);
    let v = updateConfig(1, { enabled: true, dailyMap: { pushup: [diamond] } });
    expect(v.configured && v.mapping.pushup.map(m => m.id)).toEqual([diamond]);
    v = updateConfig(1, { dailyMap: { pushup: null } });
    expect(v.configured && v.mapping.pushup.map(m => m.id)).toEqual([builtin("Push Up")]);
  });

  it("declares pauses ahead of time, at most 14 days, and removes only ones not yet started", () => {
    const t = today();
    updateConfig(1, { enabled: true });
    expect(() => updateConfig(1, { addPause: { start: addDays(t, -1), end: t } })).toThrow(/ahead of time/);
    expect(() => updateConfig(1, { addPause: { start: addDays(t, 1), end: addDays(t, 15) } })).toThrow(/at most 14/);
    updateConfig(1, { addPause: { start: addDays(t, 1), end: addDays(t, 14) } });
    expect(() => updateConfig(1, { addPause: { start: addDays(t, 5), end: addDays(t, 6) } })).toThrow(/overlaps/);
    updateConfig(1, { addPause: { start: t, end: t } });
    expect(getConfig(db, 1)!.pauses).toEqual([
      { start: addDays(t, 1), end: addDays(t, 14), declaredOn: t },
      { start: t, end: t, declaredOn: t },
    ]);
    expect(() => updateConfig(1, { removePause: t })).toThrow(/has started/);
    updateConfig(1, { removePause: addDays(t, 1) });
    expect(getConfig(db, 1)!.pauses).toHaveLength(1);
    const v = systemView(1);
    expect(v.configured && v.paused).toBe(true);
  });
});

describe("recompute and cache (SPEC §10)", () => {
  it("reuses the cache until history, config or rules change", () => {
    updateConfig(1, { enabled: true }); // computes once for its response
    expect(compute(1)!.cached).toBe(true);

    // New set → recompute.
    const sid = logged(nowIso(), [["Push Up", 5]]);
    expect(compute(1)!.cached).toBe(false);
    expect(compute(1)!.cached).toBe(true);

    // Editing reps moves no max(done_at): still recomputes.
    db.prepare("UPDATE sets SET reps = 6 WHERE block_id IN (SELECT id FROM blocks WHERE session_id = ?)").run(sid);
    const c = compute(1)!;
    expect(c.cached).toBe(false);
    expect(c.result.today.totals.pushup).toBe(6);

    // Deleting a session → recompute.
    db.prepare("DELETE FROM sessions WHERE id = ?").run(sid);
    expect(compute(1)!.result.today.totals.pushup).toBe(0);

    // Config change → recompute.
    const before = readCache(db, 1)!.historyStamp;
    updateConfig(1, { tz: "America/New_York" });
    expect(readCache(db, 1)!.historyStamp).not.toBe(before);
    expect(compute(1)!.cached).toBe(true);

    // A cache from older rules → recompute.
    const cur = readCache(db, 1)!;
    writeCache(db, 1, cur.historyStamp, { ...cur.result, rulesVersion: RULES_VERSION - 1 }, nowIso());
    db.prepare("UPDATE system_cache SET rules_version = ?").run(RULES_VERSION - 1);
    expect(compute(1)!.cached).toBe(false);
  });

  it("recomputes when the day changes", () => {
    updateConfig(1, { enabled: true });
    const now = nowIso();
    compute(1, now);
    expect(compute(1, now)!.cached).toBe(true);
    expect(compute(1, new Date(Date.parse(now) + 86_400_000).toISOString())!.cached).toBe(false);
  });

  it("serves a ledger page newest first", () => {
    const t = today();
    updateConfig(1, { enabled: true, startDate: addDays(t, -3) });
    for (let i = 3; i >= 1; i--) logged(`${addDays(t, -i)}T12:00:00.000Z`, E_DAILY);
    const v = systemView(1);
    if (!v.configured) throw new Error();
    expect(v.ledger.entries[0].day >= v.ledger.entries[v.ledger.entries.length - 1].day).toBe(true);
    const p2 = systemView(1, { offset: 1 });
    expect(p2.configured && p2.ledger.entries[0]).toEqual(v.ledger.entries[1]);
  });
});

describe("popups (system_seen)", () => {
  it("shows unseen level-ups and penalties once", () => {
    const t = today();
    updateConfig(1, { enabled: true, startDate: addDays(t, -3) });
    logged(`${addDays(t, -3)}T12:00:00.000Z`, E_DAILY);
    logged(`${addDays(t, -2)}T12:00:00.000Z`, E_DAILY);
    // yesterday missed → penalty quest today
    let v = systemView(1);
    if (!v.configured) throw new Error();
    expect(v.popups.map(p => p.kind)).toEqual(["level_up", "daily_missed"]);
    expect(v.penalty?.status).toBe("open");

    markPopupsSeen(1, { keys: [v.popups[0].key] });
    v = systemView(1);
    expect(v.configured && v.popups.map(p => p.kind)).toEqual(["daily_missed"]);
    markPopupsSeen(1, { all: true });
    v = systemView(1);
    expect(v.configured && v.popups).toEqual([]);
  });
});

describe("quick log (SPEC §3)", () => {
  it("creates a finished Daily Quest session with what's left, clearing the daily", () => {
    updateConfig(1, { enabled: true });
    const r = quickLogDaily(user(), {});
    expect(r.logged).toEqual({ pushup: 20, situp: 20, squat: 30, plank: 60 });
    expect(r.configured && r.daily.status).toBe("cleared");
    expect(r.configured && r.state.totalXp).toBe(100);
    const sessions = db.prepare("SELECT name, ended_at FROM sessions WHERE user_id = 1").all() as { name: string; ended_at: string | null }[];
    expect(sessions).toHaveLength(1);
    expect(sessions[0].name).toBe(DAILY_SESSION_NAME);
    expect(sessions[0].ended_at).not.toBeNull();
    expect(activeSession(1)).toBeUndefined();
    expect(() => quickLogDaily(user(), {})).toThrow(/Nothing to log/);
  });

  it("extends today's Daily Quest session instead of making another, adding sets to its blocks", () => {
    updateConfig(1, { enabled: true });
    quickLogDaily(user(), { pushup: 10, situp: 0, squat: 0, plank: 0 });
    const r = quickLogDaily(user(), { situp: 0, squat: 0, plank: 0 });
    expect(r.logged.pushup).toBe(10);
    expect((db.prepare("SELECT COUNT(*) n FROM sessions").get() as { n: number }).n).toBe(1);
    const sets = db.prepare(`SELECT b.exercise_id, st.reps, st.done FROM sets st JOIN blocks b ON b.id = st.block_id`).all();
    expect(sets).toEqual([{ exercise_id: builtin("Push Up"), reps: 10, done: 1 }, { exercise_id: builtin("Push Up"), reps: 10, done: 1 }]);
    expect(r.configured && r.daily.totals.pushup).toBe(20);
  });

  it("works while another workout is in progress, and keeps only one seeded set per new block", () => {
    updateConfig(1, { enabled: true });
    // Last time had 3 push-up sets, so a new block would be seeded with 3.
    logged(`${addDays(today(), -5)}T12:00:00.000Z`, [["Push Up", 5], ["Push Up", 5], ["Push Up", 5]]);
    createSession(user(), { name: "Leg day" });
    quickLogDaily(user(), { pushup: 7, situp: 0, squat: 0, plank: 0 });
    const dq = db.prepare("SELECT id FROM sessions WHERE name = ?").get(DAILY_SESSION_NAME) as { id: number };
    const sets = db.prepare("SELECT st.reps FROM sets st JOIN blocks b ON b.id = st.block_id WHERE b.session_id = ?").all(dq.id);
    expect(sets).toEqual([{ reps: 7 }]);
    expect(activeSession(1)?.name).toBe("Leg day");
  });

  it("logs the penalty quest's larger targets when one is open", () => {
    const t = today();
    updateConfig(1, { enabled: true, startDate: addDays(t, -1) });
    const r = quickLogDaily(user(), {});
    expect(r.logged).toEqual({ pushup: 30, situp: 30, squat: 45, plank: 90 });
    expect(r.configured && r.penalty?.status).toBe("cleared");
  });

  it("refuses when off, and validates amounts", () => {
    expect(() => quickLogDaily(user(), {})).toThrow(/off/);
    updateConfig(1, { enabled: false });
    expect(() => quickLogDaily(user(), {})).toThrow(/off/);
    updateConfig(1, { enabled: true });
    expect(() => quickLogDaily(user(), { pushup: -1 })).toThrow(/pushup/);
    expect(() => quickLogDaily(user(), { plank: 1.5 })).toThrow(/plank/);
    expect(() => quickLogDaily(user(), { squat: 100000 })).toThrow(/squat/);
  });
});

describe("backup and restore with System tables (M4 schema change)", () => {
  it("round-trips System data, and an older backup without it still restores", async () => {
    // A backup taken before the System existed.
    const old = await makeBackup(backupConfig, "manual");
    updateConfig(1, { enabled: true });
    quickLogDaily(user(), {});
    markPopupsSeen(1, { keys: ["x"] });
    const withSystem = await makeBackup(backupConfig, "manual");
    const backups = path.join(dir, "backups");

    // Restore the old one: upstream's validator accepts it, and the System tables come back on use.
    await restore(backupConfig, path.join(backups, old.name));
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'system_config'").get()).toBeUndefined();
    expect(systemView(1).configured).toBe(false);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'system_config'").get()).toBeDefined();

    // Restore the newer one: config, seen and the quick-logged session are all back.
    await restore(backupConfig, path.join(backups, withSystem.name));
    const v = systemView(1);
    expect(v.configured && v.state.totalXp).toBe(100);
    expect(db.prepare("SELECT event_key FROM system_seen").all()).toEqual([{ event_key: "x" }]);
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
  });
});

void os;
