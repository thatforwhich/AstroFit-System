"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api } from "@/lib/client";
import { playSound } from "@/lib/sound";
import { dayText } from "@/lib/system/display";
import type { LedgerEntry } from "@/lib/system/engine";
import { scrollsFor, type ScrollContext, type ScrollSpec } from "@/lib/system/scrolls";
import { Medal, RankMark, Seal, Unbroken } from "./ui";

// The System speaks on scrolls (SPEC §13): dim parchment over a darkened world, a wax seal by kind,
// the medallion or the rank shield above it and rays behind it for level-ups, rank-ups and trials.
// Home and Quests show them themselves; `AppSystemPopups` (mounted once in the app layout, M5)
// shows them on every other page. What each scroll says comes from lib/system/scrolls.ts.

/**
 * Shows `scrolls` one at a time. Acknowledging the last marks every event they answer for (and any
 * older unseen ones) seen, then calls `onDone`. Each scroll plays its sound once when it opens.
 */
export function SystemPopups({ scrolls, today, onDone }: { scrolls: ScrollSpec[]; today?: string; onDone: () => void }) {
  const [idx, setIdx] = useState(0);
  const ids = scrolls.map(s => s.id).join("|");
  useEffect(() => setIdx(0), [ids]);
  const s = scrolls[idx];
  const played = useRef("");
  const button = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const msgId = useId();

  useEffect(() => {
    // Once per scroll, even when the list is fetched again while it is up.
    if (!s || played.current === s.id) return;
    played.current = s.id;
    if (s.sound) playSound(s.sound);
    button.current?.focus({ preventScroll: true });
  }, [s]);

  if (!s) return null;

  async function ack() {
    if (idx + 1 < scrolls.length) return setIdx(idx + 1);
    const keys = scrolls.flatMap(x => x.keys);
    if (keys.length) await api("/api/system/seen", { body: { keys, all: true } }).catch(() => {});
    setIdx(0);
    onDone();
  }

  const when = s.day && s.day !== today ? dayText(s.day) : null;
  const count = scrolls.length > 1 ? `${idx + 1} of ${scrolls.length}` : null;

  return (
    <div className={`sys-popup-backdrop sys-popup-host${s.threat ? " is-red" : ""}`}>
      {s.rays && <div key={`rays:${s.id}`} className={`sys-rays${s.rays === "arcane" ? " is-arcane" : ""}`} aria-hidden="true" />}
      <div key={s.id} className="sys-popup-card" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={msgId}>
        {s.emblem && (
          <div className="sys-popup-emblem">
            {s.emblem.kind === "level" ? <Medal level={s.emblem.level} large flare /> : <RankMark rank={s.emblem.rank} large />}
          </div>
        )}
        <div className="sys-scroll">
          <div className="sys-scroll-rod" aria-hidden="true" />
          <div className="sys-scroll-sheet">
            <p className="sys-popup-tag">The System</p>
            <h2 className="sys-popup-title" id={titleId}>{s.headline}</h2>
            <p className="sys-popup-msg" id={msgId}><Unbroken text={s.message} /></p>
            {s.meta && <p className="sys-popup-meta"><Unbroken text={s.meta} /></p>}
            <div className="sys-popup-seal"><Seal kind={s.seal} /></div>
          </div>
          <div className="sys-scroll-rod" aria-hidden="true" />
        </div>
        <div className="sys-popup-actions">
          <button ref={button} type="button" className="sys-btn" onClick={ack}>Acknowledge</button>
          {(when || count) && <span className="sys-popup-count">{[when, count].filter(Boolean).join(" · ")}</span>}
        </div>
      </div>
    </div>
  );
}

/** Pages that show their own scrolls, and the live workout, which isn't interrupted. */
export function showsOwnScrolls(path: string) {
  return path === "/system" || path.startsWith("/system/") || path === "/quests" || path.startsWith("/quests/") || path.startsWith("/session/");
}

/**
 * The same scrolls anywhere in the app. Checks on navigation and when the app comes back to the
 * foreground. Stays out of Home and Quests (they have their own) and of a live workout.
 */
export function AppSystemPopups() {
  const path = usePathname();
  const skip = showsOwnScrolls(path);
  const [state, setState] = useState<{ scrolls: ScrollSpec[]; today?: string }>({ scrolls: [] });

  const check = useCallback(() => {
    if (skip) return setState({ scrolls: [] });
    api<{ popups: LedgerEntry[]; context: ScrollContext | null }>("/api/system/popups")
      .then(r => setState(r.context ? { scrolls: scrollsFor(r.popups, r.context), today: r.context.today } : { scrolls: [] }))
      .catch(() => {});
  }, [skip]);

  useEffect(() => { check(); }, [check, path]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [check]);

  if (skip || state.scrolls.length === 0) return null;
  return <SystemPopups scrolls={state.scrolls} today={state.today} onDone={() => setState({ scrolls: [] })} />;
}
