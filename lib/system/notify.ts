// M5: which System push notifications are due right now. Pure: the engine result, today, the local
// wall-clock time and the keys already pushed or seen in → a list of pushes out. No DB, no clock.
// lib/system/pushJob.ts runs this every minute and does the sending (M5, SPEC §16).
//
// Every push has a stable key ("push:…"), recorded once sent, so a restart or a second tick never
// sends the same one twice. Wording is original.

import { addDays } from "../tz";
import type { EngineResult, LedgerEntry } from "./engine";
import { DAILY_PARTS, rankName, type DailyPart, type Rules } from "./rules";

export type DuePush = {
  /** Recorded in system_seen once sent. Always starts with "push:". */
  key: string;
  /** Ledger keys this push covers; each is recorded as "push:<key>" too. */
  covers: string[];
  title: string;
  body: string;
  url: string;
  tag: string;
  ttlSeconds: number;
};

export type Amounts = Record<DailyPart, number>;

/** What's left of today's daily, or of the penalty quest when it's open (it includes the daily). */
export function remaining(result: EngineResult): Amounts {
  const t = result.penalty?.status === "open" ? result.penalty.targets : result.today.targets;
  const out = {} as Amounts;
  for (const p of DAILY_PARTS) out[p] = Math.max(0, t[p] - result.today.totals[p]);
  return out;
}

const PART_TEXT: Record<DailyPart, (n: number) => string> = {
  pushup: n => `${n} push-ups`,
  situp: n => `${n} sit-ups`,
  squat: n => `${n} squats`,
  plank: n => `${n}s plank`,
};

function amountsText(a: Amounts) {
  const parts = DAILY_PARTS.filter(p => a[p] > 0).map(p => PART_TEXT[p](a[p]));
  return parts.length ? parts.join(", ") : "the weighted variant";
}

/** "HH:MM" from lib/tz's localStamp ("YYYY-MM-DD HH:MM:SS"). */
export const clockOf = (localStamp: string) => localStamp.slice(11, 16);

export const pushKey = (ledgerKey: string) => `push:${ledgerKey}`;

const URL = "/system";

/**
 * Pushes due at `localTime` ("HH:MM") on `today`, the user's local day. `done` holds every key in
 * system_seen: popups already shown in the app ("level:5") and pushes already sent ("push:…").
 * - Reminder: from `reminderAt` until midnight, while today's daily or penalty quest is open.
 * - Penalty quest: from `penaltyAt`, on the day a penalty quest is open.
 * - Level-up and rank-up: any time, if dated today or within the lookback and not seen in the app.
 * Nothing when the System is off, before the start date, or on a paused day.
 */
export function duePushes(result: EngineResult, today: string, localTime: string, done: ReadonlySet<string>, rules: Rules): DuePush[] {
  const out: DuePush[] = [];
  const status = result.today.status;
  if (status === "disabled" || status === "not_started" || result.paused || result.today.day !== today) return out;
  const cfg = rules.push;
  const penalty = result.penalty?.day === today ? result.penalty : null;

  if (penalty?.status === "open" && localTime >= cfg.penaltyAt) {
    const key = `push:penalty:${today}`;
    if (!done.has(key)) {
      out.push({
        key, covers: [], url: URL, tag: "system-penalty", ttlSeconds: cfg.ttl.penalty,
        title: "PENALTY QUEST ISSUED",
        body: `Yesterday's daily was left unfinished. Today you owe ${amountsText(penalty.targets)}. Fail and lose ${Math.abs(rules.penalty.dailyFailXp)} XP.`,
      });
    }
  }

  const open = status === "open" || penalty?.status === "open";
  if (open && localTime >= cfg.reminderAt) {
    const key = `push:reminder:${today}`;
    if (!done.has(key)) {
      out.push({
        key, covers: [], url: URL, tag: "system-reminder", ttlSeconds: cfg.ttl.reminder,
        title: penalty?.status === "open" ? "PENALTY QUEST INCOMPLETE" : "DAILY QUEST INCOMPLETE",
        body: `Remaining: ${amountsText(remaining(result))}. The day closes at midnight.`,
      });
    }
  }

  const since = addDays(today, -cfg.eventLookbackDays);
  const fresh = (e: LedgerEntry) => e.day >= since && e.day <= today && !done.has(e.key) && !done.has(pushKey(e.key));
  const levels = result.ledger.filter(e => e.kind === "level_up" && fresh(e));
  if (levels.length) {
    // Several levels at once (a big session, a recompute) are one notification: the highest.
    const top = Math.max(...levels.map(e => e.level ?? 0));
    out.push({
      key: pushKey(`level:${top}`), covers: levels.map(e => e.key), url: URL, tag: "system-level", ttlSeconds: cfg.ttl.event,
      title: "LEVEL UP",
      body: `Level ${top} reached. The System records your growth.`,
    });
  }
  for (const e of result.ledger.filter(x => x.kind === "rank_up" && fresh(x))) {
    out.push({
      key: pushKey(e.key), covers: [e.key], url: URL, tag: "system-rank", ttlSeconds: cfg.ttl.event,
      title: "RANK ASCENSION",
      body: `${e.rank ? `Your rank is now ${rankName(e.rank)}.` : "Your rank has risen."} New limits apply from tomorrow.`,
    });
  }
  return out;
}
