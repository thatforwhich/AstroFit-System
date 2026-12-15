// M5: the push job and the app-wide popups against a scratch SQLite file built with upstream's own
// migrations. Synthetic rows only; DATABASE_PATH points at a temp file; sending is a stub.
import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const fs = require("fs") as typeof import("fs"); const os = require("os") as typeof import("os"); const path = require("path") as typeof import("path");
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "system-push-"));
  process.env.DATABASE_PATH = path.join(d, "astrofit.db");
  process.env.BACKUP_DIR = path.join(d, "backups");
  return d;
});

import { closeDb, db } from "../../db";
import type { PushMessage } from "../../push";
import { runSystemPushes } from "../pushJob";
import { markPopupsSeen, popupsView, updateConfig } from "../service";
import { seenKeys } from "../store";

function builtin(name: string) {
  return (db.prepare("SELECT id FROM exercises WHERE is_builtin = 1 AND name = ? AND equipment = 'bodyweight'").get(name) as { id: number }).id;
}

/** A finished session with the rank-E daily, all done at `at`. */
function eDaily(at: string, userId = 1) {
  const sid = Number(db.prepare("INSERT INTO sessions (user_id, name, started_at, ended_at) VALUES (?, 'Synthetic', ?, ?)").run(userId, at, at).lastInsertRowid);
  for (const [ex, n] of [["Push Up", 20], ["Crunch", 20], ["Squat", 30], ["Plank", 60]] as const) {
    const b = Number(db.prepare("INSERT INTO blocks (session_id, kind, exercise_id) VALUES (?, 'lift', ?)").run(sid, builtin(ex)).lastInsertRowid);
    const timed = ex === "Plank";
    db.prepare("INSERT INTO sets (block_id, reps, duration_s, done, done_at) VALUES (?, ?, ?, 1, ?)").run(b, timed ? null : n, timed ? n : null, at);
  }
}

const device = (userId: number) =>
  db.prepare("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, 'k', 'a')").run(userId, `https://fcm.googleapis.com/fcm/send/synthetic-${userId}`);

type Sent = { userId: number; message: PushMessage; ttl?: number };
let outbox: Sent[] = [];
const send = async (userId: number, message: PushMessage, opts: { ttlSeconds?: number }) => { outbox.push({ userId, message, ttl: opts.ttlSeconds }); return 1; };
const tick = async (now: string) => { outbox = []; await runSystemPushes(now, send); return outbox.map(o => `${o.userId}:${o.message.title}`); };

function reset() {
  closeDb();
  for (const f of fs.readdirSync(dir)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  db.prepare("INSERT INTO users (id, username, password, is_admin) VALUES (1, 'alice', 'x', 1), (2, 'bob', 'x', 0)").run();
  outbox = [];
}

beforeEach(reset);
afterAll(() => { closeDb(); fs.rmSync(dir, { recursive: true, force: true }); });

// Athens is UTC+2 in December. Dec 1–3 cleared, Dec 4 missed: Dec 5 has a penalty quest.
const SETUP_AT = "2026-12-01T08:00:00Z";
function athensPlayer() {
  updateConfig(1, { enabled: true, tz: "Europe/Athens", startDate: "2026-12-01" }, SETUP_AT);
  for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) eDaily(`${d}T10:00:00Z`);
}

describe("push job (SPEC §11, M5)", () => {
  it("sends nothing to a user without a device or with the System off", async () => {
    athensPlayer();
    expect(await tick("2026-12-04T22:05:00Z")).toEqual([]);
    updateConfig(2, { enabled: false, tz: "UTC" }, SETUP_AT);
    device(2);
    expect(await tick("2026-12-05T20:00:00Z")).toEqual([]);
  });

  it("penalty quest at 00:05 local, once; reminder at 20:00 local, once", async () => {
    athensPlayer();
    device(1);
    expect(await tick("2026-12-04T22:04:00Z")).toEqual([]); // 00:04 Athens
    expect(await tick("2026-12-04T22:05:00Z")).toEqual(["1:PENALTY QUEST ISSUED"]); // 00:05 Athens
    expect(outbox[0].message).toMatchObject({ url: "/system", tag: "system-penalty" });
    expect(await tick("2026-12-04T22:06:00Z")).toEqual([]);
    expect(await tick("2026-12-05T17:59:00Z")).toEqual([]); // 19:59 Athens
    expect(await tick("2026-12-05T18:00:00Z")).toEqual(["1:PENALTY QUEST INCOMPLETE"]); // 20:00 Athens
    expect(await tick("2026-12-05T21:00:00Z")).toEqual([]);
    expect(seenKeys(db, 1)).toEqual(new Set(["push:penalty:2026-12-05", "push:reminder:2026-12-05"]));
  });

  it("no reminder once the daily is cleared", async () => {
    athensPlayer();
    eDaily("2026-12-04T10:00:00Z");
    device(1);
    eDaily("2026-12-05T10:00:00Z");
    expect(await tick("2026-12-05T18:30:00Z")).toEqual(["1:LEVEL UP"]); // level 3 at 400 XP, today
    expect(await tick("2026-12-05T18:31:00Z")).toEqual([]);
  });

  it("a level-up push still leaves the in-app popup to show, and one seen in the app isn't pushed", async () => {
    athensPlayer(); // level 2 on Dec 2
    device(1);
    expect(await tick("2026-12-02T12:00:00Z")).toEqual(["1:LEVEL UP"]);
    expect(popupsView(1, "2026-12-02T12:00:00Z").popups.map(p => p.key)).toEqual(["level:2"]);
    markPopupsSeen(1, { keys: ["level:2"] }, "2026-12-02T12:01:00Z");
    expect(popupsView(1, "2026-12-02T12:01:00Z").popups).toEqual([]);

    reset();
    athensPlayer();
    device(1);
    markPopupsSeen(1, { keys: ["level:2"] }, "2026-12-02T11:00:00Z");
    expect(await tick("2026-12-02T12:00:00Z")).toEqual([]);
  });

  it("records a push even when no device accepts it, so it isn't retried every minute", async () => {
    athensPlayer();
    device(1);
    const failing = vi.fn(async () => 0);
    await runSystemPushes("2026-12-04T22:05:00Z", failing);
    await runSystemPushes("2026-12-04T22:06:00Z", failing);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});

describe("app-wide popups", () => {
  it("are empty when the System is unconfigured or off", () => {
    expect(popupsView(1)).toEqual({ popups: [], unseenCount: 0, context: null });
    updateConfig(1, { enabled: false });
    expect(popupsView(1)).toEqual({ popups: [], unseenCount: 0, context: null });
  });
});
