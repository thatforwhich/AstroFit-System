"use client";

import Link from "next/link";
import { useState } from "react";
import { useMe } from "@/app/components/MeContext";
import { useApi } from "@/lib/client";
import { dayLong, dayShort, dayText, fmtCount, ledgerXp, signedXp, trialRows } from "@/lib/system/display";
import type { LedgerKind } from "@/lib/system/engine";
import { milestoneRows, milestonesMeta, type BadgeView } from "@/lib/system/milestoneText";
import { RULES, rankName } from "@/lib/system/rules";
import { SystemPopups } from "../system/Popups";
import { Bar, DailyScroll, Momentum, Shield, useSystem, WeeklyQuests, Window, type Ready, type View } from "../system/ui";

// Quests (SPEC §14): today's quest (the penalty quest when there is one), today's workout, the
// weekly quests, the rank trials, the milestones (§12) and the log.

/** Log entries shown before "View all". */
const LATEST = 8;
/** The log's page size: LEDGER_PAGE in lib/system/service.ts. */
const PAGE = 50;
const WORKOUT_KINDS: LedgerKind[] = ["workout_show_up", "workout_effort", "workout_loadout", "workout_beat_last_time", "workout_record"];

export default function QuestsPage() {
  const sys = useSystem();
  const { data, error } = sys;

  if (error) return <Page><div className="sys-error" role="alert">{error}</div></Page>;
  if (!data) return <div className="loading">Loading…</div>;
  if (!data.configured || !data.config.enabled) {
    return (
      <Page>
        <section className="card">
          <h2 className="card-title">The System is off</h2>
          <p className="sys-muted">No quests until it&apos;s on.</p>
          <Link href="/system" className="sys-btn sys-btn-ghost sys-btn-sm" style={{ marginTop: 12 }}>Go to the System</Link>
        </section>
      </Page>
    );
  }

  return (
    <Page sub={`${data.week ? `Week ${data.week.isoWeek} · ` : ""}${dayLong(data.today)}`}>
      <SystemPopups scrolls={sys.scrolls} today={data.today} onDone={sys.scrollsDone} />
      <DailyScroll id="daily" data={data} onLog={sys.quickLog} />
      <WorkoutQuest data={data} />
      <WeeklyQuests data={data} />
      <Trials data={data} />
      <Milestones data={data} />
      <Log data={data} />
    </Page>
  );
}

function Page({ sub, children }: { sub?: string; children: React.ReactNode }) {
  return (
    <div className="page sys-page">
      <header className="dash-header">
        <div><h1 className="dash-title">Quests</h1>{sub && <p className="dash-subtitle">{sub}</p>}</div>
      </header>
      {children}
    </div>
  );
}

/** SPEC §4: today's workout, from finished sessions only. */
function WorkoutQuest({ data }: { data: Ready }) {
  const w = data.workout;
  if (!w) return null;
  const chip = w.counts ? "Counted" : data.paused ? "Paused" : "Open";
  // The log is newest first; today's workout lines read better in the order they were earned.
  const lines = data.ledger.entries.filter(e => e.day === data.today && WORKOUT_KINDS.includes(e.kind)).reverse();
  return (
    <Window title="Today's workout" gold={w.counts} meta={<span className={`sys-chip${w.counts ? " sys-chip-ok" : ""}`}>{chip}</span>}>
      <div className="sys-q-bar">
        <Bar pct={(w.loadedSets / w.minLoadedSets) * 100} full={w.counts} label="Working sets with weight" now={w.loadedSets} max={w.minLoadedSets} />
        <span className="sys-q-num">{w.loadedSets} / {w.minLoadedSets} loaded sets</span>
      </div>
      <p className="sys-window-note">
        A workout counts at {w.minLoadedSets} working sets with weight. Its XP is banked when you finish it.
      </p>
      <Momentum momentum={w.momentum} recent={w.recentWorkouts} target={data.weeklyTarget} />
      <div className="sys-wk-xp">
        <span>Workout XP today</span>
        <b className={w.xp > 0 ? "is-earned" : ""}>{w.xp > 0 ? signedXp(w.xp) : 0} XP</b>
      </div>
      {lines.length > 0 && (
        <ul className="sys-wk-lines">
          {lines.map(e => <li key={e.key}><span>{e.reason}</span><b>{ledgerXp(e.xp)}</b></li>)}
        </ul>
      )}
    </Window>
  );
}

/** SPEC §8: the trials in order, by rank name; locked ones say what they wait for. */
function Trials({ data }: { data: Ready }) {
  const rows = trialRows(data.trials, data.state.level);
  const rank = data.state.rank;
  const d = RULES.decay;
  return (
    <Window title="Rank trials" meta={<>Rank: <span className={`sys-rank-text sys-rank-${rank}`}>{rankName(rank)}</span></>}>
      <ul className="sys-trials">
        {rows.map(t => {
          const locked = t.status === "locked";
          const extra = t.clearedOn ? ` Cleared ${dayText(t.clearedOn)}.` : t.waitsFor ? ` After the ${t.waitsFor}.` : "";
          return (
            <li key={t.rank} className={`sys-trial sys-rank-${t.rank}${locked ? " is-locked" : ""}`}>
              <Shield rank={t.rank} size="sm" locked={locked} />
              <div>
                <div className="sys-trial-top">
                  <span className="sys-trial-name">{t.name} trial</span>
                  <span className={`sys-chip${t.status === "cleared" ? " sys-chip-ok" : ""}`}>{t.chip}</span>
                </div>
                <p className="sys-trial-text">{t.text}.{extra}</p>
              </div>
            </li>
          );
        })}
      </ul>
      {data.decay.tiers > 0 && (
        <p className="sys-window-note">
          Decay holds your rank {data.decay.tiers} {data.decay.tiers === 1 ? "tier" : "tiers"} down.
          Comeback: {d.comebackDailies} dailies and {d.comebackWorkouts} workouts within {d.comebackDays} days.
        </p>
      )}
    </Window>
  );
}

/**
 * SPEC §12: one row of medallions per badge line. Earned ones are forged in ember, the next one
 * wears a ring of how far there is to go, and the rest are plain.
 */
function Milestones({ data }: { data: Ready }) {
  const { me } = useMe();
  const rows = milestoneRows(data.milestones, data.today, me.weightUnit);
  return (
    <Window title="Milestones" meta={milestonesMeta(rows)}>
      <ul className="sys-ms">
        {rows.map(r => (
          <li key={r.line} className="sys-ms-row">
            <div className="sys-ms-top">
              <span className="sys-ms-name">{r.name}</span>
              <span className="sys-ms-count">{r.earned} / {r.badges.length}</span>
            </div>
            <p className="sys-ms-text">{r.text}</p>
            <ol className="sys-ms-badges">
              {r.badges.map(b => <Medallion key={b.threshold} badge={b} />)}
            </ol>
          </li>
        ))}
      </ul>
      <p className="sys-window-note">Counted from your start date. Badges stay earned.</p>
    </Window>
  );
}

function Medallion({ badge: b }: { badge: BadgeView }) {
  const when = b.earnedOn ? ` ${dayText(b.earnedOn)}` : "";
  return (
    <li className={`sys-ms-badge is-${b.state}${b.label.length > 3 ? " is-long" : ""}${b.isNew ? " is-new" : ""}`}
      title={`${b.text}${when}`} style={b.state === "next" ? ({ "--p": b.pct } as React.CSSProperties) : undefined}>
      <span className="sys-ms-face" aria-hidden="true">
        <b>{b.label}</b>{b.sub && <small>{b.sub}</small>}
      </span>
      {b.isNew && <span className="sys-ms-new" aria-hidden="true">New</span>}
      <span className="sr-only">{b.text}{when}{b.isNew ? ", new" : ""}.</span>
    </li>
  );
}

/** Every XP gain and loss with its reason: the latest first, then all of it a page at a time. */
function Log({ data }: { data: Ready }) {
  const [all, setAll] = useState(false);
  const [offset, setOffset] = useState(0);
  const { data: page } = useApi<View>(all && offset > 0 ? `/api/system?offset=${offset}` : null);
  const year = data.today.slice(0, 4);
  const day = (d: string) => (d.slice(0, 4) === year ? dayShort(d) : `${dayShort(d)} ${d.slice(0, 4)}`);

  const ledger = !all || offset === 0 ? data.ledger : page?.configured && page.ledger.offset === offset ? page.ledger : null;
  const entries = !ledger ? null : all ? ledger.entries : ledger.entries.slice(0, LATEST);
  const total = data.ledger.total;

  return (
    <Window title="Log" meta={all ? `${fmtCount(total)} ${total === 1 ? "entry" : "entries"}` : "Latest"}>
      {!entries ? <p className="sys-muted">Loading…</p>
        : entries.length === 0 ? <p className="sys-muted">Nothing yet. Clear a quest.</p>
        : (
          <ul className="sys-ledger">
            {entries.map(e => (
              <li key={`${e.key}:${e.kind}`}>
                <span className="sys-ledger-day">{day(e.day)}</span>
                <span>{e.reason}</span>
                <span className={`sys-ledger-xp${e.xp > 0 ? " pos" : e.xp < 0 ? " neg" : ""}`}>{ledgerXp(e.xp)}</span>
              </li>
            ))}
          </ul>
        )}
      {all && total > PAGE && (
        <div className="sys-pager">
          <button type="button" className="sys-btn sys-btn-ghost sys-btn-sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>Newer</button>
          <span className="sys-muted" style={{ alignSelf: "center", marginTop: 0 }}>{offset + 1}–{Math.min(offset + PAGE, total)} of {fmtCount(total)}</span>
          <button type="button" className="sys-btn sys-btn-ghost sys-btn-sm" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>Older</button>
        </div>
      )}
      {total > LATEST && (
        <button type="button" className="sys-btn sys-btn-ghost sys-btn-sm sys-btn-full" style={{ marginTop: 12 }} aria-expanded={all}
          onClick={() => { setAll(!all); setOffset(0); }}>
          {all ? "Show the latest" : "View all"}
        </button>
      )}
    </Window>
  );
}
