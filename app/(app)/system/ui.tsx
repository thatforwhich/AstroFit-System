"use client";

import Link from "next/link";
import { useCallback, useId, useMemo, useState } from "react";
import Icon from "@/app/components/Icon";
import { api, useApi } from "@/lib/client";
import {
  dailyScroll, fmtCount, momentumScale, momentumView, shortfallNote, weeklyRows,
} from "@/lib/system/display";
import { DAILY_PARTS, RULES, STAT_NAMES, rankName, type DailyPart, type Rank, type StatName } from "@/lib/system/rules";
import { questClearedScroll, scrollsFor, type ScrollSpec, type SealKind } from "@/lib/system/scrolls";
import type { CheckinKind } from "@/lib/system/checkins";
import type { systemView } from "@/lib/system/service";

// The System's own pieces, shared by Home (/system), Quests (/quests) and the scrolls (Popups.tsx):
// forged windows, the medallion, the rank shield, the streak flame, bars, the momentum meter, the
// daily-quest scroll and its wax seal. Styles in the System block of app/globals.css. What they say
// comes from lib/system/display.ts and lib/system/scrolls.ts (pure, tested).

export type View = ReturnType<typeof systemView>;
export type Ready = Extract<View, { configured: true }>;
export type Amounts = Record<DailyPart, number>;

/** An id that is safe inside an SVG url(#…) reference. */
function useSvgId(prefix: string) {
  return prefix + useId().replace(/[^a-zA-Z0-9_-]/g, "");
}

/** The System's sentences, with "sit-ups" and amounts such as "−150 XP" or "90 s" kept on one line. */
export function Unbroken({ text }: { text: string }) {
  const parts = text.split(/(\p{L}+-\p{L}+|[−+]?\d[\d,.]*\s(?:XP|s|kg|lb)\b)/u);
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} className="nowrap">{p}</span> : p))}</>;
}

/** GET /api/system, the quick log, and the scrolls to show: unseen events plus "Quest cleared" after a quick log. */
export function useSystem() {
  const { data, error, reload, setData } = useApi<View>("/api/system");
  const [cleared, setCleared] = useState<ScrollSpec | null>(null);

  /** Logs daily-quest reps; an empty body logs everything that's left. Returns an error message or null. */
  const quickLog = useCallback(async (body: Partial<Amounts>): Promise<string | null> => {
    const before = data?.configured ? { daily: data.daily.status, penalty: data.penalty?.status ?? null } : null;
    try {
      const v = await api<View>("/api/system/quick-log", { method: "POST", body });
      setData(v);
      if (v.configured && before) {
        const penalty = before.penalty === "open" && v.penalty?.status === "cleared";
        if (penalty || (before.daily !== "cleared" && v.daily.status === "cleared")) {
          setCleared(questClearedScroll({ today: v.today, penalty, streak: v.state.streak }));
        }
      }
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }, [data, setData]);

  const scrolls = useMemo(() => {
    if (!data?.configured || !data.config.enabled) return [];
    const list = scrollsFor(data.popups, { today: data.today, level: data.state.level, xpToNext: data.state.xpToNext });
    return cleared ? [cleared, ...list] : list;
  }, [data, cleared]);

  const scrollsDone = useCallback(() => { setCleared(null); reload(); }, [reload]);

  /** Confirms today's check-in (SPEC §10a). Returns an error message or null. */
  const checkIn = useCallback(async (kind: CheckinKind): Promise<string | null> => {
    try {
      setData(await api<View>("/api/system/checkin", { method: "POST", body: { kind } }));
      return null;
    } catch (e) {
      reload();
      return (e as Error).message;
    }
  }, [setData, reload]);

  return { data, error, reload, setData, quickLog, checkIn, scrolls, scrollsDone };
}

// ── Frames ──────────────────────────────────────────────────────────────────

/** A forged System window: outer rule, inner rule with corner pieces, a title over a diamond divider. */
export function Window({ title, meta, gold, id, children }: {
  title: React.ReactNode; meta?: React.ReactNode; gold?: boolean; id?: string; children: React.ReactNode;
}) {
  const hid = useId();
  return (
    <section id={id} className={`sys-window${gold ? " sys-window-gold" : ""}`} aria-labelledby={hid}>
      <div className="sys-window-head">
        <h2 className="sys-window-title" id={hid}>{title}</h2>
        {meta != null && <span className="sys-window-meta">{meta}</span>}
      </div>
      {children}
    </section>
  );
}

/** Parchment between two rods. `threat`: an open penalty, breathing red. */
export function Scroll({ id, threat, labelledBy, children }: { id?: string; threat?: boolean; labelledBy?: string; children: React.ReactNode }) {
  return (
    <section id={id} className={`sys-scroll${threat ? " is-threat" : ""}`} aria-labelledby={labelledBy}>
      <div className="sys-scroll-rod" aria-hidden="true" />
      <div className="sys-scroll-sheet">{children}</div>
      <div className="sys-scroll-rod" aria-hidden="true" />
    </section>
  );
}

// The seal's wavy wax edge, inner rings and the emblem pressed into it, one per kind.
const SEAL_EDGE = "M59.9,32.0 L60.9,33.9 L61.2,35.8 L60.6,37.7 L59.2,39.3 L57.4,40.6 L55.9,41.9 L55.0,43.4 L54.7,45.1 L54.6,47.1 L54.2,49.0 L53.2,50.6 L51.6,51.6 L49.5,52.0 L47.6,52.3 L45.9,52.8 L44.7,53.9 L43.6,55.6 L42.6,57.5 L41.2,59.1 L39.5,59.9 L37.5,59.9 L35.6,59.2 L33.7,58.5 L32.0,58.3 L30.3,58.6 L28.4,59.4 L26.4,60.1 L24.4,60.2 L22.7,59.5 L21.3,57.9 L20.2,55.9 L19.2,54.2 L18.0,53.0 L16.3,52.4 L14.4,52.1 L12.4,51.6 L10.9,50.5 L10.0,48.9 L9.6,46.9 L9.6,45.0 L9.3,43.2 L8.4,41.8 L6.9,40.5 L5.2,39.2 L3.7,37.6 L3.0,35.8 L3.2,33.9 L4.1,32.0 L5.2,30.2 L5.9,28.6 L6.0,26.8 L5.6,24.9 L5.2,22.9 L5.3,21.0 L6.2,19.3 L7.9,18.1 L9.9,17.3 L11.8,16.5 L13.2,15.5 L14.0,14.0 L14.6,12.2 L15.3,10.2 L16.4,8.6 L18.0,7.7 L19.9,7.5 L21.9,7.6 L23.7,7.6 L25.3,7.1 L26.8,5.9 L28.4,4.3 L30.1,3.1 L32.0,2.5 L33.9,3.0 L35.7,4.2 L37.3,5.6 L38.8,6.7 L40.4,7.3 L42.2,7.3 L44.3,7.1 L46.2,7.4 L47.8,8.4 L48.9,10.0 L49.5,12.1 L50.0,14.0 L50.7,15.6 L52.0,16.6 L53.8,17.4 L55.8,18.2 L57.4,19.5 L58.3,21.1 L58.4,23.0 L58.0,25.0 L57.7,26.9 L57.9,28.6 L58.7,30.3 Z";
const SEAL_EMBLEM: Record<SealKind, React.ReactNode> = {
  ember: <path d="M32 19.5l3.4 9.1 9.1 3.4-9.1 3.4-3.4 9.1-3.4-9.1-9.1-3.4 9.1-3.4z" fill="rgba(46,24,0,0.42)" />,
  arcane: <path d="M24.5 22.5h15v9c0 6-7.5 10.5-7.5 10.5s-7.5-4.5-7.5-10.5z" fill="rgba(0,24,26,0.45)" />,
  blood: <path d="M25 25l14 14M39 25L25 39" fill="none" stroke="rgba(30,0,0,0.5)" strokeWidth="4.5" strokeLinecap="round" />,
};

/** A wax seal: ember for rewards, blood for penalties and warnings, verdigris for rank changes. */
export function Seal({ kind }: { kind: SealKind }) {
  return (
    <svg className={`sys-seal sys-seal-${kind}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <path d={SEAL_EDGE} fill="currentColor" />
      <circle cx="32" cy="32" r="20.5" fill="none" stroke="rgba(255,240,215,0.2)" strokeWidth="1" />
      <circle cx="32" cy="32" r="19.5" fill="none" stroke="rgba(0,0,0,0.3)" strokeWidth="1.5" />
      {SEAL_EMBLEM[kind]}
    </svg>
  );
}

// ── Status pieces ───────────────────────────────────────────────────────────

/** The level, a gothic numeral in an arcane medallion with a gold rim. */
export function Medal({ level, large, flare }: { level: number; large?: boolean; flare?: boolean }) {
  const cls = ["sys-medal", large && "is-lg", level >= 100 && "is-long", flare && "is-flare"].filter(Boolean).join(" ");
  return <div className={cls} role="img" aria-label={`Level ${level}`}><span aria-hidden="true">{level}</span></div>;
}

/** A heraldic shield in the rank's metal. Decorative: the rank's name goes beside it. */
export function Shield({ rank, size, locked }: { rank: Rank; size?: "sm" | "lg"; locked?: boolean }) {
  const cls = ["sys-shield", `sys-rank-${rank}`, size && `is-${size}`, locked && "is-locked"].filter(Boolean).join(" ");
  return <div className={cls} aria-hidden="true"><span className="sys-shield-mark" /></div>;
}

/** The shield with the rank's name under it, in its colour. Never the letter. */
export function RankMark({ rank, large }: { rank: Rank; large?: boolean }) {
  return (
    <div className={`sys-rankmark sys-rank-${rank}`} role="img" aria-label={`Rank: ${rankName(rank)}`}>
      <Shield rank={rank} size={large ? "lg" : undefined} />
      <span className="sys-rank-name" aria-hidden="true">{rankName(rank)}</span>
    </div>
  );
}

/** The streak: a flame while it runs, cold at zero. */
export function Flame({ streak }: { streak: number }) {
  const gid = useSvgId("flame");
  const lit = streak > 0;
  return (
    <div className={`sys-flame${lit ? "" : " is-out"}`} role="img" aria-label={`Streak: ${streak} ${streak === 1 ? "day" : "days"}`}>
      <svg viewBox="0 0 24 32" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={gid} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0" stopColor="#8f2a06" />
            <stop offset="0.45" stopColor="#c2410c" />
            <stop offset="0.7" stopColor="#ff8a3d" />
            <stop offset="0.9" stopColor="#f2b544" />
            <stop offset="1" stopColor="#fff1c4" />
          </linearGradient>
        </defs>
        <path d="M12 1c1 5 7 8 8 16 1 8-4 14-8 14-5 0-9-4-9-10 0-5 3-8 5-12 1 4 2 6 4 7 1-4-1-9 0-15z" fill={lit ? `url(#${gid})` : "#3a4a51"} />
      </svg>
      <b aria-hidden="true">{streak}</b>
    </div>
  );
}

/** An engraved bar. Full is earned and turns gold. Decorative unless `label` is given. */
export function Bar({ pct, full, red, xp, label, now, max }: {
  pct: number; full?: boolean; red?: boolean; xp?: boolean; label?: string; now?: number; max?: number;
}) {
  const p = Math.max(0, Math.min(100, pct));
  const cls = ["sys-bar", xp && "sys-bar-xp", full && "is-full", red && !full && "is-red", p === 0 && "is-empty"].filter(Boolean).join(" ");
  const aria = label
    ? { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": max, "aria-valuenow": now }
    : { "aria-hidden": true };
  return <div className={cls} {...aria}><span style={{ width: `${p}%` }} /></div>;
}

/** The XP bar and its numbers. */
export function XpBar({ state }: { state: Ready["state"] }) {
  const span = state.nextLevelXp - state.levelStartXp;
  return (
    <div className="sys-xp">
      <Bar xp pct={span > 0 ? (state.xpIntoLevel / span) * 100 : 0} label={`Experience to level ${state.level + 1}`} now={state.xpIntoLevel} max={span} />
      <div className="sys-xp-text">
        <span><b>{fmtCount(state.xpIntoLevel)}</b> / {fmtCount(span)} XP</span>
        <span>{fmtCount(state.xpToNext)} XP to level {state.level + 1}</span>
      </div>
    </div>
  );
}

/** Momentum: ×1.0 to ×1.5 on a ticked channel with a lit diamond at the value (SPEC §4). */
export function Momentum({ momentum, recent, target }: { momentum: number; recent: number; target: number }) {
  const v = momentumView(momentum, recent, target);
  return (
    <div className={`sys-mom${v.full ? " is-max" : ""}`}>
      <div className="sys-mom-top"><span className="sys-mom-label">Momentum</span><span className="sys-mom-val">{v.label}</span></div>
      <div className="sys-mom-track" role="meter" aria-label="Momentum" aria-valuemin={1} aria-valuemax={1.5} aria-valuenow={momentum} aria-valuetext={v.label}>
        <div className="sys-mom-fill" style={{ width: `${v.pct}%` }} />
        <div className="sys-mom-ticks" />
        <div className="sys-mom-knob" style={{ left: `${v.pct}%` }} />
      </div>
      <div className="sys-mom-scale" aria-hidden="true">{momentumScale().map(s => <span key={s}>{s}</span>)}</div>
      <p className="sys-mom-sub">{v.note}</p>
    </div>
  );
}

// ── Today's quest scroll (SPEC §3, §6.1, §13) ───────────────────────────────

const FIELDS: { part: DailyPart; label: string }[] = [
  { part: "pushup", label: "Push-ups" }, { part: "situp", label: "Sit-ups" }, { part: "squat", label: "Squats" }, { part: "plank", label: "Plank (s)" },
];
const EMPTY: Record<DailyPart, string> = { pushup: "", situp: "", squat: "", plank: "" };

/**
 * The daily quest (or today's penalty quest) on parchment, with the quick log: "Log the rest" logs
 * what's left in one go; "Log some" takes what you just did.
 */
export function DailyScroll({ data, onLog, id }: { data: Ready; onLog: (b: Partial<Amounts>) => Promise<string | null>; id?: string }) {
  const v = dailyScroll({ daily: data.daily, penalty: data.penalty, quickLog: data.quickLog, streak: data.state.streak });
  const hid = useId();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const hasLeft = DAILY_PARTS.some(p => data.quickLog[p] > 0);
  const amounts = Object.fromEntries(DAILY_PARTS.map(p => [p, Math.max(0, Math.round(Number(form[p]) || 0))])) as Amounts;
  const any = DAILY_PARTS.some(p => amounts[p] > 0);

  async function send(body: Partial<Amounts>) {
    setBusy(true);
    setErr("");
    const e = await onLog(body);
    setBusy(false);
    if (e) return setErr(e);
    setOpen(false);
    setForm(EMPTY);
  }

  return (
    <Scroll id={id} threat={v.threat} labelledBy={hid}>
      {v.cleared && <div className="sys-seal-corner"><Seal kind="ember" /></div>}
      <div className="sys-scroll-head">
        <div>
          <h2 className="sys-scroll-title" id={hid}>{v.title}</h2>
          <p className="sys-scroll-sub">{v.sub}</p>
        </div>
        {v.state && (v.threat ? <span className="sys-chip sys-chip-red">{v.state}</span> : <span className="sys-scroll-state">{v.state}</span>)}
      </div>
      <div className="sys-ink-rows">
        {v.rows.map(r => (
          <div key={r.part} className="sys-ink-row">
            <span>{r.label}</span>
            <div className={`sys-ink-bar${r.full ? " is-full" : v.threat ? " is-red" : ""}`} aria-hidden="true"><span style={{ width: `${r.pct}%` }} /></div>
            <span className="sys-ink-num">{r.text}{r.full && <><Icon name="check" size={14} /><span className="sr-only"> done</span></>}</span>
          </div>
        ))}
      </div>
      {v.weighted && <p className="sys-ink-note">Plus one weighted set of a daily exercise, logged in a workout.</p>}
      <div className="sys-scroll-rule" aria-hidden="true" />
      <div className="sys-scroll-foot">
        <p><Unbroken text={v.foot} /></p>
        {v.canLog && (
          <div className="sys-scroll-actions">
            {hasLeft && <button type="button" className="sys-btn-ink" disabled={busy} onClick={() => send({})}>{busy && !open ? "Logging…" : "Log the rest"}</button>}
            <button type="button" className="sys-link-ink" aria-expanded={open} onClick={() => { setOpen(!open); setErr(""); }}>{open ? "Cancel" : "Log some"}</button>
          </div>
        )}
      </div>
      {open && v.canLog && (
        <form onSubmit={e => { e.preventDefault(); if (any) send(amounts); }}>
          <div className="sys-ink-fields">
            {FIELDS.map(f => (
              <label key={f.part} className="sys-ink-field">
                <span>{f.label}</span>
                <input inputMode="numeric" pattern="[0-9]*" value={form[f.part]} placeholder="0" onChange={e => setForm({ ...form, [f.part]: e.target.value })} />
              </label>
            ))}
          </div>
          <div className="sys-scroll-foot">
            <p>Adds to what you logged today.</p>
            <button type="submit" className="sys-btn-ink" disabled={busy || !any}>{busy ? "Logging…" : "Log"}</button>
          </div>
        </form>
      )}
      {err && <p className="sys-ink-error" role="alert">{err}</p>}
    </Scroll>
  );
}

// ── Weekly quests (SPEC §5) ─────────────────────────────────────────────────

/** This week's quests. `compact` (Home): Full attendance in full, the rest one line each. */
export function WeeklyQuests({ data, compact }: { data: Ready; compact?: boolean }) {
  const w = data.week;
  if (!w) return null;
  const rows = weeklyRows(w, data.today, data.daily.status === "cleared");
  const note = shortfallNote(w);
  const short = w.target - w.workouts > 0 && !w.shortfallExempt;
  return (
    <Window title="Weekly quests" meta={`Week ${w.isoWeek} · ends Sunday`}>
      <ul className="sys-q-list">
        {rows.map(r => {
          const full = !compact || r.quest === "attendance";
          const cls = ["sys-q-item", r.cleared && "is-done", (r.missed || !r.available) && "is-off"].filter(Boolean).join(" ");
          return (
            <li key={r.quest} className={cls}>
              <div className="sys-q-top">
                <span className="sys-q-name">{r.name}<small>{full ? r.sub : r.progress?.text ?? r.sub}</small></span>
                <span className={`sys-chip${r.cleared ? " sys-chip-ok" : ""}`}>{r.chip}</span>
              </div>
              {full && r.progress && (
                <div className="sys-q-bar">
                  <Bar pct={r.progress.pct} full={r.cleared || r.progress.pct >= 100} />
                  <span className="sys-q-num">{r.progress.text}</span>
                </div>
              )}
              {r.quest === "attendance" && note && <p className={`sys-q-short${short ? " is-red" : ""}`}>{note}</p>}
            </li>
          );
        })}
      </ul>
      {compact && (
        <div className="sys-window-link">
          <Link href="/quests" className="sys-btn sys-btn-ghost sys-btn-sm sys-btn-full">All quests and trials</Link>
        </div>
      )}
    </Window>
  );
}

// ── Stats (SPEC §9), shown on Progress (SPEC §14) ───────────────────────────

const STAT_HINTS: Record<StatName, string> = {
  STR: "Relative strength: best e1RM per pattern against bodyweight",
  VIT: "Consistency: weekly target met, dailies cleared",
  END: "Work capacity: working sets, daily-quest reps",
  INT: "Training smarts: beating last time",
  SEN: "Self-awareness: weigh-ins, sets logged with RPE",
};

/** The five stats over the rolling window. Nothing while the System is off. */
export function SystemStats() {
  const { data } = useApi<View>("/api/system");
  if (!data?.configured || !data.config.enabled) return null;
  return (
    <div className="section">
      <Window title="Stats" meta={`Last ${Math.round(RULES.stats.windowDays / 7)} weeks · 0 to 100`}>
        <div className="sys-stats">
          {STAT_NAMES.map(k => {
            const v = data.stats[k];
            return (
              <div key={k} className="sys-stat">
                <span className="sys-stat-name">{k}</span>
                <Bar pct={v} full={v >= 100} />
                <span className="sys-stat-val">{v}</span>
                <span className="sys-stat-hint">{STAT_HINTS[k]}</span>
              </div>
            );
          })}
        </div>
      </Window>
    </div>
  );
}
