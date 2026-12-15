import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// lib/sound.ts keeps its AudioContext and the mute choice in module state, so each test loads a
// fresh copy of the module.
async function load() {
  vi.resetModules();
  return import("../sound");
}

function storage(opts: { failWrites?: boolean } = {}) {
  const store = new Map<string, string>();
  return {
    store,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (opts.failWrites) throw new Error("storage full");
        store.set(k, v);
      },
    },
  };
}

/** Just enough Web Audio to build the sounds and see what is plugged into what. */
function fakeAudio() {
  const nodes: FakeNode[] = [];
  const destination = { kind: "destination" };
  class FakeParam {
    value = 0;
    setValueAtTime() { return this; }
    exponentialRampToValueAtTime() { return this; }
  }
  class FakeNode {
    outputs = new Set<unknown>();
    onended: (() => void) | null = null;
    gain = new FakeParam(); frequency = new FakeParam(); detune = new FakeParam(); Q = new FakeParam();
    threshold = new FakeParam(); ratio = new FakeParam();
    type = ""; buffer: unknown = null;
    constructor(readonly kind: string) { nodes.push(this); }
    connect<T>(to: T): T { this.outputs.add(to); return to; }
    disconnect() { this.outputs.clear(); }
    start() {}
    stop() {}
  }
  class FakeContext {
    state = "running"; currentTime = 0; sampleRate = 8000; destination = destination;
    createGain() { return new FakeNode("gain"); }
    createBiquadFilter() { return new FakeNode("filter"); }
    createDynamicsCompressor() { return new FakeNode("limiter"); }
    createOscillator() { return new FakeNode("oscillator"); }
    createBufferSource() { return new FakeNode("source"); }
    createBuffer(_channels: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
    resume() { this.state = "running"; return Promise.resolve(); }
    suspend() { this.state = "suspended"; return Promise.resolve(); }
  }
  return { AudioContext: FakeContext, nodes, destination };
}

describe("sound: the mute switch", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("is stored on this device and announced so every switch follows", async () => {
    const s = storage();
    const win = Object.assign(new EventTarget(), { localStorage: s.localStorage });
    vi.stubGlobal("window", win);
    const { MUTE_EVENT, isMuted, setMuted } = await load();
    const seen: unknown[] = [];
    win.addEventListener(MUTE_EVENT, e => seen.push((e as CustomEvent).detail));

    expect(isMuted()).toBe(false);
    setMuted(true);
    expect(isMuted()).toBe(true);
    expect(s.store.get("astrofit:sound-muted")).toBe("1");
    setMuted(false);
    expect(isMuted()).toBe(false);
    expect(seen).toEqual([true, false]);
  });

  it("keeps the choice for the rest of the visit when storage can't save it", async () => {
    const s = storage({ failWrites: true });
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: s.localStorage }));
    const { isMuted, setMuted } = await load();

    setMuted(true);
    expect(isMuted()).toBe(true);
    setMuted(false);
    expect(isMuted()).toBe(false);
  });

  it("takes a choice another tab saved over the one this tab couldn't, and says so", async () => {
    const s = storage({ failWrites: true });
    const win = Object.assign(new EventTarget(), { localStorage: s.localStorage });
    vi.stubGlobal("window", win);
    const { MUTE_EVENT, isMuted, setMuted } = await load();
    const seen: unknown[] = [];
    win.addEventListener(MUTE_EVENT, e => seen.push((e as CustomEvent).detail));

    setMuted(true);
    expect(isMuted()).toBe(true);
    s.store.set("astrofit:sound-muted", "0"); // another tab turns the sound back on
    win.dispatchEvent(Object.assign(new Event("storage"), { key: "astrofit:sound-muted" }));
    expect(isMuted()).toBe(false);
    expect(seen).toEqual([true, false]); // the switches on screen follow
  });

  it("cuts off a sound that is still playing, and the next sound still plays", async () => {
    const audio = fakeAudio();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { AudioContext: audio.AudioContext, ...storage() }));
    const { playSound, setMuted } = await load();
    const limiters = () => audio.nodes.filter(n => n.kind === "limiter");

    playSound("levelUp");
    expect(limiters()).toHaveLength(1);
    expect(limiters()[0].outputs.has(audio.destination)).toBe(true);

    setMuted(true); // mid-sound
    expect(limiters()[0].outputs.size).toBe(0);
    playSound("quest"); // muted: nothing new
    expect(limiters()).toHaveLength(1);

    setMuted(false);
    playSound("quest");
    expect(limiters()).toHaveLength(2);
    expect(limiters()[1].outputs.has(audio.destination)).toBe(true);
  });

  it("unhooks the level-up shimmer once it has played", async () => {
    const audio = fakeAudio();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { AudioContext: audio.AudioContext, ...storage() }));
    const { playSound } = await load();

    playSound("levelUp");
    // The shimmer: high partials of the second toll (D4, 293.7 Hz).
    const ratios = [4, 5.04, 6.01, 8.02];
    const shimmer = audio.nodes.filter(n => n.kind === "oscillator" && ratios.some(r => Math.abs(n.frequency.value - 293.7 * r) < 1e-6));
    expect(shimmer).toHaveLength(4);
    // The shimmer's tremolo oscillator is the 6 Hz one; it ends last and unhooks the rest.
    const lfo = audio.nodes.find(n => n.kind === "oscillator" && n.frequency.value === 6)!;
    lfo.onended?.();
    for (const osc of shimmer) expect(osc.outputs.size).toBe(0);
    expect(lfo.outputs.size).toBe(0);
  });

  it("unhooks every node of a sound once it has played", async () => {
    const audio = fakeAudio();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { AudioContext: audio.AudioContext, ...storage() }));
    const { playSound } = await load();

    playSound("quest");
    playSound("levelUp");
    for (const n of audio.nodes) n.onended?.(); // every source has played out
    vi.advanceTimersByTime(5000);
    // Only the shared limiter stays plugged in, ready for the next sound.
    expect(audio.nodes.filter(n => n.outputs.size > 0).map(n => n.kind)).toEqual(["limiter"]);
  });

  it("does nothing, and doesn't throw, without Web Audio", async () => {
    vi.stubGlobal("window", Object.assign(new EventTarget(), storage()));
    const { playSound, setMuted } = await load();
    expect(() => playSound("levelUp")).not.toThrow();
    expect(() => setMuted(true)).not.toThrow();
  });
});
