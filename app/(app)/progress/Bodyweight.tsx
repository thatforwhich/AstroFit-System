"use client";

// The Progress screen's bodyweight card (R6, SPEC §11): weigh-ins, the 7-day average, the target
// lane and "at this pace", with the form that sets the target. The numbers come from
// GET /api/system/progress in kg; this file only draws them, in the user's unit.

import { useId, useMemo, useState } from "react";
import Link from "next/link";
import Modal from "@/app/components/Modal";
import { api } from "@/lib/client";
import type { BodyweightView } from "@/lib/system/bodyweight";
import { dayText, dayWeekday } from "@/lib/system/display";
import { dayNumber, kgText, paceText, targetText, trendText, xTicks, yScale } from "@/lib/system/progressText";
import { RULES } from "@/lib/system/rules";
import { kgTo, toKg, type WeightUnit } from "@/lib/units";

// The chart's frame, in viewBox units (about one to one with screen pixels in the phone column).
const W = 324;
const H = 184;
const LEFT = 32;
const RIGHT = 8;
const TOP = 20;
const BOTTOM = 24;

export function BodyweightCard({ v, unit, onChanged }: { v: BodyweightView; unit: WeightUnit; onChanged: () => void }) {
  const hid = useId();
  const [editing, setEditing] = useState(false);
  const pace = paceText(v, unit);
  const trend = trendText(v.trend, v.laneStatus, unit);
  return (
    <section className="card bw-card" aria-labelledby={hid}>
      <div className="card-header bw-head">
        <h2 className="card-title" id={hid}>Bodyweight</h2>
        <button type="button" className="bw-target-btn" onClick={() => setEditing(true)}>{v.target ? "Edit target" : "Set a target"}</button>
      </div>
      {v.total === 0 ? (
        <p className="sys-muted" style={{ marginTop: 0 }}>
          No weigh-ins yet. <Link href="/body" className="bw-link">Weigh in</Link> and the graph starts here.
        </p>
      ) : (
        <>
          <div className="bw-num">
            {v.avg7 != null ? kgText(v.avg7, unit) : kgText(v.latest!.weightKg, unit)} <small>{unit}</small>
            <span className="bw-num-note">{v.avg7 != null ? "7-day average" : `last weigh-in, ${dayText(v.latest!.date)}`}</span>
          </div>
          {v.target && <p className="bw-target-line">{targetText(v.target, unit)}</p>}
          {v.points.length > 0 ? (
            <>
              <BodyweightChart v={v} unit={unit} />
              <Legend v={v} />
            </>
          ) : (
            <p className="sys-muted">No weigh-ins in this range.</p>
          )}
          {(pace || trend) && (
            <p className="pace">
              {pace && <>{pace.before}<b>{pace.strong}</b>{pace.after}</>}
              {trend && <small>{trend}</small>}
            </p>
          )}
        </>
      )}
      {editing && <TargetForm v={v} unit={unit} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} />}
    </section>
  );
}

function Legend({ v }: { v: BodyweightView }) {
  return (
    <div className="legend" aria-hidden="true">
      <span><i className="lg-dot" />Weigh-in</span>
      <span><i className="lg-line" />7-day average</span>
      {v.lane.length > 0 && <span><i className="lg-band" />Target lane</span>}
      {v.projection && <span><i className="lg-dash" />Projection</span>}
    </div>
  );
}

/**
 * The chart itself (SPEC §11): muted dots for weigh-ins, the 7-day average as the one lit line, the
 * lane as a faint band, the projection dashed from today to the goal, and a crosshair that reads
 * out the nearest weigh-in. A hidden table carries the same numbers for screen readers.
 */
/** Needs at least one weigh-in in `v.points`. */
export function BodyweightChart({ v, unit }: { v: BodyweightView; unit: WeightUnit }) {
  const [hi, setHi] = useState<number | null>(null);
  const g = useMemo(() => {
    const [lo, top] = v.range ?? [0, 1];
    const y = yScale(kgTo(lo, unit), kgTo(top, unit), unit === "lb" ? 4 : 2);
    const x0 = dayNumber(v.from);
    const x1 = Math.max(x0 + 1, dayNumber(v.to));
    const x = (day: string) => LEFT + ((dayNumber(day) - x0) / (x1 - x0)) * (W - LEFT - RIGHT);
    const yd = (val: number) => TOP + (1 - (val - y.min) / (y.max - y.min)) * (H - TOP - BOTTOM);
    const yk = (kg: number) => yd(kgTo(kg, unit));
    const pt = (day: string, kg: number) => `${x(day).toFixed(1)},${yk(kg).toFixed(1)}`;
    const avg = v.points.map(p => pt(p.date, p.avg7));
    const last = v.points[v.points.length - 1];
    if (last && last.date < v.today && v.avg7 != null) avg.push(pt(v.today, v.avg7));
    const hw = RULES.bodyweight.laneHalfWidthKg;
    const band = v.lane.length > 1
      ? `M${[...v.lane.map(p => pt(p.date, p.kg + hw)), ...[...v.lane].reverse().map(p => pt(p.date, p.kg - hw))].join(" L")} Z`
      : null;
    return { y, x, yd, yk, avg: avg.length ? `M${avg.join(" L")}` : null, band };
  }, [v, unit]);

  const sel = hi ?? v.points.length - 1;
  const p = v.points[sel];
  const goalAtEnd = v.projection && v.pace?.kind === "date" && v.projection[1].date === v.pace.day;
  const ticks = xTicks(v.from, v.to).filter(t => g.x(t.day) > LEFT + 10 && g.x(t.day) < W - RIGHT - 10);
  const decimals = g.y.ticks.length > 1 && g.y.ticks[1] - g.y.ticks[0] < 1 ? 1 : 0;
  const todayX = g.x(v.today);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const vx = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    v.points.forEach((q, i) => { if (Math.abs(g.x(q.date) - vx) < Math.abs(g.x(v.points[best].date) - vx)) best = i; });
    setHi(best);
  };

  const first = v.points[0];
  const end = v.points[v.points.length - 1];
  const summary = first && end
    ? `Bodyweight from ${dayText(first.date)} to ${dayText(end.date)}: ${v.points.length} weigh-ins, the 7-day average from ${kgText(first.avg7, unit)} to ${kgText(end.avg7, unit)} ${unit}.`
      + (v.target ? ` Target ${kgText(v.target.goalKg, unit)} ${unit}.` : "")
    : "No weigh-ins in this range.";

  return (
    <div className="bw-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} onPointerMove={onMove} onPointerLeave={() => setHi(null)}>
        <g className="bw-grid">
          {g.y.ticks.map(t => <line key={t} x1={LEFT} x2={W - RIGHT} y1={g.yd(t)} y2={g.yd(t)} />)}
        </g>
        {g.y.ticks.map(t => <text key={t} x={LEFT - 6} y={g.yd(t) + 4} textAnchor="end">{t.toFixed(decimals)}</text>)}
        {ticks.map(t => <text key={t.day} x={g.x(t.day)} y={H - 6} textAnchor="middle">{t.label}</text>)}
        {g.band && <path className="bw-lane" d={g.band} />}
        {v.goalInView && v.target && (
          <>
            <line className="bw-goal" x1={LEFT} x2={W - RIGHT} y1={g.yk(v.target.goalKg)} y2={g.yk(v.target.goalKg)} />
            <text className="bw-goal-label" x={LEFT + 4} y={g.yk(v.target.goalKg) - 5}>Goal {kgText(v.target.goalKg, unit)} {unit}</text>
          </>
        )}
        {v.to > v.today && (
          <>
            <line className="bw-today" x1={todayX} x2={todayX} y1={TOP - 6} y2={H - BOTTOM} />
            <text x={todayX} y={TOP - 9} textAnchor={todayX > W - RIGHT - 24 ? "end" : "middle"}>Today</text>
          </>
        )}
        <g className="bw-dots">
          {v.points.map(q => <circle key={q.date} cx={g.x(q.date)} cy={g.yk(q.kg)} r={2.5} />)}
        </g>
        {g.avg && <path className="bw-avg" d={g.avg} />}
        {v.projection && (
          <>
            <path className="bw-proj" d={`M${g.x(v.projection[0].date)},${g.yk(v.projection[0].kg)} L${g.x(v.projection[1].date)},${g.yk(v.projection[1].kg)}`} />
            {goalAtEnd && <circle className="bw-goal-mark" cx={g.x(v.projection[1].date)} cy={g.yk(v.projection[1].kg)} r={4.5} />}
          </>
        )}
        {hi != null && p && (
          <>
            <line className="bw-cross" x1={g.x(p.date)} x2={g.x(p.date)} y1={TOP} y2={H - BOTTOM} />
            <circle className="bw-hi" cx={g.x(p.date)} cy={g.yk(p.kg)} r={5} />
          </>
        )}
      </svg>
      {p && (
        <p className="chart-tip" aria-live="polite">
          <b>{dayWeekday(p.date)}</b> · {kgText(p.kg, unit)} {unit} · 7-day avg {kgText(p.avg7, unit)} {unit}
        </p>
      )}
      <table className="sr-only">
        <caption>Weigh-ins</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Weight ({unit})</th><th scope="col">7-day average ({unit})</th></tr></thead>
        <tbody>
          {v.points.map(q => <tr key={q.date}><td>{dayText(q.date)}</td><td>{kgText(q.kg, unit)}</td><td>{kgText(q.avg7, unit)}</td></tr>)}
        </tbody>
      </table>
    </div>
  );
}

/** Goal weight and weekly rate (SPEC §11), entered in the user's unit; the server keeps kg. */
function TargetForm({ v, unit, onClose, onSaved }: { v: BodyweightView; unit: WeightUnit; onClose: () => void; onSaved: () => void }) {
  const current = v.avg7 ?? v.latest?.weightKg ?? null;
  const [goal, setGoal] = useState(() => (v.target ? kgText(v.target.goalKg, unit) : current != null ? kgText(current, unit) : ""));
  const [rate, setRate] = useState(() => (v.target ? String(Math.round(kgTo(Math.abs(v.target.ratePerWeek), unit) * 100) / 100) : unit === "lb" ? "0.5" : "0.25"));
  const [dir, setDir] = useState<1 | -1>(() => (v.target && v.target.ratePerWeek < 0 ? -1 : 1));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ids = { goal: useId(), rate: useId() };

  const onGoal = (s: string) => {
    setGoal(s);
    const n = Number(s.replace(",", "."));
    if (current != null && Number.isFinite(n) && n > 0 && Math.abs(toKg(n, unit) - current) >= 0.05) setDir(toKg(n, unit) > current ? 1 : -1);
  };

  const save = async (body: unknown) => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/system/config", { method: "PUT", body: { bodyweightTarget: body } });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the target");
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const g = Number(goal.replace(",", "."));
    const r = Number(rate.replace(",", "."));
    if (!Number.isFinite(g) || g <= 0) return setError("Enter a goal weight.");
    if (!Number.isFinite(r) || r <= 0) return setError("Enter how much a week.");
    void save({ goalKg: toKg(g, unit), ratePerWeek: dir * toKg(r, unit) });
  };

  return (
    <Modal title="Bodyweight target" onClose={onClose}>
      <form onSubmit={submit} className="bw-form">
        <p className="form-hint" style={{ margin: "0 0 14px" }}>
          The lane starts at your 7-day average today and moves at the weekly rate until it reaches the goal.
        </p>
        <label className="form-label" htmlFor={ids.goal}>Goal weight ({unit})</label>
        <input id={ids.goal} className="form-input" inputMode="decimal" autoComplete="off" value={goal} onChange={e => onGoal(e.target.value)} />
        <span className="form-label" style={{ marginTop: 14 }}>Direction</span>
        <div className="seg seg-full" role="group" aria-label="Direction">
          <button type="button" className={dir === 1 ? "on" : ""} aria-pressed={dir === 1} onClick={() => setDir(1)}>Gain</button>
          <button type="button" className={dir === -1 ? "on" : ""} aria-pressed={dir === -1} onClick={() => setDir(-1)}>Lose</button>
        </div>
        <label className="form-label" htmlFor={ids.rate} style={{ marginTop: 14 }}>How much a week ({unit})</label>
        <input id={ids.rate} className="form-input" inputMode="decimal" autoComplete="off" value={rate} onChange={e => setRate(e.target.value)} />
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="bw-form-actions">
          {v.target && <button type="button" className="btn-secondary" disabled={busy} onClick={() => void save(null)}>Remove target</button>}
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save target"}</button>
        </div>
      </form>
    </Modal>
  );
}
