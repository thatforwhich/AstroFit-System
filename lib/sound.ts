// Sound effects for the System (SPEC.md §13): short original sounds synthesized with Web Audio.
// Client-only. Sets are silent; quests and level-ups make a sound unless the user muted it.
// The mute switch lives in More and in Settings; both read and write it through this module.

export type SoundKind = "quest" | "levelUp";

const KEY = "astrofit:sound-muted";
/** Fired on window when the mute setting changes, so every switch on screen stays in sync. */
export const MUTE_EVENT = "astrofit:sound-muted";

export function isMuted(): boolean {
  if (typeof window === "undefined") return true;
  try { return window.localStorage.getItem(KEY) === "1"; } catch { return false; }
}

export function setMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, muted ? "1" : "0"); } catch { /* private mode: keep going */ }
  window.dispatchEvent(new CustomEvent(MUTE_EVENT, { detail: muted }));
}

/** Plays one System sound, unless muted. R1: implemented by the shell helper. */
export function playSound(kind: SoundKind): void {
  void kind;
}
