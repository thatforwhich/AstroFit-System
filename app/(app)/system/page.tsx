"use client";

import { useEffect, useMemo, useState } from "react";
import { api, useApi } from "@/lib/client";
import type { systemView } from "@/lib/system/service";
import type { LedgerEntry } from "@/lib/system/engine";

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
  extra: "One extra unplanned session",
};

const STAT_HINTS: Record<string, string> = {
  STR: "Relative strength", VIT: "Consistency", END: "Work capacity", INT: "Training smarts", SEN: "Self-awareness",
};

/** Headline for a popup window. Original wording only. */
function popupTitle(e: LedgerEntry) {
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

function popupBody(e: LedgerEntry) {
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

const isPenaltyKind = (k: string) => ["rank_down", "rank_decay", "decay_warning", "daily_missed", "penalty_failed", "plan_missed"].includes(k);

function Bar({ value, max, tone = "blue" }: { value: number; max: number; tone?: "blue" | "red" | "gold" }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return <div className={`sys-bar sys-bar-${tone}`}><div style={{ width: `${pct}%` }} /></div>;
}

function Window({ title, tone, children, right }: { title: string; tone?: "red" | "gold"; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className={`sys-window ${tone ? `sys-window-${tone}` : ""}`}>
      <header className="sys-window-head"><span>{title}</span>{right}</header>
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
  const [popupIdx, setPopupIdx] = useState(0);
  const [err, setErr] = useState("");

  async function send(url: string, method: string, body: unknown) {
    setErr("");
    try { setData(await api<View>(url, { method, body })); setPopupIdx(0); }
    catch (e) { setErr((e as Error).message); }
  }

  if (error) return <div className="page"><div className="sys-error">{error}</div></div>;
  if (!data) return <div className="loading">Loading…</div>;
  if (!data.configured || !data.config.enabled) {
    return <Awaken data={data} onSubmit={b => send("/api/system/config", "PUT", b)} err={err} />;
  }

  const popups = data.popups;
  const popup = popups[popupIdx];
  async function ack() {
    if (popupIdx + 1 < popups.length) return setPopupIdx(popupIdx + 1);
    // The last one: also clears older unseen ones beyond the popup limit.
    await api("/api/system/seen", { body: { keys: popups.map(p => p.key), all: true } }).catch(() => {});
    setPopupIdx(0);
    reload();
  }

  return (
    <div className="page sys-page">
      {popup && (
        <div className="sys-popup-backdrop">
          <div className={`sys-popup ${isPenaltyKind(popup.kind) ? "sys-popup-red" : ""}`} role="dialog" aria-modal="true">
            <div className="sys-popup-tag">[ SYSTEM ]</div>
            <div className="sys-popup-title">{popupTitle(popup)}</div>
            <p>{popupBody(popup)}</p>
            <div className="sys-popup-meta">{popup.day}{popups.length > 1 ? ` · ${popupIdx + 1}/${popups.length}` : ""}</div>
            <button className="sys-btn" onClick={ack}>Acknowledge</button>
          </div>
        </div>
      )}

      {err && <div className="sys-error">{err}</div>}

      <Status data={data} />
      {data.decay.warning && (
        <Window title="Warning" tone="red">
          <p className="sys-line">{data.decay.inactiveDays} inactive days. Rank decays every 14. Clear any quest to reset the count.</p>
        </Window>
      )}
      {data.paused && <Window title="Paused"><p className="sys-line">Today is a declared pause. No XP, penalties or decay.</p></Window>}
      {data.penalty && <Penalty data={data} />}
      <Daily data={data} onLog={b => send("/api/system/quick-log", "POST", b)} />
      <Plan data={data} />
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
          <div className="sys-popup-tag">[ SYSTEM ]</div>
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
        <div className="sys-level"><span className="sys-label">Streak</span><b>{s.streak}</b></div>
      </div>
      <div className="sys-xp">
        <Bar value={s.xpIntoLevel} max={span} tone="gold" />
        <div className="sys-xp-text"><span>XP {s.xpIntoLevel.toLocaleString()} / {span.toLocaleString()}</span><span>{s.totalXp.toLocaleString()} total</span></div>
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
    <Window title="Penalty quest" tone="red" right={<span className={`sys-chip ${p.status === "cleared" ? "sys-chip-ok" : "sys-chip-red"}`}>{p.status === "cleared" ? "Cleared" : "Active"}</span>}>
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
    <Window title="Daily quest: body conditioning" right={<span className={`sys-chip ${d.status === "cleared" ? "sys-chip-ok" : ""}`}>{statusText[d.status] ?? d.status}</span>}>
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

function Plan({ data }: { data: Ready }) {
  const items = [data.makeUp && { ...data.makeUp, label: "Make-up" }, data.plan && { ...data.plan, label: "Today" }].filter(Boolean) as
    (NonNullable<Ready["plan"]> & { label: string })[];
  if (!items.length) return null;
  return (
    <Window title="Training quest">
      {items.map(p => (
        <div key={p.day} className="sys-quest-row sys-plan-row">
          <span>{p.label}: <b>{p.routineName}</b>{p.label === "Make-up" ? ` (from ${p.day}, show-up XP only)` : ""}</span>
          <span className={`sys-chip ${p.status === "cleared" ? "sys-chip-ok" : p.status === "missed" ? "sys-chip-red" : ""}`}>
            {p.status === "cleared" ? "Cleared" : p.status === "missed" ? "Missed" : "Open"}
          </span>
        </div>
      ))}
      <div className="sys-muted">Show up 150 XP · full volume +50 · beat last time +25 each · new record +50 each</div>
    </Window>
  );
}

function Weekly({ data }: { data: Ready }) {
  const w = data.week;
  if (!w) return null;
  return (
    <Window title={`Weekly quests · week ${w.isoWeek}`}>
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
      {data.decay.tiers > 0 && <div className="sys-muted">Decay: −{data.decay.tiers} tier(s). Comeback: 5 dailies + 2 planned sessions within 7 days.</div>}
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
