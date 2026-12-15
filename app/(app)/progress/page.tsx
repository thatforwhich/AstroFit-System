"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import Chart from "@/app/components/Chart";
import MuscleHeatmap from "@/app/components/MuscleHeatmap";
import { useMe } from "@/app/components/MeContext";
import { fmtDate, useApi } from "@/lib/client";
import { MUSCLES } from "@/lib/exerciseSeed";
import { dayShort, dayText, signedXp } from "@/lib/system/display";
import { historyText, kgText } from "@/lib/system/progressText";
import type { progressView } from "@/lib/system/service";
import { addDays, localDay } from "@/lib/tz";
import { fmtDistance, fmtDuration, fmtPace, fmtWeight, kgTo, mTo, paceSecPer } from "@/lib/units";
import { SystemStats } from "../system/ui";
import { BodyweightCard } from "./Bodyweight";

type Activity = {
  id: number; name: string; hasDistance: boolean; count: number;
  points: { date: string; durationS: number; distanceM: number }[];
  longestDistance: { distanceM: number; durationS: number | null; date: string } | null;
  longestTime: { durationS: number; distanceM: number | null; date: string } | null;
  fastest: { distanceM: number; durationS: number; date: string } | null;
  efforts: { label: string; meters: number; timeS: number; date: string; fromGps: boolean }[];
};
type Data = {
  weeks: number;
  lifting: {
    weekly: { week: string; volumeKg: number; sets: number; sessions: number }[];
    muscles: Record<string, number>;
    best: { exerciseId: number; name: string; e1rmKg: number; weightKg: number; reps: number; date: string; heaviestKg: number }[];
  };
  cardio: {
    weekly: { week: string; durationS: number; distanceM: number; sessions: number }[];
    activities: Activity[];
  };
  heatmap: Record<string, number>;
};

const RANGES = [{ w: 12, l: "12W" }, { w: 26, l: "6M" }, { w: 52, l: "1Y" }, { w: 0, l: "All" }];
const compact = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v)));
const weekOf = (d: string) => `Week of ${fmtDate(d, { month: "short", day: "numeric" })}`;

type SystemProgress = ReturnType<typeof progressView>;
type BestLift = Data["lifting"]["best"][number];

/** Records shown before "Show all". */
const RECORDS_SHOWN = 6;

// Progress (SPEC §14): the bodyweight graph with its target lane and projection (§11), the stats,
// records and history, then the lifting and cardio detail. The range applies to every chart.
export default function ProgressPage() {
  const { me } = useMe();
  const [tab, setTab] = useState<"lifting" | "cardio">("lifting");
  const [weeks, setWeeks] = useState(12);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const q = `weeks=${weeks}&tz=${encodeURIComponent(tz)}`;
  const { data, error } = useApi<Data>(`/api/progress?${q}`);
  const sys = useApi<SystemProgress>(`/api/system/progress?${q}`);
  const bw = sys.data?.bodyweight;
  const shown = bw?.points ?? [];
  const subtitle = shown.length
    ? `Since ${dayText(shown[0].date)} · ${shown.length} ${shown.length === 1 ? "weigh-in" : "weigh-ins"}`
    : "Bodyweight, records and history";

  return (
    <div className="page progress-page">
      <div className="dash-header">
        <div><h1 className="dash-title">Progress</h1><p className="dash-subtitle">{subtitle}</p></div>
        <div className="seg" role="group" aria-label="Range">
          {RANGES.map(r => <button key={r.w} className={weeks === r.w ? "on" : ""} aria-pressed={weeks === r.w} onClick={() => setWeeks(r.w)}>{r.l}</button>)}
        </div>
      </div>
      {sys.error && <p className="form-error">{sys.error}</p>}
      {bw && <div className="section"><BodyweightCard v={bw} unit={me.weightUnit} onChanged={() => void sys.reload()} /></div>}
      {/* The System's stats moved here from its Home in R3 (SPEC §14 puts them on Progress). */}
      <SystemStats />
      <Records best={data?.lifting.best} tz={tz} />
      <History data={sys.data} />
      <div className="tabs">
        <button className={`tab ${tab === "lifting" ? "active" : ""}`} onClick={() => setTab("lifting")}>Lifting</button>
        <button className={`tab ${tab === "cardio" ? "active" : ""}`} onClick={() => setTab("cardio")}>Cardio</button>
      </div>
      {error && <p className="form-error">{error}</p>}
      {!data ? !error && <div className="loading">Loading…</div> : tab === "lifting" ? <Lifting d={data} /> : <Cardio d={data} />}
    </div>
  );
}

/** Best e1RM per exercise, all time (warm-ups never count); "New" for one set in the last 7 days. */
function Records({ best, tz }: { best: BestLift[] | undefined; tz: string }) {
  const { me } = useMe();
  const u = me.weightUnit;
  const hid = useId();
  const [all, setAll] = useState(false);
  if (!best) return null;
  const today = localDay(new Date().toISOString(), tz);
  const rows = all ? best : best.slice(0, RECORDS_SHOWN);
  return (
    <section className="section" aria-labelledby={hid}>
      <div className="section-header">
        <h2 className="section-title" id={hid}>Records</h2>
        <span className="row-sub">Best e1RM, {u}</span>
      </div>
      {best.length === 0 ? <p className="sys-muted">Log some weighted sets to see your records.</p> : (
        <ul className="list">
          {rows.map(b => {
            const day = localDay(b.date, tz);
            const isNew = day >= addDays(today, -6);
            return (
              <li key={b.exerciseId}>
                <Link href={`/exercises/${b.exerciseId}`} className="list-row">
                  <div>
                    <div className="list-title">{b.name}{isNew && <span className="new-badge">New</span>}</div>
                    <div className="list-sub">{fmtWeight(b.weightKg, u)} {u} × {b.reps} · {dayShort(day)}</div>
                  </div>
                  <div className={`list-val ${isNew ? "earned" : ""}`}>{kgText(b.e1rmKg, u)}</div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {best.length > RECORDS_SHOWN && (
        <button type="button" className="view-all-link" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${best.length}`}</button>
      )}
    </section>
  );
}

/** The latest workout days with the XP each earned (SPEC §14); the full list is the History page. */
function History({ data }: { data: SystemProgress | undefined }) {
  const { me } = useMe();
  const hid = useId();
  if (!data) return null;
  return (
    <section className="section" aria-labelledby={hid}>
      <div className="section-header">
        <h2 className="section-title" id={hid}>History</h2>
        <Link href="/history" className="view-all-link">View all</Link>
      </div>
      {data.history.length === 0 ? <p className="sys-muted">No workouts yet.</p> : (
        <ul className="list">
          {data.history.map(d => {
            const t = historyText(d, me.distanceUnit);
            return (
              <li key={d.day}>
                <Link href={`/session/${d.sessions[0].id}`} className="list-row">
                  <div><div className="list-title">{t.title}</div><div className="list-sub">{t.sub}</div></div>
                  {d.xp != null && <div className={`list-val ${d.xp > 0 ? "earned" : "list-val-none"}`}>{d.xp > 0 ? signedXp(d.xp) : "0"}<small>XP</small></div>}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Lifting({ d }: { d: Data }) {
  const { me } = useMe();
  const u = me.weightUnit;
  const [metric, setMetric] = useState<"volume" | "sets">("volume");
  const points = d.lifting.weekly.map(w => ({ x: w.week, y: metric === "volume" ? kgTo(w.volumeKg, u) : w.sets }));
  const rows = MUSCLES.map(m => ({ ...m, perWeek: (d.lifting.muscles[m.id] ?? 0) / d.weeks })).sort((a, b) => b.perWeek - a.perWeek);
  const max = Math.max(1, ...rows.map(r => r.perWeek));
  const trained = rows.some(r => r.perWeek > 0);

  return (
    <>
      <div className="card section">
        <div className="card-header">
          <span className="card-title">Weekly {metric}</span>
          <div className="chip-wrap">
            <button className={`filter-chip ${metric === "volume" ? "active" : ""}`} onClick={() => setMetric("volume")}>Volume</button>
            <button className={`filter-chip ${metric === "sets" ? "active" : ""}`} onClick={() => setMetric("sets")}>Sets</button>
          </div>
        </div>
        <Chart kind="bar" points={points} fmt={compact}
          label={p => `${weekOf(p.x)} · ${Math.round(p.y).toLocaleString()} ${metric === "volume" ? u : "sets"}`} />
      </div>

      <div className="grid-2 section">
        <div className="card">
          <div className="card-header"><span className="card-title">Sets per muscle</span><span className="row-sub">avg per week</span></div>
          {!trained ? <p className="text-muted" style={{ fontSize: 13 }}>No lifting in this range.</p> : (
            <div className="bars">
              {rows.map(r => (
                <div key={r.id} className="bar-row">
                  <span className="bar-label">{r.label}</span>
                  <span className="bar-track"><i style={{ width: `${(r.perWeek / max) * 100}%` }} /></span>
                  <b className="bar-val">{Math.round(r.perWeek * 10) / 10}</b>
                </div>
              ))}
            </div>
          )}
          <p className="form-hint" style={{ marginTop: 10 }}>Secondary muscles count as half a set. Warm-ups aren&apos;t counted.</p>
        </div>
        <div className="card">
          <div className="card-header"><span className="card-title">Muscles · last 7 days</span><span className="row-sub">sets</span></div>
          <MuscleHeatmap data={d.heatmap} />
        </div>
      </div>

    </>
  );
}

function Cardio({ d }: { d: Data }) {
  const { me } = useMe();
  const du = me.distanceUnit;
  const [metric, setMetric] = useState<"distance" | "time">("distance");
  const [sel, setSel] = useState<number | null>(null);
  const acts = d.cardio.activities;
  const a = acts.find(x => x.id === sel) ?? acts[0];
  const weekly = d.cardio.weekly.map(w => ({ x: w.week, y: metric === "distance" ? mTo(w.distanceM, du) : w.durationS / 60 }));
  const pace = (a?.points ?? []).map(p => ({ x: p.date, y: paceSecPer(p.distanceM, p.durationS, du) ?? 0 }));

  if (!acts.length) {
    return <div className="empty-state"><div className="empty-state-title">No cardio yet</div><div className="empty-state-desc">Log a run, ride or row and your trends show up here.</div></div>;
  }

  const total = d.cardio.weekly.reduce((t, w) => ({ s: t.s + w.durationS, m: t.m + w.distanceM, n: t.n + w.sessions }), { s: 0, m: 0, n: 0 });
  const weeksShown = Math.max(1, d.cardio.weekly.length);

  return (
    <>
      <div className="stats-grid section">
        <Best label="Sessions" value={String(total.n)} sub={`${Math.round((total.n / weeksShown) * 10) / 10} a week`} />
        <Best label="Time" value={fmtDuration(total.s, { long: true })} sub={`${fmtDuration(total.s / weeksShown, { long: true })} a week`} />
        <Best label="Distance" value={`${fmtDistance(total.m, du)} ${du}`} sub={`${fmtDistance(total.m / weeksShown, du)} ${du} a week`} />
      </div>
      <div className="card section">
        <div className="card-header">
          <span className="card-title">Weekly {metric}</span>
          <div className="chip-wrap">
            <button className={`filter-chip ${metric === "distance" ? "active" : ""}`} onClick={() => setMetric("distance")}>Distance</button>
            <button className={`filter-chip ${metric === "time" ? "active" : ""}`} onClick={() => setMetric("time")}>Time</button>
          </div>
        </div>
        <Chart kind="bar" color="var(--arcane)" points={weekly}
          fmt={v => (metric === "distance" ? String(Math.round(v * 10) / 10) : `${Math.round(v)}m`)}
          label={p => `${weekOf(p.x)} · ${metric === "distance" ? `${Math.round(p.y * 100) / 100} ${du}` : fmtDuration(p.y * 60, { long: true })}`} />
      </div>

      <div className="chip-scroll section" style={{ marginBottom: 14 }}>
        {acts.map(x => <button key={x.id} className={`filter-chip ${a?.id === x.id ? "active" : ""}`} onClick={() => setSel(x.id)}>{x.name} · {x.count}</button>)}
      </div>

      {a && a.hasDistance && (
        <div className="card section">
          <div className="card-header"><span className="card-title">{a.name} pace</span><span className="row-sub">lower is faster</span></div>
          <Chart points={pace} color="var(--arcane)" fmt={v => fmtDuration(v)}
            label={p => `${fmtDate(p.x)} · ${fmtPace(p.y, du)}`} />
        </div>
      )}

      {a && (
        <div className="card section">
          <div className="card-header"><span className="card-title">{a.name} best efforts</span><span className="row-sub">all time</span></div>
          <div className="stats-grid">
            {a.longestDistance && <Best label="Longest distance" value={`${fmtDistance(a.longestDistance.distanceM, du)} ${du}`} sub={fmtDate(a.longestDistance.date)} />}
            {a.longestTime && <Best label="Longest time" value={fmtDuration(a.longestTime.durationS, { long: true })} sub={fmtDate(a.longestTime.date)} />}
            {a.fastest && <Best label="Fastest pace" value={fmtPace(paceSecPer(a.fastest.distanceM, a.fastest.durationS, du), du)} sub={`${fmtDistance(a.fastest.distanceM, du)} ${du} · ${fmtDate(a.fastest.date)}`} />}
            {a.efforts.map(e => <Best key={e.label} label={e.label} value={fmtDuration(e.timeS)} sub={`${fmtDate(e.date)}${e.fromGps ? "" : " · est."}`} />)}
          </div>
          {a.efforts.length > 0 && <p className="form-hint" style={{ marginTop: 10 }}>Times come from the fastest stretch of a GPS track. Ones marked est. had no track, so they use that session&apos;s average pace.</p>}
        </div>
      )}
    </>
  );
}

function Best({ label, value, sub }: { label: string; value: string; sub: string }) {
  return <div className="stat-card"><div className="stat-card-label">{label}</div><div className="stat-card-value sm">{value}</div><div className="stat-card-sub">{sub}</div></div>;
}
