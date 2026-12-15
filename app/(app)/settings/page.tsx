"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import Icon from "@/app/components/Icon";
import PushCard from "@/app/components/PushCard";
import SignInsCard from "@/app/components/SignInsCard";
import { RestModal } from "@/app/components/session/LiftCard";
import { useMe } from "@/app/components/MeContext";
import { api } from "@/lib/client";
import { MUTE_EVENT, isMuted, setMuted } from "@/lib/sound";
import { fmtDuration } from "@/lib/units";
import { setKeepScreenOn, useKeepScreenOn } from "@/lib/wakeLock";
import SystemSettings from "./SystemSettings";

function subscribeMuted(onChange: () => void) {
  window.addEventListener(MUTE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(MUTE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Two-way switch in the same look as the unit pickers. */
function OnOff({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <button type="button" className={on ? "on" : ""} aria-pressed={on} onClick={() => onChange(true)}>On</button>
      <button type="button" className={on ? "" : "on"} aria-pressed={!on} onClick={() => onChange(false)}>Off</button>
    </div>
  );
}

export default function SettingsPage() {
  const { me, reloadMe } = useMe();
  const [rest, setRest] = useState(false);
  const [pw, setPw] = useState({ current: "", next: "" });
  const [msg, setMsg] = useState("");
  // Both are saved on this device (localStorage). Sound stays in sync with the switch in More.
  const muted = useSyncExternalStore(subscribeMuted, isMuted, () => false);
  const screenOn = useKeepScreenOn();

  async function set(body: Record<string, unknown>) {
    await api("/api/me", { method: "PATCH", body });
    reloadMe();
  }

  async function changePw(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    try { await api("/api/me/password", { body: pw }); setPw({ current: "", next: "" }); setMsg("Password changed"); }
    catch (x) { setMsg((x as Error).message); }
  }

  return (
    <div className="page page-narrow">
      <div className="dash-header"><div><h1 className="dash-title">Settings</h1><p className="dash-subtitle">Signed in as {me.username}</p></div></div>

      <SystemSettings />

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>Units</div>
        <div className="settings-row">
          <div><div className="settings-label">Weight</div><div className="settings-hint">Switching converts everything — nothing is lost</div></div>
          <div className="seg">{(["lb", "kg"] as const).map(u => <button key={u} className={me.weightUnit === u ? "on" : ""} onClick={() => set({ weightUnit: u })}>{u}</button>)}</div>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Distance</div></div>
          <div className="seg">{(["mi", "km"] as const).map(u => <button key={u} className={me.distanceUnit === u ? "on" : ""} onClick={() => set({ distanceUnit: u })}>{u}</button>)}</div>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Default rest timer</div><div className="settings-hint">Per-exercise rest overrides this</div></div>
          <button className="btn-secondary btn-sm" onClick={() => setRest(true)}>{me.restDefault ? fmtDuration(me.restDefault) : "Off"}</button>
        </div>
      </div>

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>Sound and screen</div>
        <div className="settings-row">
          <div><div className="settings-label">Sound effects</div></div>
          <OnOff label="Sound effects" on={!muted} onChange={on => setMuted(!on)} />
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Keep the screen on during workouts</div></div>
          <OnOff label="Keep the screen on during workouts" on={screenOn} onChange={setKeepScreenOn} />
        </div>
      </div>

      <PushCard />

      <div className="card section">
        <div className="card-title" style={{ marginBottom: 6 }}>Your data</div>
        {/* Run import and Strava are hidden (SPEC.md §14): /settings/runs and the Strava routes stay, with no way in from here. */}
        <div className="settings-row">
          <div><div className="settings-label">Import from Strong</div><div className="settings-hint">Bring in your Strong workout history (CSV export)</div></div>
          <Link href="/settings/import" className="btn-secondary btn-sm"><Icon name="upload" size={14} /> Import</Link>
        </div>
        <div className="settings-row">
          <div><div className="settings-label">Export</div><div className="settings-hint">CSV (one row per set, Strong-style) or full JSON backup</div></div>
          <div className="flex gap-2">
            <a className="btn-secondary btn-sm" onClick={e => { e.currentTarget.href = `/api/export?format=csv&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`; }} href="/api/export?format=csv"><Icon name="download" size={14} /> CSV</a>
            <a className="btn-secondary btn-sm" href="/api/export?format=json"><Icon name="download" size={14} /> JSON</a>
          </div>
        </div>
      </div>

      <form className="card section" onSubmit={changePw}>
        <div className="card-title" style={{ marginBottom: 12 }}>Change password</div>
        <div className="form-stack">
          <input type="password" className="form-input" placeholder="Current password" autoComplete="current-password" value={pw.current} onChange={e => setPw({ ...pw, current: e.target.value })} />
          <input type="password" className="form-input" placeholder="New password (8+ characters)" autoComplete="new-password" value={pw.next} onChange={e => setPw({ ...pw, next: e.target.value })} />
          <div className="flex gap-2 items-center"><button className="btn-primary" disabled={!pw.current || pw.next.length < 8}>Change</button>{msg && <span className="text-muted" style={{ fontSize: 13 }}>{msg}</span>}</div>
        </div>
      </form>
      <SignInsCard />

      {rest && <RestModal value={me.restDefault} showDefault={false} onClose={() => setRest(false)} onSave={v => set({ restDefault: v })} />}
    </div>
  );
}
