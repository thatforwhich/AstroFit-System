"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { playSound } from "@/lib/sound";
import type { LedgerEntry } from "@/lib/system/engine";

// System windows for unseen events (level-up, rank-up, penalties). The System page shows them
// itself; `AppSystemPopups` (mounted once in the app layout, M5) shows them on every other page.

/** Headline for a popup window. Original wording only. */
export function popupTitle(e: LedgerEntry) {
  switch (e.kind) {
    case "level_up": return "LEVEL UP";
    case "rank_up": return "RANK ASCENSION";
    case "rank_down": case "rank_decay": return "RANK LOST";
    case "trial_cleared": return "TRIAL COMPLETE";
    case "comeback": return "RETURN ACKNOWLEDGED";
    case "decay_warning": return "WARNING";
    case "daily_missed": return "PENALTY QUEST ISSUED";
    case "penalty_failed": return "PENALTY APPLIED";
    case "plan_missed": return "SESSION FORFEITED";
    default: return "NOTICE";
  }
}

export function popupBody(e: LedgerEntry) {
  switch (e.kind) {
    case "level_up": return `You have reached level ${e.level}. The System records your growth.`;
    case "rank_up": return `Your rank is now ${e.rank}. New limits apply from tomorrow.`;
    case "rank_down": case "rank_decay": return `${e.reason}. Return to your quests to recover it.`;
    case "trial_cleared": return `The rank ${e.rank} trial is complete.`;
    case "comeback": return `${e.reason}. Your discipline has been noted.`;
    case "decay_warning": return `${e.reason}. Clear a quest to reset the count.`;
    case "daily_missed": return "Yesterday's daily quest was left unfinished. Today's quest is heavier. Clear it or lose XP.";
    case "penalty_failed": return `The penalty quest was not cleared. ${e.xp} XP. Your streak is broken.`;
    case "plan_missed": return `A planned session was not done in time. ${e.xp} XP.`;
    default: return e.reason;
  }
}

export const isPenaltyKind = (k: string) => ["rank_down", "rank_decay", "decay_warning", "daily_missed", "penalty_failed", "plan_missed"].includes(k);

/** Windows that come with the level-up sound (SPEC.md §13). */
export const isFanfareKind = (k: string) => ["level_up", "rank_up", "trial_cleared"].includes(k);

/** Shows `popups` one at a time; acknowledging the last marks them (and older unseen ones) seen. */
export function SystemPopups({ popups, onDone }: { popups: LedgerEntry[]; onDone: () => void }) {
  const [idx, setIdx] = useState(0);
  const ids = popups.map(p => p.key).join("|");
  useEffect(() => setIdx(0), [ids]);
  const popup = popups[idx];
  const shown = popup ? `${popup.key}:${popup.kind}` : "";
  const played = useRef("");
  useEffect(() => {
    // Once per window, even when the list is fetched again while it is up.
    if (!popup || played.current === shown) return;
    played.current = shown;
    if (isFanfareKind(popup.kind)) playSound("levelUp");
  }, [shown]);
  if (!popup) return null;

  async function ack() {
    if (idx + 1 < popups.length) return setIdx(idx + 1);
    await api("/api/system/seen", { body: { keys: popups.map(p => p.key), all: true } }).catch(() => {});
    setIdx(0);
    onDone();
  }

  return (
    <div className="sys-popup-backdrop sys-popup-host">
      {isFanfareKind(popup.kind) && <div className="sys-popup-rays" aria-hidden="true" />}
      <div className={`sys-popup ${isPenaltyKind(popup.kind) ? "sys-popup-red" : ""}`} role="dialog" aria-modal="true">
        <div className="sys-popup-tag">The System</div>
        <div className="sys-popup-title">{popupTitle(popup)}</div>
        <p>{popupBody(popup)}</p>
        <div className="sys-popup-meta">{popup.day}{popups.length > 1 ? ` · ${idx + 1}/${popups.length}` : ""}</div>
        <button className="sys-btn" onClick={ack}>Acknowledge</button>
      </div>
    </div>
  );
}

/**
 * The same windows anywhere in the app. Checks on navigation and when the app comes back to the
 * foreground. Stays out of the System page (it has its own) and of a live workout.
 */
export function AppSystemPopups() {
  const path = usePathname();
  const skip = path === "/system" || path.startsWith("/system/") || path.startsWith("/session/");
  const [popups, setPopups] = useState<LedgerEntry[]>([]);

  const check = useCallback(() => {
    if (skip) return setPopups([]);
    api<{ popups: LedgerEntry[] }>("/api/system/popups").then(r => setPopups(r.popups)).catch(() => {});
  }, [skip]);

  useEffect(() => { check(); }, [check, path]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [check]);

  if (skip || popups.length === 0) return null;
  return <SystemPopups popups={popups} onDone={() => setPopups([])} />;
}
