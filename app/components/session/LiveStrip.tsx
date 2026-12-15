"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { momentumView, signedXp } from "@/lib/system/display";
import type { Projection } from "@/lib/system/projection";
import { blockedNote, liveChips } from "@/lib/system/workoutView";

// The workout screen's System strip (R4, SPEC §4 and §14): the projected total, the momentum meter
// and the quest chips, above the sets. The numbers come from GET /api/system/live, which runs the
// engine on the workout as if it were finished now; what it says comes from lib/system/workoutView.ts.

type LiveResponse = ({ configured: true } & Projection) | { configured: false };

/** Fetches a workout's projection, or its tally once finished. Null while loading, or when the System isn't set up or is off. */
export async function fetchProjection(sessionId: number): Promise<Projection | null> {
  const r = await api<LiveResponse>(`/api/system/live?session=${sessionId}`);
  return r.configured && r.blocked !== "off" ? r : null;
}

/**
 * The live projection of workout `sessionId`. It loads when `enabled` turns on, and again shortly
 * after `key` changes (the workout's done sets) or `refresh()` is called (a change the server has
 * saved). Only the newest answer is kept, so a slow reply never overwrites a newer one.
 */
export function useLive(sessionId: number, key: string, enabled: boolean) {
  const [live, setLive] = useState<Projection | null>(null);
  const seq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useCallback(() => {
    const n = ++seq.current;
    fetchProjection(sessionId).then(p => { if (n === seq.current) setLive(p); }, () => {});
  }, [sessionId]);
  const refresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 400);
  }, [load]);
  const first = useRef(true);
  useEffect(() => {
    if (!enabled) return;
    if (first.current) { first.current = false; load(); } else refresh();
  }, [enabled, key, load, refresh]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return { live: enabled ? live : null, refresh };
}

const CHIP_TONE = { ok: " sys-chip-ok", live: " sys-chip-live", plain: "" } as const;

/** Projected XP, momentum and the quest chips. Sticks under the workout's header. */
export function LiveStrip({ live }: { live: Projection }) {
  const note = blockedNote(live);
  const mom = momentumView(live.momentum, live.recentWorkouts, live.weeklyTarget);
  return (
    <section className="sys-window wk-strip" aria-label="This workout so far">
      <div className="wk-strip-top">
        <div className="wk-proj">
          <p className="wk-proj-label">Projected</p>
          <p className={`wk-proj-val${live.total > 0 ? "" : " is-zero"}`}>
            {/* Keyed by the total, so it pops each time it changes. */}
            <b key={live.total}>{signedXp(live.total)}</b> <small>XP</small>
          </p>
        </div>
        <div className={`sys-mom wk-mom${mom.full ? " is-max" : ""}`}>
          <div className="sys-mom-top"><span className="sys-mom-label">Momentum</span><span className="sys-mom-val">{mom.label}</span></div>
          <div className="sys-mom-track" role="meter" aria-label="Momentum" aria-valuemin={1} aria-valuemax={1.5} aria-valuenow={live.momentum} aria-valuetext={mom.label}>
            <div className="sys-mom-fill" style={{ width: `${mom.pct}%` }} />
            <div className="sys-mom-ticks" />
            <div className="sys-mom-knob" style={{ left: `${mom.pct}%` }} />
          </div>
        </div>
      </div>
      {note
        ? <p className="wk-strip-note">{note}</p>
        : <div className="wk-chips">{liveChips(live).map(c => <span key={c.key} className={`sys-chip${CHIP_TONE[c.tone]}`}>{c.text}</span>)}</div>}
    </section>
  );
}
