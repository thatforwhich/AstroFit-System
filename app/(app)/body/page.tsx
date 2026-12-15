"use client";

import { useEffect, useMemo, useState } from "react";
import Chart from "@/app/components/Chart";
import Icon from "@/app/components/Icon";
import Loading from "@/app/components/Loading";
import { useMe } from "@/app/components/MeContext";
import { api, fmtDate, localDay, parseNum, useApi } from "@/lib/client";
import { fmtWeight, kgTo, toKg } from "@/lib/units";

// Body fat and tape measurements are hidden (SPEC.md §14), not gone: entries can still hold them.
// Saving a weigh-in never sends them, so it leaves them as they are; deleting one deletes the
// whole entry, hidden values included, and the confirmation says so.
type Entry = {
  id: number; date: string; weightKg: number | null; notes: string | null;
  bodyFatPct?: number | null; measurements?: Record<string, number> | null;
};
type Form = { weight: string; notes: string };

const EMPTY: Form = { weight: "", notes: "" };
const shown = (e: Entry) => e.weightKg != null || !!e.notes;

export default function BodyPage() {
  const { me } = useMe();
  const wu = me.weightUnit;
  const { data, error, loading, reload } = useApi<Entry[]>("/api/body");
  const [date, setDate] = useState(() => localDay());
  const [form, setForm] = useState<Form>(EMPTY);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [all, setAll] = useState(false);

  const current = data?.find(e => e.date === date);
  const savedWeight = current?.weightKg ?? null;
  const savedNotes = current?.notes ?? null;

  // Keyed on the saved values, not on the entry object: every reload brings new objects.
  const initial = useMemo<Form>(() => ({
    weight: savedWeight != null ? fmtWeight(savedWeight, wu) : "",
    notes: savedNotes ?? "",
  }), [savedWeight, savedNotes, wu]);

  // The form starts from what's saved for the picked date. Picking another date or saving resets
  // it; a reload that changes nothing here (deleting another entry) leaves what you typed alone.
  useEffect(() => { setForm(initial); }, [initial, date]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg(""); setErr("");
    // Send only what changed, so re-saving can't shift stored values through display rounding.
    const body: Record<string, unknown> = { date };
    const num = (s: string) => {
      const n = parseNum(s);
      if (s.trim() && n == null) throw new Error(`“${s}” isn't a number`);
      return n;
    };
    try {
      if (form.weight !== initial.weight) { const n = num(form.weight); body.weightKg = n != null ? toKg(n, wu) : null; }
      if (form.notes !== initial.notes) body.notes = form.notes.trim() || null;
      if (Object.keys(body).length === 1) { setMsg("Nothing changed"); return; }
      await api("/api/body", { body });
      await reload();
      setMsg("Saved");
    } catch (x) { setErr((x as Error).message); }
  }

  async function remove(en: Entry) {
    const hidden = [en.bodyFatPct != null && "body fat", Object.keys(en.measurements ?? {}).length > 0 && "tape measurements"]
      .filter(Boolean).join(" and ");
    const also = hidden ? ` The ${hidden} saved with it will be deleted too.` : "";
    if (!confirm(`Delete the entry for ${fmtDate(en.date)}?${also}`)) return;
    // The whole entry, including values this page no longer shows (tape, body fat).
    try { await api(`/api/body/${en.id}`, { method: "DELETE" }); await reload(); }
    catch (x) { setErr((x as Error).message); }
  }

  if (!data) return <Loading error={error} loading={loading} retry={reload} />;

  const dec1 = (v: number) => String(Math.round(v * 10) / 10);
  const points = data.flatMap(e => (e.weightKg != null ? [{ x: e.date, y: kgTo(e.weightKg, wu) }] : []));
  const recent = data.filter(shown).reverse();

  return (
    <div className="page">
      <div className="dash-header"><div><h1 className="dash-title">Body</h1></div></div>

      <form className="card section" onSubmit={save}>
        <div className="form-stack">
          <div className="form-grid-2">
            <div className="form-group"><label className="form-label" htmlFor="b-date">Date</label>
              <input id="b-date" type="date" className="form-input" value={date} max={localDay()} required onChange={e => { setDate(e.target.value); setMsg(""); }} /></div>
            <div className="form-group"><label className="form-label" htmlFor="b-weight">Weight ({wu})</label>
              <input id="b-weight" className="form-input" inputMode="decimal" value={form.weight} onChange={e => setForm({ ...form, weight: e.target.value })} /></div>
          </div>
          <div className="form-group"><label className="form-label" htmlFor="b-notes">Notes</label>
            <input id="b-notes" className="form-input" value={form.notes} maxLength={500} onChange={e => setForm({ ...form, notes: e.target.value })} /></div>
          {err && <p className="form-error">{err}</p>}
          <div className="flex gap-2 items-center">
            <button className="btn-primary">{current && shown(current) ? "Update entry" : "Save entry"}</button>
            {msg && <span className="text-muted" style={{ fontSize: 13 }}>{msg}</span>}
          </div>
        </div>
      </form>

      {points.length === 0 ? (
        <div className="empty-state"><div className="empty-state-title">No weigh-ins yet</div></div>
      ) : (
        <div className="card section">
          <div className="card-header">
            <span className="card-title">Body weight</span>
            <span className="row-sub">{dec1(points[points.length - 1].y)} {wu}</span>
          </div>
          <Chart points={points} fmt={dec1} width={380} height={170} label={p => `${fmtDate(p.x)} · ${dec1(p.y)} ${wu}`} />
        </div>
      )}

      {recent.length > 0 && (
        <div className="section">
          <div className="section-label">Entries</div>
          <div className="row-list">
            {(all ? recent : recent.slice(0, 10)).map(e => (
              <div key={e.id} className="row-card body-row">
                <button className="body-row-main" onClick={() => { setDate(e.date); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                  <span className="row-title">{fmtDate(e.date)}</span>
                  <span className="row-stats">
                    {e.weightKg != null && <span><b>{fmtWeight(e.weightKg, wu)}</b> {wu}</span>}
                  </span>
                  {e.notes && <span className="row-body">{e.notes}</span>}
                </button>
                <button className="icon-btn" aria-label={`Delete entry for ${fmtDate(e.date)}`} onClick={() => remove(e)}><Icon name="trash" size={14} /></button>
              </div>
            ))}
          </div>
          {!all && recent.length > 10 && <button className="btn-ghost btn-full" style={{ marginTop: 8 }} onClick={() => setAll(true)}>Show all {recent.length}</button>}
        </div>
      )}
    </div>
  );
}
