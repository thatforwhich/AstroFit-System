"use client";

// Keeps the screen on during a live workout (SPEC.md §13) with the Screen Wake Lock API, and the
// setting that turns it off. Feature-detected: without the API (or without HTTPS) nothing happens
// and the screen sleeps as it always did. Nothing here throws.
// The GPS tracker holds its own lock while it records a run. Each request gets its own sentinel,
// so releasing one never drops the other.

import { useEffect, useSyncExternalStore } from "react";

const KEY = "astrofit:keep-screen-on";
/** Fired on window when the setting changes, so the switch and an open workout stay in sync. */
export const KEEP_SCREEN_ON_EVENT = "astrofit:keep-screen-on";

/** The stored value → the setting. On unless it was turned off. */
export function parseKeepScreenOn(stored: string | null): boolean {
  return stored !== "0";
}

/**
 * The choice made on this page when storage wouldn't keep it (blocked or full). It lasts the visit,
 * or until another tab saves one, which is newer.
 */
let unsaved: boolean | null = null;

export function keepScreenOn(): boolean {
  if (typeof window === "undefined") return true;
  if (unsaved !== null) return unsaved;
  try { return parseKeepScreenOn(window.localStorage.getItem(KEY)); } catch { return true; }
}

export function setKeepScreenOn(on: boolean): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, on ? "1" : "0"); unsaved = null; } catch {
    unsaved = on;
    window.addEventListener("storage", takeSavedChoice); // the same listener is only added once
  }
  window.dispatchEvent(new CustomEvent(KEEP_SCREEN_ON_EVENT, { detail: on }));
}

/** Another tab saved the setting (or cleared storage): use that, and tell the switches on screen. */
function takeSavedChoice(e: StorageEvent) {
  if (unsaved === null || (e.key !== KEY && e.key !== null)) return;
  unsaved = null;
  window.dispatchEvent(new CustomEvent(KEEP_SCREEN_ON_EVENT, { detail: keepScreenOn() }));
}

type Sentinel = {
  readonly released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: "release", listener: () => void): void;
};

/** The parts of the browser holdScreenOn uses, so tests can pass fakes. */
export type WakeLockEnv = {
  wakeLock?: { request(type: "screen"): Promise<Sentinel> };
  document: {
    readonly visibilityState: string;
    addEventListener(type: "visibilitychange", listener: () => void): void;
    removeEventListener(type: "visibilitychange", listener: () => void): void;
  };
  /** The clock, in ms. Date.now unless a test passes its own. */
  now?: () => number;
};

function browserEnv(): WakeLockEnv | null {
  if (typeof navigator === "undefined" || typeof document === "undefined") return null;
  return { wakeLock: "wakeLock" in navigator ? navigator.wakeLock : undefined, document };
}

function quietly(f: () => Promise<unknown>) {
  try { f().catch(() => {}); } catch { /* ignore */ }
}

/**
 * How many times in a row the browser may let go while the page is on screen before we stop
 * asking. "In a row" means each lock went before it had held for HELD_MS; a lock that held that
 * long starts the count over, so a long workout never runs out of asks.
 */
const MAX_DROPS = 3;
const HELD_MS = 60_000;

/**
 * Keeps the screen on until the returned function is called.
 * The browser drops the lock whenever the page is hidden (screen off, another app), so this lets
 * go of it then too and asks again each time the page is visible again.
 */
export function holdScreenOn(env: WakeLockEnv | null = browserEnv()): () => void {
  const wakeLock = env?.wakeLock;
  if (!env || !wakeLock) return () => {};
  const doc = env.document;
  const now = env.now ?? Date.now;
  let sentinel: Sentinel | null = null;
  let pending = false; // a request is on its way
  let stale = false;   // the page was hidden while it was, so what it brings back may be gone already
  let stopped = false;
  let drops = 0;       // the browser let go while the page was on screen, in a row

  const letGo = (s: Sentinel | null) => { if (s && s.released !== true) quietly(() => s.release()); };

  // The browser let go on its own, after holding the lock for `heldFor` ms. While the page is
  // still on screen, ask again straight away (once hidden, ask() waits); a browser that keeps
  // letting go at once (battery saver) gets its way until the page is next shown.
  const dropped = (heldFor: number) => {
    if (heldFor >= HELD_MS) drops = 0;
    if (++drops <= MAX_DROPS) ask();
  };

  const settle = (s: Sentinel | null) => {
    pending = false;
    const hiddenMeanwhile = stale;
    stale = false;
    if (s && (stopped || hiddenMeanwhile)) letGo(s);
    else if (s?.released === true) dropped(0); // let go before it even got here
    else if (s) {
      sentinel = s;
      const since = now();
      // Older browsers have no `released`: the event is how they say they let go.
      try {
        s.addEventListener?.("release", () => {
          if (sentinel !== s) return; // we let go ourselves (hidden or stopped)
          sentinel = null;
          dropped(now() - since);
        });
      } catch { /* ignore */ }
    }
    // Shown again while the request was out: ask afresh (nothing happens while still hidden).
    if (hiddenMeanwhile) ask();
  };

  const ask = (): void => {
    if (stopped || pending || doc.visibilityState !== "visible") return;
    if (sentinel && sentinel.released !== true) return;
    pending = true;
    Promise.resolve()
      .then(() => wakeLock.request("screen"))
      // Refused (battery saver, no HTTPS): try again next time the page is shown.
      .then(settle, () => settle(null));
  };

  const onVisibility = () => {
    if (doc.visibilityState === "visible") { drops = 0; return ask(); }
    // Hidden: the browser lets go of the lock, so drop ours rather than wait to be told.
    const s = sentinel;
    sentinel = null;
    letGo(s);
    if (pending) stale = true;
  };

  doc.addEventListener("visibilitychange", onVisibility);
  ask();

  return () => {
    if (stopped) return;
    stopped = true;
    doc.removeEventListener("visibilitychange", onVisibility);
    const s = sentinel;
    sentinel = null;
    letGo(s);
  };
}

function subscribe(onChange: () => void) {
  window.addEventListener(KEEP_SCREEN_ON_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(KEEP_SCREEN_ON_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** The "Keep the screen on during workouts" setting, live. */
export function useKeepScreenOn(): boolean {
  return useSyncExternalStore(subscribe, keepScreenOn, () => true);
}

/** Keeps the screen on while `active`, unless the setting is off. */
export function useScreenWakeLock(active: boolean): void {
  const enabled = useKeepScreenOn();
  useEffect(() => (active && enabled ? holdScreenOn() : undefined), [active, enabled]);
}
