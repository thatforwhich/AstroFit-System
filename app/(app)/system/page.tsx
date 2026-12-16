"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import Icon from "@/app/components/Icon";
import { useMe } from "@/app/components/MeContext";
import { useShell } from "@/app/components/ShellContext";
import { api } from "@/lib/client";
import { CHECKIN_MESSAGES, CHECKIN_NAMES, MOBILITY_ADVICE } from "@/lib/system/checkinText";
import type { CheckinKind } from "@/lib/system/checkins";
import { dayText, dayWeekday, decayNote } from "@/lib/system/display";
import { kgText, laneLine } from "@/lib/system/progressText";
import { RULES } from "@/lib/system/rules";
import { playSound } from "@/lib/sound";
import { SystemPopups } from "./Popups";
import { DailyScroll, Flame, Medal, Momentum, RankMark, Scroll, Seal, Unbroken, useSystem, WeeklyQuests, Window, XpBar, type Ready, type View } from "./ui";

// Home (SPEC §14): the System opens here. Level, rank, streak, XP and momentum; today's quest on
// a scroll; the Train action; this week's quests; the bodyweight card; today's check-in (§10a).
// Everything is derived on the server (lib/system/service.ts); this page shows it and sends
// quick-log and check-in requests. Quests, trials and the log are on /quests, the System's settings
// on /settings.

export default function HomePage() {
  const sys = useSystem();
  const { data, error } = sys;

  if (error) return <Page><div className="sys-error" role="alert">{error}</div></Page>;
  if (!data) return <div className="loading">Loading…</div>;
  if (!data.configured || !data.config.enabled) return <Awaken data={data} onDone={sys.setData} />;

  return (
    <Page>
      <SystemPopups scrolls={sys.scrolls} today={data.today} onDone={sys.scrollsDone} />
      <Status data={data} />
      <Decay data={data} />
      <TrainAction />
      <DailyScroll id="daily" data={data} onLog={sys.quickLog} />
      <WeeklyQuests data={data} compact />
      <Bodyweight data={data} />
      <CheckIn data={data} onConfirm={sys.checkIn} />
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <div className="page sys-page">
      <header className="dash-header"><h1 className="dash-title">The System</h1></header>
      {children}
    </div>
  );
}

function Status({ data }: { data: Ready }) {
  const s = data.state;
  return (
    <Window title="Status" meta={`${dayWeekday(data.today)}${data.week ? ` · week ${data.week.isoWeek}` : ""}`}>
      <div className="sys-status">
        <div className="sys-emblem">
          <div className="sys-emblem-slot"><Medal level={s.level} /></div>
          <span className="sys-emblem-cap" aria-hidden="true">Level</span>
        </div>
        <div className="sys-emblem">
          <div className="sys-emblem-slot"><RankMark rank={s.rank} /></div>
          <span className="sys-emblem-cap" aria-hidden="true">Rank</span>
        </div>
        <div className="sys-emblem">
          <div className="sys-emblem-slot"><Flame streak={s.streak} /></div>
          <span className="sys-emblem-cap" aria-hidden="true">Streak</span>
        </div>
      </div>
      <XpBar state={s} />
      {data.workout && <Momentum momentum={data.workout.momentum} recent={data.workout.recentWorkouts} target={data.weeklyTarget} />}
    </Window>
  );
}

/** SPEC §6.4: a warning scroll while decay threatens, and after it struck until a Comeback. */
function Decay({ data }: { data: Ready }) {
  const hid = useId();
  const note = decayNote(data.decay);
  if (!note) return null;
  return (
    <Scroll threat labelledBy={hid}>
      <div className="sys-seal-corner"><Seal kind="blood" /></div>
      <div className="sys-scroll-head"><h2 className="sys-scroll-title" id={hid}>{note.title}</h2></div>
      <p className="sys-scroll-sub">{note.text}</p>
    </Scroll>
  );
}

/** Opens the Train sheet; during a workout, goes back to it. */
function TrainAction() {
  const { live, openTrain } = useShell();
  if (live) {
    return (
      <Link href={`/session/${live.id}`} className="sys-train is-live">
        <Icon name="play" size={22} />
        <span>Resume workout<small>{live.name}</small></span>
      </Link>
    );
  }
  return (
    <button type="button" className="btn-primary sys-train" aria-haspopup="dialog" onClick={e => openTrain(e.currentTarget)}>
      <Icon name="dumbbell" size={26} />
      <span>Train<small>Start a workout or a loadout, or log cardio</small></span>
    </button>
  );
}

/** SPEC §14: the latest weigh-in, the 7-day average and, with a target, where it sits against the lane (§11). */
function Bodyweight({ data }: { data: Ready }) {
  const { me } = useMe();
  const hid = useId();
  const bw = data.bodyweight;
  const unit = me.weightUnit;
  return (
    <section className="card" aria-labelledby={hid}>
      <div className="card-header" style={{ marginBottom: 4 }}>
        <h2 className="card-title" id={hid}>Bodyweight</h2>
        <Link href="/body" className="view-all-link">Weigh in<Icon name="chevron" size={16} /></Link>
      </div>
      {bw.latest ? (
        <div className="sys-bw-row">
          <div>
            <div className="sys-bw-num">{kgText(bw.latest.weightKg, unit)} <small>{unit}</small></div>
            <div className="sys-muted" style={{ marginTop: 0 }}>Weighed in {dayWeekday(bw.latest.date)}</div>
          </div>
          <div className="sys-bw-side">
            {bw.avg7 != null
              ? <>7-day avg <b>{kgText(bw.avg7, unit)} {unit}</b><br />{bw.count7} {bw.count7 === 1 ? "weigh-in" : "weigh-ins"}</>
              : <>No weigh-ins<br />in the last 7 days</>}
          </div>
        </div>
      ) : (
        <p className="sys-muted" style={{ marginTop: 0 }}>No weigh-ins yet. Three a week clears Know your body.</p>
      )}
      <Link href="/progress" className="sys-bw-target">
        <span>{laneLine(bw.target, bw.laneStatus, bw.pace, unit) ?? "The graph, and a target to aim for"}</span>
        <Icon name="chevron" size={16} />
      </Link>
    </section>
  );
}

/**
 * SPEC §10a: today's check-in, on days its trigger fired, with the button that confirms it (+10 XP
 * that day); and, on a rest day after a workout, the mobility advice. Nothing on other days.
 */
function CheckIn({ data, onConfirm }: { data: Ready; onConfirm: (kind: CheckinKind) => Promise<string | null> }) {
  const c = data.checkin;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!c && !data.mobility) return null;
  const xp = RULES.checkins.xp;

  async function confirm(kind: CheckinKind) {
    setBusy(true);
    setErr("");
    const e = await onConfirm(kind);
    setBusy(false);
    if (e) setErr(e);
    else playSound("quest");
  }

  return (
    <Window title={c ? "Check-in" : "Advice"} gold={c?.confirmed}
      meta={c ? (c.confirmed ? <span className="sys-chip sys-chip-ok">+{xp} XP</span> : CHECKIN_NAMES[c.kind]) : undefined}>
      {c && <p className="sys-ci-msg"><Unbroken text={CHECKIN_MESSAGES[c.kind]} /></p>}
      {c && !c.confirmed && (
        <button type="button" className="sys-btn sys-btn-full" disabled={busy} onClick={() => void confirm(c.kind)}>
          {busy ? "Confirming…" : <>Done <span className="sys-ci-xp">+{xp} XP</span></>}
        </button>
      )}
      {c && !c.confirmed && <p className="sys-window-note">Honour system: confirm it today, once it&apos;s done.</p>}
      {c?.confirmed && <p className="sys-window-note">Confirmed today.</p>}
      {err && <p className="sys-error" role="alert">{err}</p>}
      {data.mobility && <p className={c ? "sys-window-note" : "sys-ci-msg"}>{MOBILITY_ADVICE}</p>}
    </Window>
  );
}

/** First visit, or the System turned off: what it is, and the way in. */
function Awaken({ data, onDone }: { data: View; onDone: (v: View) => void }) {
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const hid = useId();
  const [start, setStart] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const off = data.configured;

  async function begin() {
    setBusy(true);
    setErr("");
    try {
      const body = off ? { enabled: true } : { enabled: true, tz, ...(start ? { startDate: start } : {}) };
      onDone(await api<View>("/api/system/config", { method: "PUT", body }));
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Page>
      <Scroll labelledBy={hid}>
        <div className="sys-awaken">
          <p className="sys-popup-tag">The System</p>
          <h2 className="sys-popup-title" id={hid}>{off ? "Dormant" : "Begin"}</h2>
          {off ? (
            <>
              <p className="sys-popup-msg">The System is off.</p>
              <p className="sys-popup-meta">
                Turn it back on and it judges every day since {dayText(data.config.startDate)} again, the days it was off too.
              </p>
            </>
          ) : (
            <>
              <p className="sys-popup-msg">Log your training. The System judges it.</p>
              <p className="sys-popup-meta">
                A daily quest every day and a weekly target you set. Clear them for XP, levels and ranks. Miss them and it costs you.
                Days before your start date never count.
              </p>
              <label className="sys-field">
                <span>Start date (empty: today)</span>
                <input type="date" value={start} onChange={e => setStart(e.target.value)} />
              </label>
              <p className="sys-popup-meta">Time zone: {tz}. Change it later in Settings.</p>
            </>
          )}
          {err && <p className="sys-ink-error" role="alert">{err}</p>}
          <button type="button" className="sys-btn" disabled={busy} onClick={begin}>{busy ? "Starting…" : off ? "Turn it on" : "Begin"}</button>
        </div>
      </Scroll>
    </Page>
  );
}
