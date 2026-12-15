// Sound effects for the System (SPEC.md §13): short original sounds synthesized with Web Audio.
// Client-only. Sets are silent; quests and level-ups make a sound unless the user muted it.
// The mute switch lives in More and in Settings; both read and write it through this module.

export type SoundKind = "quest" | "levelUp";

const KEY = "astrofit:sound-muted";
/** Fired on window when the mute setting changes, so every switch on screen stays in sync. */
export const MUTE_EVENT = "astrofit:sound-muted";

/**
 * The choice made on this page when storage wouldn't keep it (blocked or full). It lasts the visit,
 * or until another tab saves one, which is newer.
 */
let unsaved: boolean | null = null;

export function isMuted(): boolean {
  if (typeof window === "undefined") return true;
  if (unsaved !== null) return unsaved;
  try { return window.localStorage.getItem(KEY) === "1"; } catch { return false; }
}

/** Muting also cuts off a sound that is still playing. */
export function setMuted(muted: boolean): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, muted ? "1" : "0"); unsaved = null; } catch {
    unsaved = muted;
    window.addEventListener("storage", takeSavedChoice); // the same listener is only added once
  }
  if (muted) hush();
  window.dispatchEvent(new CustomEvent(MUTE_EVENT, { detail: muted }));
}

/** Another tab saved the setting (or cleared storage): use that, and tell the switches on screen. */
function takeSavedChoice(e: StorageEvent) {
  if (unsaved === null || (e.key !== KEY && e.key !== null)) return;
  unsaved = null;
  const muted = isMuted();
  if (muted) hush();
  window.dispatchEvent(new CustomEvent(MUTE_EVENT, { detail: muted }));
}

/** Silences everything playing now: every sound goes out through the one limiter. */
function hush() {
  const l = limiter;
  limiter = null; // the next sound builds a fresh one
  try { l?.disconnect(); } catch { /* ignore */ }
}

/**
 * Plays one System sound, unless muted. Never throws: without Web Audio, or while the browser
 * still blocks audio (no tap on the page yet), it stays silent rather than playing late.
 */
export function playSound(kind: SoundKind): void {
  if (typeof window === "undefined" || isMuted()) return;
  try {
    const ac = context();
    if (!ac) return;
    const play = () => {
      try {
        const seconds = (kind === "levelUp" ? levelUp : questToll)(ac, ac.currentTime + 0.03);
        // A running context keeps the audio output open (battery): let it go once all sounds are over.
        quietAt = Math.max(quietAt, Date.now() + (seconds + 0.5) * 1000);
        clearTimeout(idle);
        idle = setTimeout(() => {
          try {
            suspending = true;
            ac.suspend().catch(() => {}).finally(() => { suspending = false; });
          } catch { suspending = false; }
        }, quietAt - Date.now());
      } catch { /* stay silent */ }
    };
    if (ac.state === "running" && !suspending) return play();
    // A new context starts suspended (Firefox always, others until the first tap). Play if it
    // starts right away; a sound that only gets going on some later tap would be out of place.
    const asked = Date.now();
    ac.resume().then(() => { if (Date.now() - asked < 1500 && !isMuted()) play(); }, () => {});
  } catch { /* Sound is a nicety: never break the page over it. */ }
}

let ctx: AudioContext | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let quietAt = 0;
let suspending = false;

function context(): AudioContext | null {
  if (ctx) return ctx;
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  ctx = new Ctor();
  return ctx;
}

// ── Synthesis ──
// A bell is a handful of sine partials at inharmonic ratios, each dying away exponentially, the
// high ones first. The ratios follow a tuned bell's hum, prime, tierce, quint and nominal; the
// pitches sit low but with enough partials above 300 Hz to carry on a phone speaker.

type BellPartial = { ratio: number; gain: number; decay: number; detune?: number };

const TOLL: BellPartial[] = [
  { ratio: 0.5, gain: 0.34, decay: 2.6 },             // hum
  { ratio: 1, gain: 0.44, decay: 2.3 },               // prime
  { ratio: 1, gain: 0.2, decay: 2, detune: 5 },       // a slow beat against the prime
  { ratio: 1.183, gain: 0.3, decay: 1.7 },            // tierce (minor third)
  { ratio: 1.506, gain: 0.18, decay: 1.3 },           // quint
  { ratio: 2, gain: 0.55, decay: 1.8 },               // nominal: sets the pitch you hear
  { ratio: 2, gain: 0.2, decay: 1.5, detune: -4 },
  { ratio: 2.514, gain: 0.2, decay: 1 },
  { ratio: 2.662, gain: 0.16, decay: 0.85 },
  { ratio: 3.011, gain: 0.14, decay: 0.7 },
  { ratio: 4.166, gain: 0.08, decay: 0.42 },
  { ratio: 5.433, gain: 0.045, decay: 0.26 },
];

let limiter: DynamicsCompressorNode | null = null;

/**
 * Input for one sound lasting about `seconds`: its level, a soft low-pass so nothing is harsh,
 * then one shared limiter in case sounds overlap. Unhooked again once the sound is over.
 */
function output(ac: AudioContext, level: number, brightness: number, seconds: number): AudioNode {
  if (!limiter) {
    limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 6;
    limiter.connect(ac.destination);
  }
  const gain = ac.createGain();
  gain.gain.value = level;
  const tone = ac.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = brightness;
  tone.Q.value = 0.5;
  gain.connect(tone).connect(limiter);
  setTimeout(() => { gain.disconnect(); tone.disconnect(); }, (seconds + 1) * 1000);
  return gain;
}

function bell(ac: AudioContext, out: AudioNode, at: number, prime: number, level: number, stretch: number) {
  for (const p of TOLL) {
    const osc = ac.createOscillator();
    const env = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = prime * p.ratio;
    if (p.detune) osc.detune.value = p.detune;
    const end = at + p.decay * stretch;
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(p.gain * level, at + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(env).connect(out);
    osc.start(at);
    osc.stop(end + 0.05);
    osc.onended = () => { osc.disconnect(); env.disconnect(); };
  }
  // The strike: a very short, muffled knock of noise, felt more than heard.
  const len = Math.floor(ac.sampleRate * 0.04);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const knock = ac.createBufferSource();
  knock.buffer = buf;
  const muffle = ac.createBiquadFilter();
  muffle.type = "lowpass";
  muffle.frequency.value = prime * 4;
  const kg = ac.createGain();
  kg.gain.value = 0.12 * level;
  knock.connect(muffle).connect(kg).connect(out);
  knock.start(at);
  knock.onended = () => { knock.disconnect(); muffle.disconnect(); kg.disconnect(); };
}

/** Quest cleared: one deep toll, about two seconds. Returns how long it runs, in seconds. */
function questToll(ac: AudioContext, at: number): number {
  bell(ac, output(ac, 0.5, 2600, 2.7), at, 164.8, 1, 1); // E3
  return 2.7;
}

/** Level up, rank up, trial cleared: two rising tolls, the second a fifth up, then a shimmer. */
function levelUp(ac: AudioContext, at: number): number {
  const out = output(ac, 0.42, 4200, 3.7);
  bell(ac, out, at, 196, 0.8, 0.85);           // G3
  const second = at + 0.34;
  bell(ac, out, second, 293.7, 1, 1.25);       // D4
  // Shimmer: quiet high partials of the second toll, swelling and fading with a slow tremolo.
  const env = ac.createGain();
  env.gain.setValueAtTime(0.0001, second);
  env.gain.exponentialRampToValueAtTime(0.1, second + 0.4);
  env.gain.exponentialRampToValueAtTime(0.0001, second + 2.3);
  const trem = ac.createGain();
  trem.gain.value = 0.65;
  const lfo = ac.createOscillator();
  lfo.frequency.value = 6;
  const depth = ac.createGain();
  depth.gain.value = 0.35;
  lfo.connect(depth).connect(trem.gain);
  trem.connect(env).connect(out);
  const stop = second + 2.4;
  const nodes: AudioNode[] = [lfo, depth, trem, env];
  for (const [ratio, gain] of [[4, 1], [5.04, 0.7], [6.01, 0.5], [8.02, 0.3]]) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = "sine";
    osc.frequency.value = 293.7 * ratio;
    g.gain.value = gain;
    osc.connect(g).connect(trem);
    osc.start(second);
    osc.stop(stop);
    nodes.push(osc, g);
  }
  lfo.start(second);
  lfo.stop(stop);
  // Everything stops together: unhook the whole shimmer.
  lfo.onended = () => nodes.forEach(n => n.disconnect());
  return 3.7;
}
