"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { Bar, Medal } from "@/app/(app)/system/ui";
import { FINISH_ADVICE } from "@/lib/system/checkinText";
import { fmtCount, signedXp } from "@/lib/system/display";
import type { Projection } from "@/lib/system/projection";
import { levelSteps, tallyLines } from "@/lib/system/workoutView";
import { playSound } from "@/lib/sound";
import { fetchProjection } from "./LiveStrip";

// SPEC §14: the finish tally. Each quest counts into the level bar in turn, with a toll for each one
// earned (a bigger one when the bar reaches a new level), then the total. The level-up scroll itself
// shows on Home afterwards, as every System announcement does. After a counted workout, the total
// is followed by the advice lines (SPEC §10a), which give no XP.

const STEP_MS = 800;
const reducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

export function FinishTally({ sessionId }: { sessionId: number }) {
  // undefined while loading, null when the System is off or the workout earns nothing (paused day).
  const [p, setP] = useState<Projection | null | undefined>(undefined);
  const [step, setStep] = useState(0);
  const titleId = useId();

  const lines = useMemo(() => (p ? tallyLines(p) : []), [p]);
  const steps = useMemo(() => (p ? levelSteps(p.before.totalXp, lines.map(l => l.xp), p.after.totalXp) : []), [p, lines]);
  const end = lines.length + 1; // the step at which the total shows

  useEffect(() => {
    let gone = false;
    fetchProjection(sessionId).then(x => {
      if (gone) return;
      const shown = x && !x.blocked ? x : null;
      setP(shown);
      // Without motion, everything shows at once, with one sound for the lot.
      if (shown && reducedMotion()) {
        setStep(tallyLines(shown).length + 1);
        if (shown.total > 0) playSound(shown.after.level > shown.before.level ? "levelUp" : "quest");
      }
    }, () => { if (!gone) setP(null); });
    return () => { gone = true; };
  }, [sessionId]);

  useEffect(() => {
    if (!p || step >= end) return;
    const t = setTimeout(() => {
      const next = step + 1;
      const line = lines[next - 1];
      if (line && line.xp > 0) playSound(steps[next].level > steps[next - 1].level ? "levelUp" : "quest");
      setStep(next);
    }, step === 0 ? STEP_MS / 2 : STEP_MS);
    return () => clearTimeout(t);
  }, [p, step, end, lines, steps]);

  if (!p) return null;
  const counted = Math.min(step, lines.length);
  const cur = steps[counted];
  const leveled = cur.level > steps[0].level;

  return (
    <section className="sys-window sys-window-gold wk-tally" aria-labelledby={titleId}>
      <div className="sys-window-head">
        <h2 className="sys-window-title" id={titleId}>XP earned</h2>
        <span className="sys-window-meta">Level {cur.level}</span>
      </div>
      <div className="tally-level">
        {/* Keyed by level: a new level flares the medallion and starts its bar from empty. */}
        <Medal key={`m${cur.level}`} level={cur.level} flare={leveled} />
        <div className="tally-bar">
          <div key={`b${cur.level}`} className={leveled ? "tally-bar-new" : undefined}>
            <Bar xp pct={cur.pct} label={`Experience to level ${cur.level + 1}`} now={Math.round(cur.into)} max={cur.span} />
          </div>
          <div className="sys-xp-text">
            <span><b>{fmtCount(cur.into)}</b> / {fmtCount(cur.span)} XP</span>
            <span>Level {cur.level + 1} next</span>
          </div>
          {leveled && <span key={`c${cur.level}`} className="sys-chip sys-chip-ok tally-lvl">Level {cur.level} reached</span>}
        </div>
      </div>
      <div className="tally-lines">
        {lines.slice(0, counted).map(l => (
          <div key={l.key} className={`tally-line${l.miss ? " is-miss" : ""}`}>
            <span className="tally-name">{l.name}</span>
            <span className="tally-xp">{l.miss ? "—" : signedXp(l.xp)}</span>
            <span className="tally-detail">{l.detail}</span>
          </div>
        ))}
      </div>
      {step >= end
        ? <div className="tally-total" role="status"><span className="tally-name">Total</span><b>{signedXp(p.total)} XP</b></div>
        : <button type="button" className="btn-secondary btn-sm tally-skip" onClick={() => setStep(end)}>Skip to the total</button>}
      {step >= end && p.counts && (
        <ul className="tally-advice" aria-label="Advice">
          {FINISH_ADVICE.map(line => <li key={line}>{line}</li>)}
        </ul>
      )}
    </section>
  );
}
