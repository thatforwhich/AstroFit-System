"use client";

import { useState } from "react";
import Modal from "./Modal";
import { useMe } from "./MeContext";
import { api, parseNum } from "@/lib/client";
import { parseDuration, toM } from "@/lib/units";

/** Quick cardio entry: one finished cardio session of the given activity type. */
export default function QuickCardio({ activityTypeId, onClose, onSaved }: { activityTypeId: number; onClose: () => void; onSaved: () => void }) {
  const { me } = useMe();
  const [dur, setDur] = useState("");
  const [dist, setDist] = useState("");
  const [when, setWhen] = useState(() => {
    const d = new Date(); const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    const s = parseDuration(dur);
    if (!s || s < 0) return setErr("Enter a time like 30:00");
    const distance = parseNum(dist); // "5,2" works too
    if (dist.trim() && (distance == null || distance < 0)) return setErr("Enter a distance like 5.2");
    const endsAt = new Date(when);
    if (!when || Number.isNaN(endsAt.getTime())) return setErr("Pick when you finished");
    setErr("");
    setBusy(true);
    try {
      await api("/api/sessions", { body: { cardio: { activityTypeId, durationS: s, distanceM: distance != null ? toM(distance, me.distanceUnit) : null, startedAt: new Date(endsAt.getTime() - s * 1000).toISOString() } } });
      onSaved();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }
  return (
    <Modal title="Log cardio" onClose={onClose} footer={<button className="btn-primary" onClick={save} disabled={busy}>Save</button>}>
      <div className="form-stack">
        {err && <p className="form-error">{err}</p>}
        <div className="form-grid-2">
          <div className="form-group"><label className="form-label">Time (mm:ss or h:mm:ss)</label><input className="form-input" inputMode="numeric" value={dur} onChange={e => setDur(e.target.value)} placeholder="30:00" autoFocus /></div>
          <div className="form-group"><label className="form-label">Distance ({me.distanceUnit})</label><input className="form-input" inputMode="decimal" value={dist} onChange={e => setDist(e.target.value)} /></div>
        </div>
        <div className="form-group"><label className="form-label">Finished at</label><input type="datetime-local" className="form-input" value={when} onChange={e => setWhen(e.target.value)} /></div>
        <p className="form-hint">Want GPS, heart rate or splits? Start a workout and add a cardio block instead.</p>
      </div>
    </Modal>
  );
}
