"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CreateExercise, muscleLabel } from "@/app/components/ExercisePicker";
import { useApi } from "@/lib/client";
import { EQUIPMENT, MUSCLES } from "@/lib/exerciseSeed";
import { dayShort } from "@/lib/system/display";
import { localDay } from "@/lib/tz";
import type { ExerciseDTO } from "@/lib/types";

type Ex = ExerciseDTO & { timesDone: number; lastDone: string | null };

export default function ExercisesPage() {
  const router = useRouter();
  const { data } = useApi<Ex[]>("/api/exercises");
  const [q, setQ] = useState("");
  const [muscle, setMuscle] = useState<string | null>(null);
  const [equip, setEquip] = useState<string | null>(null);
  const [sort, setSort] = useState<"name" | "used">("name");
  const [creating, setCreating] = useState(false);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const l = (data ?? []).filter(e =>
      (!muscle || e.primary.includes(muscle) || e.secondary.includes(muscle)) && (!equip || e.equipment === equip) &&
      words.every(w => e.displayName.toLowerCase().includes(w)));
    return sort === "used" ? [...l].sort((a, b) => b.timesDone - a.timesDone || a.displayName.localeCompare(b.displayName)) : l;
  }, [data, q, muscle, equip, sort]);

  return (
    <div className="page">
      <div className="dash-header">
        <div><h1 className="dash-title">Exercises</h1><p className="dash-subtitle">{data?.length ?? "…"} in your library</p></div>
        <button className="btn-primary" onClick={() => setCreating(true)}>+ New</button>
      </div>
      {/* Compact (R6): search and sort on one row, muscle and equipment as two pickers, then one flat list. */}
      <div className="ex-filters">
        <input className="form-input" type="search" placeholder="Search" aria-label="Search exercises" value={q} onChange={e => setQ(e.target.value)} />
        <div className="seg" role="group" aria-label="Sort">
          <button className={sort === "name" ? "on" : ""} aria-pressed={sort === "name"} onClick={() => setSort("name")}>A–Z</button>
          <button className={sort === "used" ? "on" : ""} aria-pressed={sort === "used"} onClick={() => setSort("used")}>Most used</button>
        </div>
        <select className="form-select" aria-label="Muscle" value={muscle ?? ""} onChange={e => setMuscle(e.target.value || null)}>
          <option value="">All muscles</option>
          {MUSCLES.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <select className="form-select" aria-label="Equipment" value={equip ?? ""} onChange={e => setEquip(e.target.value || null)}>
          <option value="">Any equipment</option>
          {EQUIPMENT.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>
      {!data ? <div className="loading">Loading…</div> : !list.length ? (
        <div className="empty-state"><div className="empty-state-desc">No exercises match.</div></div>
      ) : (
        <ul className="list">
          {list.map(e => (
            <li key={e.id}>
              <Link href={`/exercises/${e.id}`} className="list-row ex-row">
                <div>
                  <div className="list-title">{e.displayName}{!e.isBuiltin && <span className="badge badge-purple ex-custom">Custom</span>}</div>
                  <div className="list-sub">{e.primary.map(muscleLabel).join(", ") || "—"}{e.timesDone > 0 && e.lastDone && <> · last {dayShort(localDay(e.lastDone, tz))}</>}</div>
                </div>
                {e.timesDone > 0 && <div className="list-val">{e.timesDone}<small>{e.timesDone === 1 ? "time" : "times"}</small></div>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && <CreateExercise initialName={q} onClose={() => setCreating(false)} onCreated={e => router.push(`/exercises/${e.id}`)} />}
    </div>
  );
}
