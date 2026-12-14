import { afterEach, describe, expect, it, vi } from "vitest";
import { KEEP_SCREEN_ON_EVENT, holdScreenOn, keepScreenOn, parseKeepScreenOn, setKeepScreenOn, type WakeLockEnv } from "../wakeLock";

const flush = () => new Promise(r => setTimeout(r, 0));

/** A sentinel like the browser's: `drop()` is the browser letting go when the page is hidden. */
class FakeSentinel {
  released = false;
  private listeners: (() => void)[] = [];
  release = vi.fn(async () => this.drop());
  addEventListener(_type: "release", listener: () => void) { this.listeners.push(listener); }
  drop() {
    if (this.released) return;
    this.released = true;
    this.listeners.forEach(l => l());
  }
}

function fakeDoc(state: "visible" | "hidden" = "visible") {
  const listeners = new Set<() => void>();
  return {
    visibilityState: state as string,
    listeners,
    addEventListener: (_type: "visibilitychange", l: () => void) => { listeners.add(l); },
    removeEventListener: (_type: "visibilitychange", l: () => void) => { listeners.delete(l); },
    show(s: "visible" | "hidden") { this.visibilityState = s; listeners.forEach(l => l()); },
  };
}

function fakeBrowser(state: "visible" | "hidden" = "visible") {
  const sentinels: FakeSentinel[] = [];
  const request = vi.fn(async (_type: "screen") => { const s = new FakeSentinel(); sentinels.push(s); return s; });
  const document = fakeDoc(state);
  const env: WakeLockEnv = { wakeLock: { request }, document };
  return { env, request, sentinels, document };
}

describe("keep the screen on: the setting", () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it("is on unless it was turned off", () => {
    expect(parseKeepScreenOn(null)).toBe(true);
    expect(parseKeepScreenOn("1")).toBe(true);
    expect(parseKeepScreenOn("0")).toBe(false);
  });

  it("is stored on this device and announced so every switch follows", () => {
    const store = new Map<string, string>();
    const win = Object.assign(new EventTarget(), {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    });
    vi.stubGlobal("window", win);
    const seen: unknown[] = [];
    win.addEventListener(KEEP_SCREEN_ON_EVENT, e => seen.push((e as CustomEvent).detail));

    expect(keepScreenOn()).toBe(true);
    setKeepScreenOn(false);
    expect(keepScreenOn()).toBe(false);
    setKeepScreenOn(true);
    expect(keepScreenOn()).toBe(true);
    expect(seen).toEqual([false, true]);
  });

  it("stays on when storage can't be read", () => {
    vi.stubGlobal("window", { localStorage: { getItem: () => { throw new Error("blocked"); } } });
    expect(keepScreenOn()).toBe(true);
  });
});

describe("keep the screen on: holdScreenOn", () => {
  it("does nothing, and doesn't throw, without the Wake Lock API", () => {
    expect(() => holdScreenOn(null)()).not.toThrow();
    const document = fakeDoc();
    const stop = holdScreenOn({ document });
    expect(document.listeners.size).toBe(0);
    expect(() => stop()).not.toThrow();
  });

  it("asks for a screen lock straight away and lets go when stopped", async () => {
    const b = fakeBrowser();
    const stop = holdScreenOn(b.env);
    await flush();
    expect(b.request).toHaveBeenCalledTimes(1);
    expect(b.request).toHaveBeenCalledWith("screen");
    stop();
    expect(b.sentinels[0].release).toHaveBeenCalledTimes(1);
    expect(b.document.listeners.size).toBe(0);
  });

  it("asks again when the page comes back after the browser let go", async () => {
    const b = fakeBrowser();
    const stop = holdScreenOn(b.env);
    await flush();
    b.sentinels[0].drop(); // screen off or another app: the browser drops it
    b.document.show("hidden");
    await flush();
    expect(b.request).toHaveBeenCalledTimes(1);
    b.document.show("visible");
    await flush();
    expect(b.request).toHaveBeenCalledTimes(2);
    stop();
    expect(b.sentinels[1].release).toHaveBeenCalledTimes(1);
  });

  it("doesn't ask twice while it holds a lock or a request is pending", async () => {
    const b = fakeBrowser();
    const stop = holdScreenOn(b.env);
    b.document.show("visible"); // request still in flight
    await flush();
    b.document.show("visible"); // lock held
    await flush();
    expect(b.request).toHaveBeenCalledTimes(1);
    stop();
  });

  it("waits for a hidden page to be shown before asking", async () => {
    const b = fakeBrowser("hidden");
    const stop = holdScreenOn(b.env);
    await flush();
    expect(b.request).not.toHaveBeenCalled();
    b.document.show("visible");
    await flush();
    expect(b.request).toHaveBeenCalledTimes(1);
    stop();
  });

  it("releases a lock granted after it was stopped", async () => {
    let grant!: (s: FakeSentinel) => void;
    const request = vi.fn(() => new Promise<FakeSentinel>(r => { grant = r; }));
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    stop();
    const late = new FakeSentinel();
    grant(late);
    await flush();
    expect(late.release).toHaveBeenCalledTimes(1);
    document.show("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("shrugs off a refusal and tries again next time the page is shown", async () => {
    const request = vi.fn()
      .mockImplementationOnce(() => { throw new Error("not allowed"); })
      .mockImplementationOnce(() => Promise.reject(new Error("battery saver")))
      .mockImplementation(async () => new FakeSentinel());
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    document.show("visible");
    await flush();
    document.show("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(3);
    stop();
  });

  it("notices a release through the event when the browser has no `released`", async () => {
    const listeners: (() => void)[] = [];
    const old = { release: vi.fn(async () => {}), addEventListener: (_t: "release", l: () => void) => { listeners.push(l); } };
    const request = vi.fn(async () => old);
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    document.show("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    listeners.forEach(l => l());
    document.show("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
  });
});
