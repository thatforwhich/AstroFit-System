"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { api, useApi } from "@/lib/client";
import { dayText, signedXp } from "@/lib/system/display";
import { RULES, rankName, type DailyPart } from "@/lib/system/rules";
import type { View } from "../system/ui";

// The System's settings (SPEC §2 config), on the Settings page since R3: on/off, start date, time
// zone, weekly target, which exercises count for the daily quest, the Obsidian weighted set and
// declared pauses. Every change is a PUT /api/system/config, which answers with the new view.

type Exercise = { id: number; displayName: string };

const PARTS: { part: DailyPart; label: string }[] = [
  { part: "pushup", label: "Push-ups" }, { part: "situp", label: "Sit-ups" }, { part: "squat", label: "Squats" }, { part: "plank", label: "Plank" },
];
const { min: MIN_TARGET, max: MAX_TARGET, default: DEFAULT_TARGET } = RULES.weeklyTarget;
const TARGETS = Array.from({ length: MAX_TARGET - MIN_TARGET + 1 }, (_, i) => MIN_TARGET + i);

function OnOff({ on, label, disabled, onChange }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <button type="button" className={on ? "on" : ""} aria-pressed={on} disabled={disabled} onClick={() => !on && onChange(true)}>On</button>
      <button type="button" className={on ? "" : "on"} aria-pressed={!on} disabled={disabled} onClick={() => on && onChange(false)}>Off</button>
    </div>
  );
}

export default function SystemSettings() {
  const hid = useId();
  const { data, error, setData } = useApi<View>("/api/system");
  const { data: exercises } = useApi<Exercise[]>(data?.configured ? "/api/exercises" : null);
  const browserTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [start, setStart] = useState<string | null>(null);
  const [pause, setPause] = useState({ start: "", end: "" });

  async function save(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setErr("");
    try {
      setData(await api<View>("/api/system/config", { method: "PUT", body }));
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const head = <h2 className="card-title" id={hid} style={{ marginBottom: 6 }}>The System</h2>;
  if (error) return <section className="card section" aria-labelledby={hid}>{head}<p className="form-error">{error}</p></section>;
  if (!data) return <section className="card section" aria-labelledby={hid}>{head}<p className="settings-hint">Loading…</p></section>;
  if (!data.configured) {
    return (
      <section id="system" className="card section" aria-labelledby={hid}>
        {head}
        <div className="settings-row">
          <div><div className="settings-label">Not set up</div><div className="settings-hint">Quests, XP, levels and ranks from what you log.</div></div>
          <Link href="/system" className="btn-secondary btn-sm">Set up</Link>
        </div>
      </section>
    );
  }

  const c = data.config;
  const startValue = start ?? c.startDate;
  const options = (exercises ?? []).map(x => <option key={x.id} value={x.id}>{x.displayName}</option>);

  return (
    <section id="system" className="card section" aria-labelledby={hid}>
      {head}
      <div className="settings-row">
        <div>
          <div className="settings-label">On</div>
          <div className="settings-hint">
            {c.enabled ? "Quests, XP, levels and ranks." : "Off: no quests and no penalties. Back on, it judges every day since the start date again."}
          </div>
        </div>
        <OnOff label="The System" on={c.enabled} disabled={busy} onChange={on => save({ enabled: on })} />
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-label">Start date</div>
          <div className="settings-hint">Days before it never give XP or penalties. Changing it recomputes everything.</div>
        </div>
        <div className="sys-set-control">
          <input type="date" className="form-input" aria-label="Start date" value={startValue} onChange={e => setStart(e.target.value)} />
          {start != null && start !== c.startDate && (
            <button type="button" className="btn-secondary btn-sm" disabled={busy || !start} onClick={async () => { if (await save({ startDate: start })) setStart(null); }}>Save</button>
          )}
        </div>
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-label">Time zone</div>
          <div className="settings-hint">{c.tz}. Days and weeks turn over at midnight here.</div>
        </div>
        {browserTz !== c.tz
          ? <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => save({ tz: browserTz })}>Use {browserTz}</button>
          : <span className="settings-hint">This device</span>}
      </div>

      <div className="settings-row">
        <div>
          <div className="settings-label">Weekly target</div>
          <div className="settings-hint">Workouts a week. Each one short: {signedXp(RULES.penalty.weekShortXp)} XP at the end of Sunday.</div>
        </div>
        <select className="form-select sys-set-select" aria-label="Weekly target" value={c.weeklyTarget} disabled={busy}
          onChange={e => save({ weeklyTarget: Number(e.target.value) })}>
          {TARGETS.map(n => <option key={n} value={n}>{n}{n === DEFAULT_TARGET ? " (default)" : ""}</option>)}
        </select>
      </div>

      <h3 className="sys-set-sub">Daily quest exercises</h3>
      <p className="settings-hint">Sets of these count toward the daily quest. The quick log writes to the first one.</p>
      {PARTS.map(({ part, label }) => (
        <div key={part} className="settings-row">
          <div className="settings-label">{label}</div>
          <select className="form-select sys-set-select" aria-label={`${label}: exercise`} value={c.dailyMap[part]?.[0] ?? ""} disabled={busy}
            onChange={e => save({ dailyMap: { [part]: e.target.value ? [Number(e.target.value)] : null } })}>
            <option value="">Default: {data.mapping[part].map(m => m.name).join(", ") || "none found"}</option>
            {options}
          </select>
        </div>
      ))}
      <div className="settings-row">
        <div>
          <div className="settings-label">{rankName("S")} weighted set</div>
          <div className="settings-hint">At {rankName("S")}, the daily quest adds one weighted set of this.</div>
        </div>
        <select className="form-select sys-set-select" aria-label={`${rankName("S")} weighted set: exercise`} value={c.weightedVariant[0] ?? ""} disabled={busy}
          onChange={e => save({ weightedVariant: e.target.value ? [Number(e.target.value)] : null })}>
          <option value="">Default: any daily exercise</option>
          {options}
        </select>
      </div>

      <h3 className="sys-set-sub">Pauses</h3>
      <p className="settings-hint">
        Exams, illness, travel: declare it ahead. Paused days give no XP, penalties or decay. At most {RULES.pause.maxDaysPerQuarter} days a quarter.
      </p>
      {c.pauses.length > 0 && (
        <ul className="sys-set-pauses">
          {c.pauses.map(p => (
            <li key={p.start} className="settings-row">
              <span>{p.start === p.end ? dayText(p.start) : `${dayText(p.start)} to ${dayText(p.end)}`}{p.start.slice(0, 4) !== data.today.slice(0, 4) ? ` ${p.start.slice(0, 4)}` : ""}</span>
              {p.start > data.today
                ? <button type="button" className="btn-ghost btn-sm" disabled={busy} onClick={() => save({ removePause: p.start })}>Remove</button>
                : <span className="settings-hint">{p.end < data.today ? "Over" : "Under way"}</span>}
            </li>
          ))}
        </ul>
      )}
      <form className="sys-set-pause" onSubmit={async e => { e.preventDefault(); if (await save({ addPause: pause })) setPause({ start: "", end: "" }); }}>
        <label className="form-group"><span className="form-label">From</span><input type="date" className="form-input" min={data.today} value={pause.start} onChange={e => setPause({ ...pause, start: e.target.value })} /></label>
        <label className="form-group"><span className="form-label">To</span><input type="date" className="form-input" min={pause.start || data.today} value={pause.end} onChange={e => setPause({ ...pause, end: e.target.value })} /></label>
        <button type="submit" className="btn-secondary" disabled={busy || !pause.start || !pause.end}>Declare pause</button>
      </form>

      {err && <p className="form-error" role="alert" style={{ marginTop: 12 }}>{err}</p>}
    </section>
  );
}
