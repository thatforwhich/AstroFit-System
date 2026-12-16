// M4: storage, cache, config, popups and quick log against a scratch SQLite file built with
// upstream's own migrations. Synthetic rows only; DATABASE_PATH points at a temp file.
// R2: the weekly target in config, today's workout and the weekly shortfall in the view.
// R4: the live view of a workout in progress and its finish tally.
// R6: the bodyweight target in config, and the Progress screen's chart and history.
// R8: confirmed check-ins in system_checkins, and confirming today's.
import { createHash } from "crypto";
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
import { HttpError, type UserRow } from "../../api";
import { activeSession, createSession, finishSession } from "../../repo/sessions";
import { backupConfig } from "../../backup";
import { makeBackup, restore } from "../../backupCore";
import type { LedgerEntry } from "../engine";
import { RULES, RULES_VERSION } from "../rules";
import { compute, confirmCheckin, historyStamp, markPopupsSeen, OUTPUT_VERSION, POPUP_KINDS, popupsView, progressView, quickLogDaily, sessionView, systemView, updateConfig, DAILY_SESSION_NAME } from "../service";
import { scrollsFor } from "../scrolls";
import { cleanOverrides, ensureSystemTables, getConfig, readCache, saveConfig, SCHEMA_SETTING, SYSTEM_SCHEMA_VERSION, writeCache } from "../store";
import { addDays, localDay } from "../../tz";

const user = () => db.prepare("SELECT * FROM users WHERE id = 1").get() as UserRow;
const today = () => localDay(nowIso(), "UTC");

function builtin(name: string, equipment = "bodyweight") {
  return (db.prepare("SELECT id FROM exercises WHERE is_builtin = 1 AND name = ? AND equipment = ?").get(name, equipment) as { id: number }).id;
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

/** A finished session of `n` barbell bench sets at 60 kg × 8 at `at`. Four make a counted workout (SPEC §4). */
function benched(at: string, n = 4) {
  const sid = Number(db.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (1, 'Bench', ?, ?)").run(at, at).lastInsertRowid);
  const b = Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, 'lift', ?)").run(sid, builtin("Bench Press", "barbell")).lastInsertRowid);
  for (let i = 0; i < n; i++) db.prepare("INSERT INTO sets (block_id, position, weight_kg, reps, done, done_at) VALUES (?, ?, 60, 8, 1, ?)").run(b, i, at);
  return sid;
}

/** The HTTP status an API call fails with (200 if it doesn't). */
function statusOf(fn: () => unknown) {
  try { fn(); } catch (e) { return e instanceof HttpError ? e.status : 500; }
  return 200;
}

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
    expect(tables).toEqual(expect.arrayContaining(["system_config", "system_cache", "system_seen", "system_loadout_sets", "system_checkins"]));
    expect(tables).not.toContain("xp_events");
    expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(SCHEMA_SETTING)).toEqual({ value: String(SYSTEM_SCHEMA_VERSION) });
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
  });

  it("drops a user's System rows when the user is deleted", () => {
    updateConfig(1, { enabled: true });
    markPopupsSeen(1, { keys: ["level:2"] });
    db.prepare("INSERT INTO system_checkins (user_id, day, kind, at) VALUES (1, '2026-12-01', 'rest', '2026-12-01T09:00:00Z')").run();
    db.prepare("DELETE FROM users WHERE id = 1").run();
    for (const t of ["system_config", "system_cache", "system_seen", "system_checkins"]) {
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

describe("recompute and cache (SPEC §15)", () => {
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

  it("recomputes a cache written before OUTPUT_VERSION (R3 renamed ranks in the ledger), keeping RULES_VERSION", () => {
    updateConfig(1, { enabled: true });
    const c = compute(1)!;
    expect(OUTPUT_VERSION).toBeGreaterThanOrEqual(1);
    expect(RULES_VERSION).toBeGreaterThanOrEqual(5);
    // The stamp as it was before R3: no output version in it.
    const before = createHash("sha1").update(JSON.stringify(c.snapshot)).update(JSON.stringify({ ...c.config, updatedAt: undefined })).update(`|${c.today}`).digest("hex");
    expect(historyStamp(c.snapshot, c.config, c.today)).not.toBe(before);
    writeCache(db, 1, before, c.result, nowIso());
    expect(compute(1)!.cached).toBe(false);
    expect(compute(1)!.cached).toBe(true);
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

describe("weekly target (SPEC §5)", () => {
  it("defaults to 4 and round-trips through the overrides JSON", () => {
    let v = updateConfig(1, { enabled: true });
    expect(v.configured && [v.config.weeklyTarget, v.weeklyTarget]).toEqual([4, 4]);
    expect(getConfig(db, 1)!.weeklyTarget).toBeUndefined();

    v = updateConfig(1, { weeklyTarget: 3 });
    expect(v.configured && [v.config.weeklyTarget, v.weeklyTarget, v.week?.target]).toEqual([3, 3, 3]);
    expect(getConfig(db, 1)!.weeklyTarget).toBe(3);
    // Stored with the other overrides: no column of its own.
    const row = db.prepare("SELECT overrides FROM system_config WHERE user_id = 1").get() as { overrides: string };
    expect(JSON.parse(row.overrides)).toEqual({ weeklyTarget: 3 });

    // Leaving it out keeps it, next to other overrides.
    const pushup = builtin("Push Up");
    v = updateConfig(1, { tz: "Europe/Athens", dailyMap: { pushup: [pushup] } });
    expect(v.configured && v.config.weeklyTarget).toBe(3);
    expect(getConfig(db, 1)).toMatchObject({ tz: "Europe/Athens", weeklyTarget: 3, dailyMap: { pushup: [pushup] } });
    updateConfig(1, { weeklyTarget: 1 });
    updateConfig(1, { weeklyTarget: 7 });
    expect(getConfig(db, 1)!.weeklyTarget).toBe(7);
  });

  it("rejects anything but a whole number from 1 to 7 with a 400, and saves nothing", () => {
    updateConfig(1, { enabled: true, weeklyTarget: 5 });
    for (const t of [0, 8, 2.5, "4", null, -1, true, [4]]) {
      expect(statusOf(() => updateConfig(1, { weeklyTarget: t, tz: "Europe/Athens" })), JSON.stringify(t)).toBe(400);
    }
    expect(() => updateConfig(1, { weeklyTarget: 8 })).toThrow(/weeklyTarget/);
    expect(getConfig(db, 1)).toMatchObject({ weeklyTarget: 5, tz: "UTC" });
  });

  it("ignores a bad stored value and uses the default", () => {
    updateConfig(1, { enabled: true, weeklyTarget: 2 });
    for (const raw of ['{"weeklyTarget":9}', '{"weeklyTarget":2.5}', '{"weeklyTarget":"3"}', '{"weeklyTarget":0}', "not json"]) {
      db.prepare("UPDATE system_config SET overrides = ? WHERE user_id = 1").run(raw);
      expect(getConfig(db, 1)!.weeklyTarget).toBeUndefined();
      const v = systemView(1);
      expect(v.configured && [v.config.weeklyTarget, v.weeklyTarget]).toEqual([4, 4]);
    }
    expect(cleanOverrides({ weeklyTarget: 6, other: 1 })).toEqual({ weeklyTarget: 6 });
  });

  it("recomputes when only the target changes", () => {
    const now = "2026-12-16T18:00:00Z"; // a Wednesday
    updateConfig(1, { enabled: true, startDate: "2026-12-14" }, now);
    benched("2026-12-14T10:00:00Z");
    benched("2026-12-16T10:00:00Z");
    let c = compute(1, now)!;
    expect(compute(1, now)!.cached).toBe(true);
    const attendance = (x: typeof c) => x.result.week!.quests.find(q => q.quest === "attendance")!.clearedOn;
    expect(attendance(c)).toBeNull(); // 2 of 4
    expect(c.result.workout!.momentum).toBe(1.0625); // 1 workout in the last 14 days; full momentum takes 8

    // The cache key hashes the config, so a new target alone forces a recompute.
    saveConfig(db, 1, { ...getConfig(db, 1)!, weeklyTarget: 2 }, now);
    c = compute(1, now)!;
    expect(c.cached).toBe(false);
    expect(c.result.weeklyTarget).toBe(2);
    expect(attendance(c)).toBe("2026-12-16");
    expect(c.result.workout!.momentum).toBe(1.125); // full momentum now takes 4

    // Through the API the response already carries the new target, and the cache holds it.
    const before = readCache(db, 1)!.historyStamp;
    const v = updateConfig(1, { weeklyTarget: 3 }, now);
    expect(v.configured && v.weeklyTarget).toBe(3);
    expect(readCache(db, 1)!.historyStamp).not.toBe(before);
    expect(compute(1, now)!).toMatchObject({ cached: true, result: { weeklyTarget: 3 } });
  });
});

describe("workout and week in the view (SPEC §4, §5)", () => {
  it("shows today's workout, its momentum and XP, and the week's workouts against the target", () => {
    const now = "2026-12-16T18:00:00Z"; // a Wednesday
    updateConfig(1, { enabled: true, startDate: "2026-12-01", weeklyTarget: 2 }, now);
    for (const d of ["2026-12-09", "2026-12-14", "2026-12-16"]) benched(`${d}T10:00:00Z`);
    const v = systemView(1, { now });
    if (!v.configured) throw new Error();
    expect(v).not.toHaveProperty("plan");
    expect(v).not.toHaveProperty("makeUp");
    expect(v.weeklyTarget).toBe(2);
    // Two counted workouts in the 14 days before today, against a target of 2: 1 + 0.5 × 2/4.
    expect(v.workout).toMatchObject({ day: "2026-12-16", loadedSets: 4, minLoadedSets: 4, counts: true, recentWorkouts: 2, momentum: 1.25 });
    const todays = compute(1, now)!.result.ledger.filter(e => e.key.startsWith("workout:2026-12-16"));
    expect(todays.map(e => e.kind)).toEqual(expect.arrayContaining(["workout_show_up", "workout_effort"]));
    expect(v.workout!.xp).toBe(todays.reduce((n, e) => n + e.xp, 0));
    expect(v.workout!.xp).toBeGreaterThan(0);
    expect(v.week).toMatchObject({ week: "2026-12-14", workouts: 2, target: 2, shortfallExempt: false });
    expect(v.week!.quests.find(q => q.quest === "attendance")!.clearedOn).toBe("2026-12-16");
  });

  it("has no workout or week before the start date, and no shortfall in the start week", () => {
    updateConfig(1, { enabled: true, startDate: "2026-12-20" }, "2026-12-16T18:00:00Z");
    const before = systemView(1, { now: "2026-12-16T18:00:00Z" });
    expect(before.configured && [before.workout, before.week]).toEqual([null, null]);
    const first = systemView(1, { now: "2026-12-20T18:00:00Z" }); // Sunday of the start week
    expect(first.configured && first.week).toMatchObject({ week: "2026-12-14", workouts: 0, shortfallExempt: true });
    expect(first.configured && first.workout).toMatchObject({ loadedSets: 0, counts: false, momentum: 1, recentWorkouts: 0, xp: 0 });
  });
});

describe("Home and Quests data (R3)", () => {
  it("serves the bodyweight card: the latest weigh-in and the 7-day average in kg, in the System's zone", () => {
    const now = "2026-12-16T23:30:00Z"; // already Thursday Dec 17 in Athens
    updateConfig(1, { enabled: true, tz: "Europe/Athens", startDate: "2026-12-01" }, now);
    let v = systemView(1, { now });
    expect(v.configured && v.bodyweight).toEqual({ latest: null, avg7: null, count7: 0, target: null, laneStatus: null, pace: null });
    const weigh = (date: string, kg: number | null) =>
      db.prepare("INSERT INTO body_entries (user_id, date, weight_kg, measurements) VALUES (1, ?, ?, '{}')").run(date, kg);
    weigh("2026-12-09", 78.0); // outside the 7 days ending Dec 17
    weigh("2026-12-11", 77.9);
    weigh("2026-12-14", 78.2);
    weigh("2026-12-15", null); // a measurement-only entry: no weight
    weigh("2026-12-16", 78.4);
    weigh("2026-12-17", 78.6);
    db.prepare("INSERT INTO body_entries (user_id, date, weight_kg, measurements) VALUES (2, '2026-12-17', 99, '{}')").run(); // another user's
    v = systemView(1, { now });
    if (!v.configured) throw new Error();
    expect(v.bodyweight.latest).toEqual({ date: "2026-12-17", weightKg: 78.6 });
    expect(v.bodyweight.count7).toBe(4);
    expect(v.bodyweight.avg7).toBeCloseTo((77.9 + 78.2 + 78.4 + 78.6) / 4, 10);
  });

  it("counts this week's cleared dailies and weigh-in days for the weekly quests", () => {
    const now = "2026-12-17T18:00:00Z"; // Thursday
    updateConfig(1, { enabled: true, startDate: "2026-12-14" }, now);
    for (const d of ["2026-12-14", "2026-12-15", "2026-12-17"]) logged(`${d}T08:00:00.000Z`, E_DAILY);
    for (const d of ["2026-12-14", "2026-12-16"]) db.prepare("INSERT INTO body_entries (user_id, date, weight_kg, measurements) VALUES (1, ?, 80, '{}')").run(d);
    const v = systemView(1, { now });
    expect(v.configured && v.week).toMatchObject({ week: "2026-12-14", dailies: 3, weighIns: 2 });
  });

  it("every kind that pops up has a scroll of its own (lib/system/scrolls.ts)", () => {
    const ctx = { today: "2026-12-15", level: 5, xpToNext: 100 };
    for (const kind of POPUP_KINDS) {
      const [s] = scrollsFor([{ key: kind, day: "2026-12-14", kind, xp: 0, reason: "", level: 5, rank: "D" }], ctx);
      expect(s.headline, kind).not.toBe("Notice");
    }
  });
});

describe("weekly shortfall popup (SPEC §6.2)", () => {
  it("pops up once after a short week", () => {
    // Start Tuesday Dec 1 (that week is exempt). Dailies every day, so there is XP to lose and no
    // penalty quests; one workout in the week of Dec 7 against a target of 2.
    const now = "2026-12-14T09:00:00Z"; // Monday
    updateConfig(1, { enabled: true, startDate: "2026-12-01", weeklyTarget: 2 }, now);
    for (let d = "2026-12-01"; d <= "2026-12-13"; d = addDays(d, 1)) logged(`${d}T08:00:00.000Z`, E_DAILY);
    benched("2026-12-08T10:00:00Z");

    const short = (popups: LedgerEntry[]) => popups.filter(p => p.kind === "week_short");
    let v = systemView(1, { now });
    if (!v.configured) throw new Error();
    expect(short(v.popups)).toEqual([expect.objectContaining({ key: "week_short:2026-12-07", day: "2026-12-13", kind: "week_short" })]);
    // One short: the full penalty, or less if the XP floor holds (SPEC §6.3).
    expect(short(v.popups)[0].xp).toBeLessThan(0);
    expect(short(v.popups)[0].xp).toBeGreaterThanOrEqual(RULES.penalty.weekShortXp);
    expect(short(popupsView(1, now).popups)).toHaveLength(1);

    markPopupsSeen(1, { keys: ["week_short:2026-12-07"] }, now);
    v = systemView(1, { now });
    expect(v.configured && short(v.popups)).toEqual([]);
    expect(short(popupsView(1, now).popups)).toEqual([]);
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

  it("the app-wide popups come with what their scrolls say: today, the level and XP to the next (R3)", () => {
    const t = today();
    updateConfig(1, { enabled: true, startDate: addDays(t, -2) });
    logged(`${addDays(t, -2)}T12:00:00.000Z`, E_DAILY);
    logged(`${addDays(t, -1)}T12:00:00.000Z`, E_DAILY); // 200 XP: level 2
    const p = popupsView(1);
    const v = systemView(1);
    if (!v.configured) throw new Error();
    expect(p.popups.map(e => e.kind)).toEqual(["level_up"]);
    expect(p.context).toEqual({ today: v.today, level: v.state.level, xpToNext: v.state.xpToNext });
    updateConfig(1, { enabled: false });
    expect(popupsView(1)).toEqual({ popups: [], unseenCount: 0, context: null });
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

describe("live view and finish tally (R4)", () => {
  it("projects a live workout, then tallies the same XP once it is finished", () => {
    const now = nowIso();
    updateConfig(1, { enabled: true, startDate: addDays(today(), -20) }, now);
    benched(`${addDays(today(), -3)}T10:00:00Z`);
    const sid = createSession(user(), { name: "Live", startedAt: now });
    const b = Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, 'lift', ?)").run(sid, builtin("Bench Press", "barbell")).lastInsertRowid);
    const ids = [0, 1, 2, 3, 4].map(i => Number(db.prepare("INSERT INTO sets (block_id, position, weight_kg, reps, done, done_at) VALUES (?, ?, 60, 8, ?, ?)")
      .run(b, i, i < 4 ? 1 : 0, i < 4 ? now : null).lastInsertRowid));

    const live = sessionView(1, sid, now);
    if (!live.configured) throw new Error("not configured");
    expect(live).toMatchObject({ finished: false, blocked: null, counts: true, loadedSets: 4 });
    expect(Object.keys(live.setXp).map(Number)).toEqual(ids.slice(0, 4)); // the unticked set has none
    expect(live.total).toBeGreaterThan(0);
    // The live session isn't finished, so the cached result doesn't hold its XP yet.
    expect(compute(1, now)!.result.state.totalXp).toBe(live.before.totalXp);

    finishSession(user(), sid);
    const tally = sessionView(1, sid, now);
    if (!tally.configured) throw new Error("not configured");
    expect(tally.finished).toBe(true);
    expect(tally.total).toBe(live.total);
    expect(tally.quests).toEqual(live.quests);
    expect(tally.setXp).toEqual(live.setXp);
    expect(compute(1, now)!.result.state.totalXp).toBe(live.after.totalXp);
  });

  it("is unconfigured without a System, and 404 for another user's workout or a missing one", () => {
    const sid = createSession(user(), { name: "Live" });
    expect(sessionView(1, sid)).toEqual({ configured: false });
    updateConfig(2, { enabled: true }, nowIso());
    expect(statusOf(() => sessionView(2, sid))).toBe(404);
    updateConfig(1, { enabled: true }, nowIso());
    expect(statusOf(() => sessionView(1, sid))).toBe(200);
    expect(statusOf(() => sessionView(1, 999_999))).toBe(404);
  });
});

describe("bodyweight target and Progress (R6, SPEC §11, §14)", () => {
  const weigh = (date: string, kg: number | null, userId = 1) =>
    db.prepare("INSERT INTO body_entries (user_id, date, weight_kg, measurements) VALUES (?, ?, ?, '{}')").run(userId, date, kg);
  const target = () => getConfig(db, 1)?.bodyweightTarget;

  it("stores the target in the overrides, its lane starting today in the System's zone", () => {
    const now = "2026-12-16T23:30:00Z"; // already Thursday Dec 17 in Athens
    updateConfig(1, { enabled: true, tz: "Europe/Athens", startDate: "2026-12-01" }, now);
    weigh("2026-12-14", 78.0);
    weigh("2026-12-16", 78.4);
    const v = updateConfig(1, { bodyweightTarget: { goalKg: 80, ratePerWeek: 0.25 } }, now);
    if (!v.configured) throw new Error();
    expect(v.config.bodyweightTarget).toEqual({ goalKg: 80, ratePerWeek: 0.25, setOn: "2026-12-17" });
    const raw = db.prepare("SELECT overrides FROM system_config WHERE user_id = 1").get() as { overrides: string };
    expect(JSON.parse(raw.overrides).bodyweightTarget).toEqual({ goalKg: 80, ratePerWeek: 0.25, setOn: "2026-12-17" });
    // Home's card: the lane starts at today's 7-day average, 78.2; two weigh-ins are too few for a pace.
    expect(v.bodyweight).toMatchObject({ target: { goalKg: 80 }, laneStatus: "in", pace: { kind: "unknown" } });
  });

  it("keeps the lane's day for the same numbers, restarts it for new ones, and clears with null", () => {
    updateConfig(1, { enabled: true }, "2026-12-01T10:00:00Z");
    weigh("2026-11-30", 78);
    updateConfig(1, { bodyweightTarget: { goalKg: 80, ratePerWeek: 0.25 } }, "2026-12-01T10:00:00Z");
    updateConfig(1, { bodyweightTarget: { goalKg: 80.001, ratePerWeek: 0.25 } }, "2026-12-10T10:00:00Z"); // the same, rounded
    updateConfig(1, { weeklyTarget: 3 }, "2026-12-11T10:00:00Z");
    expect(target()).toEqual({ goalKg: 80, ratePerWeek: 0.25, setOn: "2026-12-01" });
    updateConfig(1, { bodyweightTarget: { goalKg: 80, ratePerWeek: 0.5 } }, "2026-12-12T10:00:00Z");
    expect(target()).toEqual({ goalKg: 80, ratePerWeek: 0.5, setOn: "2026-12-12" });
    updateConfig(1, { bodyweightTarget: null }, "2026-12-13T10:00:00Z");
    expect(target()).toBeUndefined();
  });

  it("rejects bad targets with a 400 and saves nothing", () => {
    updateConfig(1, { enabled: true }, nowIso());
    weigh(today(), 78);
    for (const t of [
      { goalKg: 20, ratePerWeek: 0.25 }, { goalKg: 400, ratePerWeek: 0.25 }, { goalKg: "80", ratePerWeek: 0.25 }, { goalKg: 80 },
      { goalKg: 80, ratePerWeek: 0 }, { goalKg: 80, ratePerWeek: 0.01 }, { goalKg: 80, ratePerWeek: 2 }, { goalKg: 80, ratePerWeek: Number.NaN },
      { goalKg: 80, ratePerWeek: -0.25 }, // the goal is above 78: the rate has to gain
      { goalKg: 75, ratePerWeek: 0.25 }, // the goal is below: it has to lose
      "80", 5, [],
    ]) expect(statusOf(() => updateConfig(1, { bodyweightTarget: t }))).toBe(400);
    expect(target()).toBeUndefined();
    expect(statusOf(() => updateConfig(1, { bodyweightTarget: { goalKg: 75, ratePerWeek: -0.5 } }))).toBe(200);
  });

  it("takes either sign before the first weigh-in, and ignores a malformed stored target", () => {
    updateConfig(1, { enabled: true }, nowIso());
    expect(statusOf(() => updateConfig(1, { bodyweightTarget: { goalKg: 70, ratePerWeek: 0.25 } }))).toBe(200);
    db.prepare("UPDATE system_config SET overrides = ? WHERE user_id = 1")
      .run(JSON.stringify({ weeklyTarget: 3, bodyweightTarget: { goalKg: 80, ratePerWeek: 0, setOn: "2026-12-01" } }));
    expect(getConfig(db, 1)?.weeklyTarget).toBe(3);
    expect(target()).toBeUndefined();
    expect(cleanOverrides({ bodyweightTarget: { goalKg: 80, ratePerWeek: -0.5, setOn: "2026-12-01" } }))
      .toEqual({ bodyweightTarget: { goalKg: 80, ratePerWeek: -0.5, setOn: "2026-12-01" } });
    expect(cleanOverrides({ bodyweightTarget: { goalKg: 80, ratePerWeek: 0.5, setOn: "1 Dec" } })).toEqual({});
  });

  it("serves the chart and the history in the System's zone, each day with its workout XP", () => {
    const now = "2026-12-16T23:30:00Z"; // Dec 17 in Athens
    updateConfig(1, { enabled: true, tz: "Europe/Athens", startDate: "2026-12-01" }, now);
    weigh("2026-12-10", 78.0);
    weigh("2026-12-17", 78.6);
    weigh("2026-12-17", 99, 2); // another user's
    const sid = benched("2026-12-16T22:30:00Z"); // 00:30 on Dec 17 in Athens
    logged("2026-12-15T10:00:00Z", E_DAILY, DAILY_SESSION_NAME); // the quick-log session isn't a workout
    const p = progressView(1, { weeks: 12, now });
    expect(p).toMatchObject({ today: "2026-12-17", enabled: true });
    expect(p.bodyweight.points.map(x => [x.date, x.kg])).toEqual([["2026-12-10", 78], ["2026-12-17", 78.6]]);
    expect(p.history.map(h => [h.day, h.sessions.map(x => x.id), h.sets])).toEqual([["2026-12-17", [sid], 4]]);
    const ledger = compute(1, now)!.result.ledger.filter(e => e.day === "2026-12-17");
    const workoutXp = ledger.filter(e => e.kind.startsWith("workout_")).reduce((n, e) => n + e.xp, 0);
    expect(ledger.some(e => e.kind === "weigh_in")).toBe(true); // booked that day, but not workout XP
    expect(workoutXp).toBeGreaterThan(0);
    expect(p.history[0].xp).toBe(workoutXp);
  });

  it("works before the System is set up, in the page's zone, with no target or XP", () => {
    weigh("2026-12-17", 80);
    benched("2026-12-16T22:30:00Z");
    const p = progressView(1, { weeks: 0, tz: "Europe/Athens", now: "2026-12-16T23:30:00Z" });
    expect(p).toMatchObject({ today: "2026-12-17", enabled: false, bodyweight: { total: 1, target: null } });
    expect(p.history.map(h => [h.day, h.xp])).toEqual([["2026-12-17", null]]);
    expect(getConfig(db, 1)).toBeNull();
  });
});

describe("check-ins (R8, SPEC §10a)", () => {
  const checkinRows = () => db.prepare("SELECT user_id, day, kind FROM system_checkins ORDER BY day").all();

  it("adds system_checkins (schema version 3) to a database whose System tables are at version 2, keeping their rows", () => {
    ensureSystemTables(db);
    updateConfig(1, { enabled: true, startDate: "2026-12-01" });
    db.exec("DROP TABLE system_checkins");
    db.prepare("UPDATE settings SET value = '2' WHERE key = ?").run(SCHEMA_SETTING);
    ensureSystemTables(db);
    expect(SYSTEM_SCHEMA_VERSION).toBe(3);
    expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(SCHEMA_SETTING)).toEqual({ value: "3" });
    const cols = db.prepare("PRAGMA table_info(system_checkins)").all() as { name: string; pk: number }[];
    expect(cols.map(c => c.name)).toEqual(["user_id", "day", "kind", "at"]);
    expect(cols.filter(c => c.pk).map(c => c.name)).toEqual(["user_id", "day"]);
    expect(getConfig(db, 1)).toMatchObject({ enabled: true, startDate: "2026-12-01" });
    expect(() => db.prepare("INSERT INTO system_checkins (user_id, day, kind, at) VALUES (1, '2026-12-02', 'nap', 'x')").run()).toThrow();
  });

  it("confirms today's check-in once, for +10 XP that day, and shows it confirmed", () => {
    const now = nowIso();
    updateConfig(1, { enabled: true, startDate: addDays(today(), -5) }, now);
    benched(`${today()}T00:10:00Z`); // a counted workout today: Stretch
    const before = systemView(1, { now });
    if (!before.configured) throw new Error("not configured");
    expect(before.checkin).toEqual({ day: today(), kind: "stretch", confirmed: false });

    const after = confirmCheckin(1, { kind: "stretch" }, now);
    if (!after.configured) throw new Error("not configured");
    expect(after.checkin).toEqual({ day: today(), kind: "stretch", confirmed: true });
    expect(after.state.totalXp - before.state.totalXp).toBe(10);
    expect(after.ledger.entries.find(e => e.kind === "checkin")).toMatchObject({ key: `checkin:${today()}`, xp: 10, reason: "Check-in: Stretch" });
    expect(checkinRows()).toEqual([{ user_id: 1, day: today(), kind: "stretch" }]);

    // Again: harmless, still one row and 10 XP.
    expect(statusOf(() => confirmCheckin(1, { kind: "stretch" }, now))).toBe(200);
    expect(checkinRows()).toHaveLength(1);
    const again = systemView(1, { now });
    if (!again.configured) throw new Error("not configured");
    expect(again.state.totalXp).toBe(after.state.totalXp);
  });

  it("refuses anything but today's check-in, and refuses while the System is off", () => {
    const now = nowIso();
    expect(statusOf(() => confirmCheckin(1, { kind: "rest" }, now))).toBe(400); // never set up
    updateConfig(1, { enabled: true, startDate: addDays(today(), -5) }, now);
    expect(statusOf(() => confirmCheckin(1, { kind: "stretch" }, now))).toBe(400); // nothing on offer today
    benched(`${today()}T00:10:00Z`);
    expect(statusOf(() => confirmCheckin(1, { kind: "rest" }, now))).toBe(400); // not the one on offer
    expect(statusOf(() => confirmCheckin(1, { kind: "nap" }, now))).toBe(400);
    expect(statusOf(() => confirmCheckin(1, {}, now))).toBe(400);
    expect(statusOf(() => confirmCheckin(2, { kind: "stretch" }, now))).toBe(400); // another user's workout
    updateConfig(1, { enabled: false }, now);
    expect(statusOf(() => confirmCheckin(1, { kind: "stretch" }, now))).toBe(400);
    expect(checkinRows()).toEqual([]);
  });

  it("every engine run sees the confirmed check-ins: the workout screen doesn't count them as XP finishing adds", () => {
    const now = nowIso();
    updateConfig(1, { enabled: true, startDate: addDays(today(), -5) }, now);
    benched(`${today()}T00:10:00Z`);
    confirmCheckin(1, { kind: "stretch" }, now);
    const sid = createSession(user(), { name: "Live", startedAt: now });
    const b = Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, 'lift', ?)").run(sid, builtin("Bench Press", "barbell")).lastInsertRowid);
    for (let i = 0; i < 4; i++) db.prepare("INSERT INTO sets (block_id, position, weight_kg, reps, done, done_at) VALUES (?, ?, 62.5, 8, 1, ?)").run(b, i, now);
    const live = sessionView(1, sid, now);
    if (!live.configured) throw new Error("not configured");
    expect(live.other.some(g => g.kind === "checkin")).toBe(false);
    expect(live.before.totalXp).toBe(compute(1, now)!.result.state.totalXp);
  });
});
