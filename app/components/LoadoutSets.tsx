"use client";

import { useState } from "react";
import Icon from "./Icon";
import { Sheet } from "./Modal";
import { setLabels } from "./session/LiftCard";
import { parseNum } from "@/lib/client";
import { fmtWeight, toKg, type WeightUnit } from "@/lib/units";
import { blankSets, hasNumbers, isWarmup, MAX_LOADOUT_SETS, sameForEverySet, sharedNumbers } from "@/lib/system/loadouts";
import type { LoadoutSetDTO, SetKind } from "@/lib/types";

const KINDS: { kind: SetKind; label: string }[] = [
  { kind: "warmup", label: "Warm-up set" }, { kind: "normal", label: "Normal set" },
  { kind: "drop", label: "Drop set" }, { kind: "failure", label: "Failure set" },
];

/**
 * A loadout exercise's own numbers (SPEC §14): weight × reps for each set, or, with "Same for
 * every set", one weight × reps for all the working sets. Starting the loadout fills the workout
 * with exactly these. Weights are shown and typed in the user's unit and kept in kg.
 */
export default function LoadoutSets({ sets, setsCount, unit, addedWeight, onChange }: {
  sets: LoadoutSetDTO[] | null | undefined;
  /** Shown as blank sets while the block has no numbers. */
  setsCount: number;
  unit: WeightUnit;
  /** Bodyweight exercises: the weight is added weight. */
  addedWeight: boolean;
  onChange: (sets: LoadoutSetDTO[]) => void;
}) {
  const rows = sets?.length ? sets : blankSets(setsCount);
  const [same, setSame] = useState(() => sharedNumbers(rows) != null);
  const [sheet, setSheet] = useState<number | null>(null);
  const warmups = rows.filter(isWarmup);
  const work = rows.filter(s => !isWarmup(s));
  const labels = setLabels(rows);

  const put = (i: number, p: Partial<LoadoutSetDTO>) => onChange(rows.map((s, j) => (j === i ? { ...s, ...p } : s)));
  // Rewrites the working sets from the shortcut's line; what isn't given stays as the first working set has it.
  const shared = (p: { count?: number; weightKg?: number | null; reps?: number | null }) => {
    const first = work[0] ?? { weightKg: null, reps: null };
    onChange(sameForEverySet(warmups, p.count ?? (work.length || 1),
      p.weightKg !== undefined ? p.weightKg : first.weightKg, p.reps !== undefined ? p.reps : first.reps));
  };
  const canRemove = (i: number) => isWarmup(rows[i]) || work.length > 1;
  const remove = (i: number) => canRemove(i) && onChange(rows.filter((_, j) => j !== i));
  function add() {
    const like = [...rows].reverse().find(s => !isWarmup(s));
    onChange([...rows, { kind: "normal", weightKg: like?.weightKg ?? null, reps: like?.reps ?? null }]);
  }
  function setKind(i: number, kind: SetKind) {
    put(i, { kind });
    // A set that joins the working sets (or becomes drop or failure) may not match the shared line, so
    // the shortcut turns off; warm-ups sit outside it.
    if (kind !== "warmup") setSame(false);
  }
  function toggleSame(on: boolean) {
    setSame(on);
    if (on && !sharedNumbers(rows)) shared({}); // every working set takes the first one's numbers
  }

  const row = (s: LoadoutSetDTO, i: number) => (
    <div key={i} className={`ls-row kind-${s.kind}`}>
      <button type="button" className="set-label" onClick={() => setSheet(i)} aria-label={`Set ${labels[i]}: type or delete`}>{labels[i]}</button>
      <NumField value={s.weightKg} kind="weight" unit={unit} label={`Set ${labels[i]} weight`} onCommit={v => put(i, { weightKg: v })} />
      <span className="ls-x" aria-hidden>×</span>
      <NumField value={s.reps} kind="reps" unit={unit} label={`Set ${labels[i]} reps`} onCommit={v => put(i, { reps: v })} />
      <button type="button" className="icon-btn" onClick={() => remove(i)} disabled={!canRemove(i)} aria-label={`Remove set ${labels[i]}`}>
        <Icon name="x" size={16} />
      </button>
    </div>
  );

  const open = sheet != null ? rows[sheet] : undefined;
  return (
    <div className="ls">
      <label className="check-row ls-same">
        <input type="checkbox" checked={same} onChange={e => toggleSame(e.target.checked)} /> Same for every set
      </label>
      <div className="ls-row ls-head" aria-hidden>
        <span>{same ? "Sets" : "Set"}</span><span>{addedWeight ? `+${unit}` : unit}</span><span /><span>Reps</span><span />
      </div>
      {rows.map((s, i) => (same && !isWarmup(s) ? null : row(s, i)))}
      {same ? (
        <div className="ls-row">
          <NumField value={work.length} kind="count" unit={unit} label="Working sets" onCommit={v => v != null && shared({ count: v })} />
          <NumField value={work[0]?.weightKg ?? null} kind="weight" unit={unit} label="Weight for every set" onCommit={v => shared({ weightKg: v })} />
          <span className="ls-x" aria-hidden>×</span>
          <NumField value={work[0]?.reps ?? null} kind="reps" unit={unit} label="Reps for every set" onCommit={v => shared({ reps: v })} />
          <span />
        </div>
      ) : (
        <button type="button" className="add-set-btn" onClick={add} disabled={rows.length >= MAX_LOADOUT_SETS}>+ Add set</button>
      )}
      {!hasNumbers(rows) && <p className="ls-hint">No numbers yet: the workout fills from last time.</p>}

      {open && sheet != null && (
        <Sheet title={`Set ${labels[sheet]}`} onClose={() => setSheet(null)} actions={[
          ...KINDS.map(k => ({
            label: `${k.kind === open.kind ? "✓ " : ""}${k.label}`,
            onClick: () => setKind(sheet, k.kind),
            // A loadout keeps at least one working set.
            hidden: k.kind === "warmup" && !isWarmup(open) && work.length <= 1,
          })),
          { label: "Delete set", danger: true, onClick: () => remove(sheet), hidden: !canRemove(sheet) },
        ]} />
      )}
    </div>
  );
}

/**
 * A number typed in the user's terms. It reports each value as it's typed (weights in kg), and
 * shows the stored value, formatted, once it loses focus.
 */
function NumField({ value, kind, unit, label, onCommit }: {
  value: number | null; kind: "weight" | "reps" | "count"; unit: WeightUnit; label: string; onCommit: (v: number | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = value == null ? "" : kind === "weight" ? fmtWeight(value, unit) : String(value);
  function change(raw: string) {
    const t = kind === "weight" ? raw.replace(/[^\d.,]/g, "") : raw.replace(/\D/g, "");
    setDraft(t);
    const n = parseNum(t);
    if (n == null) {
      if (t === "" && kind !== "count") onCommit(null); // cleared; a set count can't be blank
      return;
    }
    if (kind === "weight") onCommit(toKg(n, unit));
    else if (kind === "reps") onCommit(Math.round(n) || null); // 0 reps is no number
    else onCommit(Math.round(n)); // the shortcut keeps at least one set
  }
  return (
    <input className="set-input" inputMode={kind === "weight" ? "decimal" : "numeric"} aria-label={label} placeholder="–"
      value={draft ?? shown} onFocus={() => setDraft(shown)} onChange={e => change(e.target.value)} onBlur={() => setDraft(null)} />
  );
}
