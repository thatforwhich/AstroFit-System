"use client";

import { useEffect, useMemo, useState } from "react";
import { api, useApi } from "@/lib/client";
import { playSound } from "@/lib/sound";
import { RULES } from "@/lib/system/rules";
import type { systemView } from "@/lib/system/service";
import { isFanfareKind, SystemPopups } from "./Popups";

// The System: a status window over AstroFit's own history. Everything here is derived on the
// server (lib/system/service.ts); this page only shows it and sends config and quick-log requests.

type View = ReturnType<typeof systemView>;
type Ready = Extract<View, { configured: true }>;
type Part = "pushup" | "situp" | "squat" | "plank";

const PARTS: { id: Part; label: string; unit: string }[] = [
  { id: "pushup", label: "Push-ups", unit: "" },
  { id: "situp", label: "Sit-ups", unit: "" },
  { id: "squat", label: "Squats", unit: "" },
  { id: "plank", label: "Plank", unit: "s" },
];

const WEEKLY_LABELS: Record<string, string> = {
  attendance: "Full attendance",
  seven_for_seven: "Seven for seven",
  know_your_body: "Know your body",
  wildcard: "Wildcard",
  clean_sweep: "Clean sweep",
};

const WILDCARD_LABELS: Record<string, string> = {
  record: "Set a new record",
  volume: "+10% working sets vs. your 4-week average",
  rpe: "Log RPE on every set",
  extra: "One workout more than your weekly target",
};

const STAT_HINTS: Record<string, string> = {
  STR: "Relative strength", VIT: "Consistency", END: "Work capacity", INT: "Training smarts", SEN: "Self-awareness",
};

// A full bar is earned and lights up gold (`is-full`); the XP bar is the big one.
function Bar({ value, max, tone = "blue" }: { value: number; max: number; tone?: "blue" | "red" | "xp" }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <div className={`sys-bar sys-bar-${tone}${pct >= 100 ? " is-full" : ""}`}><div style={{ width: `${pct}%` }} /></div>;
}

// `id` and `headId` are link targets: /system#daily (Train sheet) and /system#quests (Quests tab).
function Window({ title, tone, children, right, id, headId }: { title: string; tone?: "red" | "gold"; children: React.ReactNode; right?: React.ReactNode; id?: string; headId?: string }) {
  return (
    <section id={id} className={`sys-window ${tone ? `sys-window-${tone}` : ""}`}>
      <header id={headId} className="sys-window-head"><span>{title}</span>{right}</header>
      {children}
    </section>
  );
}

function fmtAmount(n: number, part: Part) {
  return part === "plank" ? `${n}s` : String(n);
}

export default function SystemPage() {
  const [offset, setOffset] = useState(0);
  const { data, error, reload, setData } = useApi<View>(`/api/system?offset=${offset}`);
  const [err, setErr] = useState("");

  async function send(url: string, method: string, body: unknown) {
    setErr("");
    try { setData(await api<View>(url, { method, body })); }
    catch (e) { setErr((e as Error).message); }
  }

  // A quick-log that clears the daily quest tolls, unless a level-up window (louder) comes with it.
  async function quickLog(b: Record<Part, number>) {
    setErr("");
    const before = data?.configured ? data.daily.status : null;
    try {
      const v = await api<View>("/api/system/quick-log", { method: "POST", body: b });
      setData(v);
      if (v.configured && before !== "cleared" && v.daily.status === "cleared" && !v.popups.some(p => isFanfareKind(p.kind))) playSound("quest");
    } catch (e) { setErr((e as Error).message); }
  }

  if (error) return <div className="page"><div className="sys-error">{error}</div></div>;
  if (!data) return <div className="loading">Loading…</div>;
  if (!data.configured || !data.config.enabled) {
    return <Awaken data={data} onSubmit={b => send("/api/system/config", "PUT", b)} err={err} />;
  }

  return (
    <div className="page sys-page">
      <SystemPopups popups={data.popups} onDone={reload} />

      {err && <div className="sys-error">{err}</div>}

      <Status data={data} />
      {data.decay.warning && (
        <Window title="Warning" tone="red">
          <p className="sys-line">{data.decay.inactiveDays} inactive days. Rank decays every 14. Clear any quest to reset the count.</p>
        </Window>
      )}
      {data.paused && <Window title="Paused"><p className="sys-line">Today is a declared pause. No XP, penalties or decay.</p></Window>}
      {data.penalty && <Penalty data={data} />}
      <Daily data={data} onLog={quickLog} />
      <Workout data={data} />
      <Weekly data={data} />
      <Trials data={data} />
      <Ledger data={data} offset={offset} setOffset={setOffset} />
      <Config data={data} onSave={b => send("/api/system/config", "PUT", b)} />
    </div>
  );
}

function Awaken({ data, onSubmit, err }: { data: View; onSubmit: (b: unknown) => void; err: string }) {
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const [start, setStart] = useState(data.configured ? data.config.startDate : "");
  return (
    <div className="page page-narrow sys-page">
      <Window title="System">
        <div className="sys-awaken">
          <div className="sys-popup-tag">The System</div>
          <p className="sys-line">A player candidate has been detected.</p>
          <p className="sys-muted">
            The System reads what you log here and turns it into daily and weekly quests, XP, levels and ranks.
            Missing quests has consequences. Days before your start date never give XP.
          </p>
          <label className="sys-field">
            <span>Start date</span>
            <input type="date" value={start} onChange={e => setStart(e.target.value)} placeholder="Today" />
          </label>
          <div className="sys-muted">Time zone: {tz}</div>
          {err && <div className="sys-error">{err}</div>}
          <button className="sys-btn" onClick={() => onSubmit({ enabled: true, tz, ...(start ? { startDate: start } : {}) })}>Accept</button>
        </div>
      </Window>
    </div>
  );
}

function Status({ data }: { data: Ready }) {
  const s = data.state;
  const span = s.nextLevelXp - s.levelStartXp;
  return (
    <Window title="Status" right={<span className="sys-muted">{data.today}</span>}>
      <div className="sys-status">
        <div className="sys-level"><span className="sys-label">Level</span><b>{s.level}</b></div>
        <div className={`sys-rank sys-rank-${s.rank}`}><span className="sys-label">Rank</span><b>{s.rank}</b></div>
        <div className={`sys-streak${s.streak > 0 ? " is-lit" : ""}`}><span className="sys-label">Streak</span><b>{s.streak}</b></div>
      </div>
      <div className="sys-xp">
        <Bar value={s.xpIntoLevel} max={span} tone="xp" />
        <div className="sys-xp-text"><span><b>{s.xpIntoLevel.toLocaleString()}</b> / {span.toLocaleString()} XP</span><span>{s.totalXp.toLocaleString()} total</span></div>
      </div>
      <div className="sys-stats">
        {Object.entries(data.stats).map(([k, v]) => (
          <div key={k} className="sys-stat" title={STAT_HINTS[k]}>
            <span className="sys-stat-name">{k}</span>
            <Bar value={v} max={100} />
            <span className="sys-stat-val">{v}</span>
          </div>
        ))}
      </div>
    </Window>
  );
}

function Penalty({ data }: { data: Ready }) {
  const p = data.penalty!;
  return (
    <Window id="quests" title="Penalty quest" tone={p.status === "cleared" ? "gold" : "red"} right={<span className={`sys-chip ${p.status === "cleared" ? "sys-chip-ok" : "sys-chip-red"}`}>{p.status === "cleared" ? "Cleared" : "Active"}</span>}>
      <p className="sys-line">Yesterday&apos;s daily ({p.missedDay}) was not cleared. Finish this by midnight or lose XP and your streak.</p>
      <div className="sys-quest-rows">
        {PARTS.map(({ id, label }) => (
          <div key={id} className="sys-quest-row">
            <span>{label}</span>
            <Bar value={p.totals[id]} max={p.targets[id]} tone="red" />
            <span className="sys-num">{fmtAmount(p.totals[id], id)} / {fmtAmount(p.targets[id], id)}</span>
          </div>
        ))}
      </div>
    </Window>
  );
}

function Daily({ data, onLog }: { data: Ready; onLog: (b: Record<Part, number>) => Promise<void> }) {
  const d = data.daily;
  const [form, setForm] = useState<Record<Part, string>>({ pushup: "", situp: "", squat: "", plank: "" });
  const [busy, setBusy] = useState(false);
  const left = data.quickLog;
  useEffect(() => {
    setForm({ pushup: String(left.pushup), situp: String(left.situp), squat: String(left.squat), plank: String(left.plank) });
  }, [left.pushup, left.situp, left.squat, left.plank]);
  const nothingLeft = PARTS.every(p => left[p.id] === 0);
  const statusText: Record<string, string> = {
    cleared: "Cleared", open: "In progress", missed: "Failed", paused: "Paused", not_started: "Not started", disabled: "Off",
  };

  async function log() {
    setBusy(true);
    const body = {} as Record<Part, number>;
    for (const p of PARTS) body[p.id] = Math.max(0, Math.round(Number(form[p.id]) || 0));
    await onLog(body);
    setBusy(false);
  }

  return (
    <Window id="daily" headId={data.penalty ? undefined : "quests"} tone={d.status === "cleared" ? "gold" : undefined} title="Daily quest: body conditioning" right={<span className={`sys-chip ${d.status === "cleared" ? "sys-chip-ok" : ""}`}>{statusText[d.status] ?? d.status}</span>}>
      <div className="sys-quest-rows">
        {PARTS.map(({ id, label }) => (
          <div key={id} className="sys-quest-row">
            <span>{label}</span>
            <Bar value={d.totals[id]} max={d.targets[id]} />
            <span className="sys-num">{fmtAmount(d.totals[id], id)} / {fmtAmount(d.targets[id], id)}</span>
          </div>
        ))}
        {d.targets.weightedVariant && <div className="sys-muted">Rank S: plus one weighted set of a daily exercise.</div>}
      </div>
      <div className="sys-muted">Reward: 100 XP · weigh-in today: +10 XP</div>
      {d.status !== "paused" && d.status !== "not_started" && (
        <div className="sys-quicklog">
          <div className="sys-quicklog-fields">
            {PARTS.map(({ id, label, unit }) => (
              <label key={id} className="sys-field">
                <span>{label}{unit ? ` (${unit})` : ""}</span>
                <input inputMode="numeric" value={form[id]} onChange={e => setForm({ ...form, [id]: e.target.value })} />
              </label>
            ))}
          </div>
          <button className="sys-btn" disabled={busy || (nothingLeft && PARTS.every(p => !Number(form[p.id])))} onClick={log}>
            {busy ? "Logging…" : "Log daily quest"}
          </button>
        </div>
      )}
    </Window>
  );
}

// SPEC §4: today's workout, from finished sessions only.
function Workout({ data }: { data: Ready }) {
  const w = data.workout;
  if (!w) return null;
  const r = RULES.workout;
  const momentum = RULES.momentum;
  const chip = w.counts ? "Counted" : data.paused ? "Paused" : "Open";
  return (
    <Window title="Workout quest" tone={w.counts ? "gold" : undefined} right={<span className={`sys-chip ${w.counts ? "sys-chip-ok" : ""}`}>{chip}</span>}>
      <div className="sys-quest-rows">
        <div className="sys-quest-row">
          <span>Loaded sets</span>
          <Bar value={w.loadedSets} max={w.minLoadedSets} />
          <span className="sys-num">{w.loadedSets} / {w.minLoadedSets}</span>
        </div>
        <div className="sys-quest-row">
          <span>Momentum</span>
          <Bar value={w.momentum - 1} max={momentum.bonus} />
          <span className="sys-num">×{w.momentum.toFixed(2)}</span>
        </div>
      </div>
      <div className="sys-muted">{w.recentWorkouts} workout{w.recentWorkouts === 1 ? "" : "s"} in the last {momentum.days} days.</div>
      <div className="sys-quest-row sys-plan-row">
        <span>Workout XP today</span>
        <span className="sys-num">{w.xp > 0 ? `+${w.xp}` : 0} XP</span>
      </div>
      <div className="sys-muted">A workout counts at {w.minLoadedSets} working sets with weight. XP is banked when you finish it.</div>
      <div className="sys-muted">
        Show up {r.showUp} · effort up to {r.effort.max} · loadout complete {r.loadout}, all × momentum · beat last time +{r.beatLastTime} each · new record +{r.record} each
      </div>
    </Window>
  );
}

function Weekly({ data }: { data: Ready }) {
  const w = data.week;
  if (!w) return null;
  const short = Math.max(0, w.target - w.workouts);
  return (
    <Window title={`Weekly quests · week ${w.isoWeek}`}>
      <div className="sys-quest-rows">
        <div className="sys-quest-row">
          <span>Workouts</span>
          <Bar value={w.workouts} max={w.target} />
          <span className="sys-num">{w.workouts} / {w.target}</span>
        </div>
      </div>
      {w.shortfallExempt
        ? <div className="sys-muted">No shortfall penalty this week.</div>
        : short > 0 && <div className="sys-muted">Short {short}. −{short * Math.abs(RULES.penalty.weekShortXp)} XP at the end of Sunday.</div>}
      {w.quests.map(q => (
        <div key={q.quest} className={`sys-quest-row sys-plan-row ${q.available ? "" : "sys-dim"}`}>
          <span>
            {WEEKLY_LABELS[q.quest] ?? q.quest}
            {q.quest === "wildcard" && <span className="sys-muted"> · {WILDCARD_LABELS[w.wildcard]}</span>}
          </span>
          <span className={`sys-chip ${q.clearedOn ? "sys-chip-ok" : ""}`}>{q.clearedOn ? "Cleared" : q.available ? `${q.xp} XP` : "n/a"}</span>
        </div>
      ))}
    </Window>
  );
}

function Trials({ data }: { data: Ready }) {
  return (
    <Window title="Rank trials">
      {data.trials.map(t => (
        <div key={t.rank} className={`sys-quest-row sys-plan-row ${t.status === "locked" ? "sys-dim" : ""}`}>
          <span><b className={`sys-rank-inline sys-rank-${t.rank}`}>{t.rank}</b> {t.status === "locked" ? `Level ${t.level}` : t.text}</span>
          <span className={`sys-chip ${t.status === "cleared" ? "sys-chip-ok" : ""}`}>
            {t.status === "cleared" ? `Cleared ${t.clearedOn}` : t.status === "open" ? "Open" : "Locked"}
          </span>
        </div>
      ))}
      {data.decay.tiers > 0 && (
        <div className="sys-muted">
          Decay: −{data.decay.tiers} tier(s). Comeback: {RULES.decay.comebackDailies} dailies + {RULES.decay.comebackWorkouts} workouts within {RULES.decay.comebackDays} days.
        </div>
      )}
    </Window>
  );
}

function Ledger({ data, offset, setOffset }: { data: Ready; offset: number; setOffset: (n: number) => void }) {
  const l = data.ledger;
  return (
    <Window title="Log" right={<span className="sys-muted">{l.total} entries</span>}>
      {!l.entries.length && <div className="sys-muted">Nothing yet.</div>}
      <ul className="sys-ledger">
        {l.entries.map(e => (
          <li key={`${e.key}:${e.kind}`}>
            <span className="sys-ledger-day">{e.day}</span>
            <span className="sys-ledger-reason">{e.reason}</span>
            <span className={`sys-ledger-xp ${e.xp > 0 ? "pos" : e.xp < 0 ? "neg" : ""}`}>{e.xp > 0 ? `+${e.xp}` : e.xp < 0 ? e.xp : ""}</span>
          </li>
        ))}
      </ul>
      {l.total > 50 && (
        <div className="sys-pager">
          <button className="sys-btn sys-btn-ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Newer</button>
          <button className="sys-btn sys-btn-ghost" disabled={offset + 50 >= l.total} onClick={() => setOffset(offset + 50)}>Older</button>
        </div>
      )}
    </Window>
  );
}

type Exercise = { id: number; displayName: string };

const { min: MIN_TARGET, max: MAX_TARGET, default: DEFAULT_TARGET } = RULES.weeklyTarget;
const TARGETS = Array.from({ length: MAX_TARGET - MIN_TARGET + 1 }, (_, i) => MIN_TARGET + i);

function Config({ data, onSave }: { data: Ready; onSave: (b: unknown) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { data: exercises } = useApi<Exercise[]>(open ? "/api/exercises" : null);
  const [pause, setPause] = useState({ start: "", end: "" });
  const browserTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const c = data.config;

  return (
    <Window title="System settings" right={<button className="sys-btn sys-btn-ghost sys-btn-sm" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button>}>
      {open && (
        <div className="sys-config">
          <div className="sys-quest-row sys-plan-row">
            <span>Start date: <b>{c.startDate}</b> · Time zone: <b>{c.tz}</b></span>
            {browserTz !== c.tz && <button className="sys-btn sys-btn-ghost sys-btn-sm" onClick={() => onSave({ tz: browserTz })}>Use {browserTz}</button>}
          </div>

          <div className="sys-subhead">Weekly target</div>
          <label className="sys-field sys-field-row">
            <span>Workouts a week</span>
            <select value={c.weeklyTarget} onChange={e => onSave({ weeklyTarget: Number(e.target.value) })}>
              {TARGETS.map(n => <option key={n} value={n}>{n}{n === DEFAULT_TARGET ? " (default)" : ""}</option>)}
            </select>
          </label>
          <div className="sys-muted">
            Each workout short costs {Math.abs(RULES.penalty.weekShortXp)} XP at the end of Sunday. Every week since your start date is judged against it.
          </div>

          <div className="sys-subhead">Daily quest exercises</div>
          {PARTS.map(({ id, label }) => (
            <label key={id} className="sys-field sys-field-row">
              <span>{label}</span>
              <select
                value={c.dailyMap[id]?.[0] ?? ""}
                onChange={e => onSave({ dailyMap: { [id]: e.target.value ? [Number(e.target.value)] : null } })}
              >
                <option value="">Default ({data.mapping[id].map(m => m.name).join(", ") || "none found"})</option>
                {(exercises ?? []).map(x => <option key={x.id} value={x.id}>{x.displayName}</option>)}
              </select>
            </label>
          ))}

          <div className="sys-subhead">Pauses (declared ahead, max 14 days a quarter)</div>
          {c.pauses.map(p => (
            <div key={p.start} className="sys-quest-row sys-plan-row">
              <span>{p.start} → {p.end}</span>
              {p.start > data.today && <button className="sys-btn sys-btn-ghost sys-btn-sm" onClick={() => onSave({ removePause: p.start })}>Remove</button>}
            </div>
          ))}
          <div className="sys-quicklog-fields">
            <label className="sys-field"><span>From</span><input type="date" value={pause.start} onChange={e => setPause({ ...pause, start: e.target.value })} /></label>
            <label className="sys-field"><span>To</span><input type="date" value={pause.end} onChange={e => setPause({ ...pause, end: e.target.value })} /></label>
          </div>
          <button className="sys-btn sys-btn-ghost" disabled={!pause.start || !pause.end}
            onClick={async () => { await onSave({ addPause: pause }); setPause({ start: "", end: "" }); }}>Declare pause</button>

          <div className="sys-subhead">Danger zone</div>
          <button className="sys-btn sys-btn-ghost" onClick={() => onSave({ enabled: false })}>Turn the System off</button>
        </div>
      )}
    </Window>
  );
}
