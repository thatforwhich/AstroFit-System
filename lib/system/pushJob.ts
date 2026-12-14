// M5: sends the System's push notifications. Started once per server process from
// instrumentation.ts; every minute it runs the engine for each enabled user who has a device
// (cached, so usually just a snapshot hash), asks lib/system/notify.ts what's due and sends it
// through upstream's lib/push.ts. Sent pushes are recorded in system_seen as "push:…" keys.
// Server-only: it uses lib/db.ts.

import { db, nowIso } from "../db";
import { sendToUser, subscriptionCount, type PushMessage } from "../push";
import { localStamp, safeTz } from "../tz";
import { clockOf, duePushes, pushKey } from "./notify";
import { RULES } from "./rules";
import { compute } from "./service";
import { ensureSystemTables, markSeen, seenKeys } from "./store";

export const TICK_MS = 60_000;

type Send = (userId: number, message: PushMessage, opts: { ttlSeconds?: number }) => Promise<number>;

/** One pass over every enabled user. Returns what was sent, for tests and logs. */
export async function runSystemPushes(now = nowIso(), send: Send = sendToUser) {
  ensureSystemTables(db);
  const users = (db.prepare("SELECT user_id FROM system_config WHERE enabled = 1").all() as { user_id: number }[]).map(r => r.user_id);
  const sent: { userId: number; key: string }[] = [];
  for (const userId of users) {
    try {
      if (subscriptionCount(userId) === 0) continue;
      const c = compute(userId, now);
      if (!c) continue;
      const due = duePushes(c.result, c.today, clockOf(localStamp(now, safeTz(c.config.tz))), seenKeys(db, userId), RULES);
      for (const p of due) {
        // Recorded first: a push that no device accepts isn't retried every minute.
        markSeen(db, userId, [p.key, ...p.covers.map(pushKey)], now);
        await send(userId, { title: p.title, body: p.body, url: p.url, tag: p.tag }, { ttlSeconds: p.ttlSeconds });
        sent.push({ userId, key: p.key });
      }
    } catch (e) {
      console.error("[system] push", userId, e);
    }
  }
  return sent;
}

/** Starts the per-minute tick once per process. */
export function startSystemPushes() {
  const g = globalThis as unknown as { __astrofitSystemPush?: boolean };
  if (g.__astrofitSystemPush) return;
  g.__astrofitSystemPush = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await runSystemPushes(); } catch (e) { console.error("[system] push tick", e); } finally { running = false; }
  };
  setInterval(tick, TICK_MS).unref();
}
