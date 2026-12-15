"use client";

import { useState } from "react";
import { useMe } from "@/app/components/MeContext";
import { api } from "@/lib/client";
import { describeSets } from "@/lib/system/loadouts";
import type { LoadoutPromptDTO } from "@/lib/types";

/**
 * SPEC §14: after a workout started from a loadout, when today's numbers differ from the loadout's,
 * asks whether to save them to it. Yes writes them; No leaves the loadout as it is.
 */
export default function LoadoutPrompt({ sessionId, prompt, workoutName }: {
  sessionId: number; prompt: LoadoutPromptDTO;
  /** The loadout's name shows only when the workout was renamed away from it. */
  workoutName?: string;
}) {
  const { me } = useMe();
  const [state, setState] = useState<"ask" | "saving" | "saved" | "kept">("ask");
  const [err, setErr] = useState("");

  async function save() {
    setState("saving"); setErr("");
    try {
      await api(`/api/sessions/${sessionId}/loadout`, { body: {} });
      setState("saved");
    } catch (e) { setErr((e as Error).message); setState("ask"); }
  }

  if (state === "saved") return <p className="loadout-prompt-done" role="status">Saved. {prompt.name} starts with these numbers next time.</p>;
  if (state === "kept") return <p className="loadout-prompt-done" role="status">{prompt.name} stays as it was.</p>;
  return (
    <section className="loadout-prompt" aria-labelledby="loadout-prompt-q">
      <h3 id="loadout-prompt-q" className="loadout-prompt-q">Save today&apos;s numbers to the loadout?</h3>
      {prompt.name !== workoutName && <p className="loadout-prompt-name">Loadout: {prompt.name}</p>}
      <ul className="loadout-changes">
        {prompt.changes.map((c, i) => (
          <li key={i}>
            <span className="lc-name">{c.exercise}</span>
            <span className="lc-nums">
              {c.before ? describeSets(c.before, me.weightUnit) : "No numbers yet"} → <b>{describeSets(c.today, me.weightUnit)}</b>
            </span>
          </li>
        ))}
      </ul>
      {err && <p className="form-error" role="alert">{err}</p>}
      <div className="loadout-prompt-actions">
        <button type="button" className="btn-secondary" onClick={() => setState("kept")} disabled={state === "saving"}>No</button>
        <button type="button" className="btn-primary" onClick={save} disabled={state === "saving"}>{state === "saving" ? "Saving…" : "Yes, save"}</button>
      </div>
    </section>
  );
}
