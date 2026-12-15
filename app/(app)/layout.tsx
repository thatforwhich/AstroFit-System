"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import ActivityPicker from "@/app/components/ActivityPicker";
import Icon from "@/app/components/Icon";
import { MeContext, type Me } from "@/app/components/MeContext";
import { ShellContext, type LiveWorkout } from "@/app/components/ShellContext";
import QuickCardio from "@/app/components/QuickCardio";
import { api, useApi } from "@/lib/client";
import { activeTab, BAR, DAILY_HREF, hidesBar, isActive, LOADOUTS_HREF, moreItems, splitHref } from "@/lib/nav";
import { isMuted, MUTE_EVENT, playSound, setMuted } from "@/lib/sound";
import type { RoutineDTO } from "@/lib/types";
import { AppSystemPopups } from "./system/Popups";
import "./shell.css";

// The app shell (SPEC.md §14): one phone-width column at every width, a bottom bar (Home, Quests,
// Train, Progress, More) and the Train and More sheets. Styles in ./shell.css.

type Live = LiveWorkout;
type SheetKind = "train" | "more";
const ROW_ICON = 20;

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { data: me, reload } = useApi<Me>("/api/me");
  const { data: active, reload: reloadActive } = useApi<{ session: Live | null }>("/api/sessions/active");
  // The open sheet, and the bar button that opened it: focus goes back there on close.
  const [sheet, setSheet] = useState<{ kind: SheetKind; from: HTMLElement } | null>(null);
  const [cardio, setCardio] = useState<number | "pick" | null>(null);
  // An object, so saving twice in a row restarts the notice's timer.
  const [notice, setNotice] = useState<{ text: string } | null>(null);
  const [hash, setHash] = useState("");
  const reveal = useRef<() => void>(() => {});

  const closeSheet = useCallback(() => setSheet(null), []);

  useEffect(() => { setSheet(null); reloadActive(); }, [path, reloadActive]);

  // Next's router doesn't report the #hash: read it on every navigation and on back/forward. A
  // #target on arrival is scrolled to once the page has loaded the data that renders it.
  useEffect(() => {
    const sync = () => setHash(window.location.hash);
    sync();
    reveal.current();
    if (window.location.hash) reveal.current = revealHash(window.location.hash);
    window.addEventListener("hashchange", sync);
    window.addEventListener("popstate", sync);
    return () => { window.removeEventListener("hashchange", sync); window.removeEventListener("popstate", sync); };
  }, [path]);
  useEffect(() => () => reveal.current(), []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(t);
  }, [notice]);

  /** Bar and sheet links: keep the lit tab right, and scroll even when only the #hash changes. */
  function follow(href: string) {
    const target = splitHref(href);
    setHash(target.hash);
    if (target.path !== path) return;
    reveal.current();
    if (target.hash) reveal.current = revealHash(target.hash);
    else window.scrollTo({ top: 0 });
  }

  function openSheet(kind: SheetKind, from: HTMLElement) {
    if (kind === "train") reloadActive();
    setSheet(s => (s?.kind === kind ? null : { kind, from }));
  }

  async function logout() {
    // Stop this device getting rest notifications after signing out.
    try {
      const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
      if (sub) {
        await api("/api/push/unsubscribe", { body: { endpoint: sub.endpoint } });
        await sub.unsubscribe();
      }
    } catch { /* Signing out matters more than this cleanup. */ }
    await api("/api/logout", { method: "POST" });
    // Full navigation so the router drops its cached signed-in pages.
    window.location.replace("/login");
  }

  if (!me) return <div className="loading" style={{ minHeight: "100dvh" }}>Loading…</div>;

  const inSession = hidesBar(path);
  const live = active?.session ?? null;
  const tab = activeTab(path + hash);

  return (
    <MeContext.Provider value={{ me, reloadMe: reload }}>
      <div className="shell">
        <main className={`shell-main ${inSession ? "in-session" : ""}`} inert={!!sheet}>
          {live && !inSession && (
            <Link href={`/session/${live.id}`} className="shell-live">
              <span className="shell-live-dot" aria-hidden />
              <span className="shell-live-text">Workout in progress: <b>{live.name}</b></span>
              <Icon name="chevron" />
            </Link>
          )}
          <ShellContext.Provider value={{ openTrain: from => openSheet("train", from), live }}>{children}</ShellContext.Provider>
        </main>

        {!inSession && (
          <nav className="shell-bar" aria-label="Main" inert={!!sheet}>
            <div className="shell-bar-inner">
              {BAR.map(item => {
                if (item.key === "train") return (
                  <button key={item.key} type="button" className={`shell-tab shell-train ${live ? "is-live" : ""}`}
                    onClick={e => openSheet("train", e.currentTarget)} aria-haspopup="dialog" aria-expanded={sheet?.kind === "train"}>
                    <span className="shell-train-disc"><Glyph name={live ? "play" : item.icon} size={26} /></span>
                    <span className="shell-tab-label">{live ? "Resume" : item.label}</span>
                  </button>
                );
                if (!item.href) return (
                  <button key={item.key} type="button" className={`shell-tab ${tab === item.key ? "is-active" : ""}`}
                    onClick={e => openSheet("more", e.currentTarget)} aria-haspopup="dialog" aria-expanded={sheet?.kind === "more"}>
                    <span className="shell-tab-icon"><Glyph name={item.icon} /></span>
                    <span className="shell-tab-label">{item.label}</span>
                  </button>
                );
                return (
                  <Link key={item.key} href={item.href} className={`shell-tab ${tab === item.key ? "is-active" : ""}`}
                    aria-current={tab === item.key ? "page" : undefined} onClick={() => follow(item.href!)}>
                    <span className="shell-tab-icon"><Glyph name={item.icon} /></span>
                    <span className="shell-tab-label">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </nav>
        )}

        {sheet?.kind === "train" && (
          <TrainSheet live={live} opener={sheet.from} onClose={closeSheet} onFollow={follow} onStartFailed={reloadActive}
            onCardio={() => { setSheet(null); setCardio("pick"); }} />
        )}
        {sheet?.kind === "more" && <MoreSheet me={me} path={path} opener={sheet.from} onClose={closeSheet} onFollow={follow} onLogout={logout} />}

        {cardio === "pick" && <ActivityPicker onClose={() => setCardio(null)} onPick={id => setCardio(id)} />}
        {typeof cardio === "number" && (
          <QuickCardio activityTypeId={cardio} onClose={() => setCardio(null)} onSaved={() => { setCardio(null); setNotice({ text: "Cardio logged." }); }} />
        )}
        <div className="shell-notice" role="status">{notice?.text}</div>
        <AppSystemPopups />
      </div>
    </MeContext.Provider>
  );
}

/**
 * A sheet that slides up from the bottom of the screen, over the bar (never under it). Tap the
 * backdrop, the close button or Escape to dismiss. Focus moves in and returns to the opener.
 */
function Sheet({ title, opener, onClose, children }: { title: string; opener: HTMLElement | null; onClose: () => void; children: React.ReactNode }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [onClose, opener]);

  return (
    <>
      <div className="shell-sheet-backdrop" onClick={onClose} aria-hidden />
      <div ref={panel} className="shell-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="shell-sheet-head">
          <h2 id={titleId} className="shell-sheet-title">{title}</h2>
          <button type="button" className="shell-sheet-close" onClick={onClose} aria-label="Close"><Icon name="x" size={20} /></button>
        </div>
        <div className="shell-sheet-body">{children}</div>
      </div>
    </>
  );
}

function TrainSheet({ live, opener, onClose, onFollow, onCardio, onStartFailed }: {
  live: Live | null; opener: HTMLElement | null; onClose: () => void; onFollow: (href: string) => void; onCardio: () => void;
  onStartFailed: () => void; // e.g. a workout was started elsewhere: refresh, so Resume shows
}) {
  const router = useRouter();
  const { data: loadouts, error } = useApi<RoutineDTO[]>(live ? null : "/api/routines");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  async function start(key: string, body: object) {
    if (busy) return;
    setBusy(key); setErr("");
    try {
      const s = await api<{ id: number }>("/api/sessions", { body });
      router.push(`/session/${s.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(null); onStartFailed(); }
  }

  // Own loadouts first, then the ones a Builder program made.
  const list = [...(loadouts ?? [])].sort((a, b) => Number(!!a.programId) - Number(!!b.programId));

  return (
    <Sheet title="Train" opener={opener} onClose={onClose}>
      {err && <p className="shell-sheet-error" role="alert">{err}</p>}
      {live ? (
        <>
          <Link href={`/session/${live.id}`} className="shell-big shell-resume" onClick={onClose}>
            <Icon name="play" size={ROW_ICON} />
            <span className="shell-row-text">Resume workout<small>{live.name}</small></span>
          </Link>
          <p className="shell-sheet-note">One workout at a time: finish this one to start another.</p>
        </>
      ) : (
        <>
          <button type="button" className="shell-big shell-start" onClick={() => start("empty", {})} disabled={!!busy}>
            <Icon name="plus" size={ROW_ICON} />
            <span className="shell-row-text">{busy === "empty" ? "Starting…" : "Start empty workout"}</span>
          </button>
          <h3 className="shell-sheet-label">Start a loadout</h3>
          {error ? <p className="shell-sheet-note">{error}</p>
            : !loadouts ? <p className="shell-sheet-note">Loading loadouts…</p>
            : list.length === 0 ? (
              <Link href={LOADOUTS_HREF} className="shell-row" onClick={onClose}>
                <Icon name="routines" size={ROW_ICON} />
                <span className="shell-row-text">No loadouts yet<small>Make one in Loadouts</small></span>
                <Icon name="chevron" />
              </Link>
            ) : list.map(r => (
              <button key={r.id} type="button" className="shell-row" onClick={() => start(`r${r.id}`, { routineId: r.id })} disabled={!!busy}>
                <Icon name="play" size={ROW_ICON} />
                <span className="shell-row-text">
                  {busy === `r${r.id}` ? "Starting…" : r.name}
                  <small>{r.blocks.map(b => b.exercise?.displayName ?? b.activity?.name).filter(Boolean).slice(0, 4).join(" · ") || "Empty"}</small>
                </span>
              </button>
            ))}
          <div className="shell-sheet-rule" />
        </>
      )}
      <button type="button" className="shell-row" onClick={onCardio}>
        <Icon name="run" size={ROW_ICON} />
        <span className="shell-row-text">Log cardio<small>Quick entry for a run, ride or row</small></span>
      </button>
      <Link href={DAILY_HREF} className="shell-row" onClick={() => { onFollow(DAILY_HREF); onClose(); }}>
        <Glyph name="scroll" size={ROW_ICON} />
        <span className="shell-row-text">Log daily quest<small>Push-ups, sit-ups, squats, plank</small></span>
      </Link>
    </Sheet>
  );
}

function MoreSheet({ me, path, opener, onClose, onFollow, onLogout }: {
  me: Me; path: string; opener: HTMLElement | null; onClose: () => void; onFollow: (href: string) => void; onLogout: () => void;
}) {
  const [muted, setMutedState] = useState(isMuted);
  useEffect(() => {
    const sync = () => setMutedState(isMuted());
    window.addEventListener(MUTE_EVENT, sync);
    window.addEventListener("storage", sync); // another tab flipped it
    return () => { window.removeEventListener(MUTE_EVENT, sync); window.removeEventListener("storage", sync); };
  }, []);

  function toggleSound() {
    setMuted(!muted);
    if (muted) playSound("quest"); // turning it on: let them hear it
  }

  return (
    <Sheet title="More" opener={opener} onClose={onClose}>
      <nav className="shell-more-grid" aria-label="Pages">
        {moreItems(me.isAdmin).map(i => (
          <Link key={i.href} href={i.href} onClick={() => { onFollow(i.href); onClose(); }} aria-current={isActive(path, i.href) ? "page" : undefined}
            className={`shell-more-item ${isActive(path, i.href) ? "is-active" : ""}`}>
            <Glyph name={i.icon} size={ROW_ICON} />
            <span>{i.label}</span>
          </Link>
        ))}
      </nav>
      <div className="shell-sheet-rule" />
      <button type="button" role="switch" aria-checked={!muted} className="shell-row" onClick={toggleSound}>
        <Glyph name={muted ? "mute" : "sound"} size={ROW_ICON} />
        <span className="shell-row-text">Sound effects<small>{muted ? "Off" : "On: quests and level-ups"}</small></span>
        <span className="shell-switch" aria-hidden />
      </button>
      <button type="button" className="shell-row" onClick={onLogout}>
        <Icon name="logout" size={ROW_ICON} />
        <span className="shell-row-text">Sign out<small>{me.username}</small></span>
      </button>
    </Sheet>
  );
}

/** Scrolls to the #hash target once it exists (pages render after their data loads). Returns a cancel. */
function revealHash(hash: string): () => void {
  let id = "";
  try { id = decodeURIComponent(hash.slice(1)); } catch { /* a malformed #hash: nothing to find */ }
  if (!id) return () => {};
  const go = () => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ block: "start" });
    return !!el;
  };
  if (go()) return () => {};
  const watch = new MutationObserver(() => { if (go()) stop(); });
  const timer = window.setTimeout(() => stop(), 5000);
  function stop() { watch.disconnect(); window.clearTimeout(timer); }
  watch.observe(document.body, { childList: true, subtree: true });
  return stop;
}

// Shell-only icons, drawn in the same 24px stroke style as app/components/Icon.
const GLYPHS: Record<string, React.ReactNode> = {
  // Home is the keep: a tower with battlements and an arched door.
  home: <><path d="M4 9h16V4h-3v2.5h-3V4h-4v2.5H7V4H4z" /><path d="M5 9v12h14V9" /><path d="M10 21v-4a2 2 0 0 1 4 0v4" /></>,
  scroll: <><rect x="3.5" y="3" width="17" height="4" rx="2" /><rect x="3.5" y="17" width="17" height="4" rx="2" /><path d="M6 7v10M18 7v10M9 10.5h6M9 13.5h4" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  sound: <><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" /></>,
  mute: <><path d="M11 5 6 9H3v6h3l5 4z" /><path d="m16 9 6 6M22 9l-6 6" /></>,
};

function Glyph({ name, size = 22 }: { name: string; size?: number }) {
  if (!GLYPHS[name]) return <Icon name={name} size={size} />;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {GLYPHS[name]}
    </svg>
  );
}
