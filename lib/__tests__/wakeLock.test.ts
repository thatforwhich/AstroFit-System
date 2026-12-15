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

  it("keeps the choice for the rest of the visit when storage can't save it", () => {
    const win = Object.assign(new EventTarget(), {
      localStorage: { getItem: () => null, setItem: () => { throw new Error("storage full"); } },
    });
    vi.stubGlobal("window", win);
    setKeepScreenOn(false);
    expect(keepScreenOn()).toBe(false);
    setKeepScreenOn(true);
    expect(keepScreenOn()).toBe(true);

    // Once storage works again, it is the source of truth again.
    const store = new Map<string, string>();
    vi.stubGlobal("window", Object.assign(new EventTarget(), {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } },
    }));
    setKeepScreenOn(false);
    store.set("astrofit:keep-screen-on", "1"); // changed in another tab
    expect(keepScreenOn()).toBe(true);
  });

  it("takes a choice another tab saved over the one this tab couldn't, and says so", () => {
    const store = new Map<string, string>();
    const win = Object.assign(new EventTarget(), {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: () => { throw new Error("storage full"); } },
    });
    vi.stubGlobal("window", win);
    const seen: unknown[] = [];
    win.addEventListener(KEEP_SCREEN_ON_EVENT, e => seen.push((e as CustomEvent).detail));

    setKeepScreenOn(false);
    expect(keepScreenOn()).toBe(false);
    win.dispatchEvent(Object.assign(new Event("storage"), { key: "some-other-key" }));
    expect(keepScreenOn()).toBe(false);

    store.set("astrofit:keep-screen-on", "1"); // another tab turns it on
    win.dispatchEvent(Object.assign(new Event("storage"), { key: "astrofit:keep-screen-on" }));
    expect(keepScreenOn()).toBe(true);
    expect(seen).toEqual([false, true]); // the switches on screen follow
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
    // Screen off or another app, in the browser's order: the page counts as hidden, the lock is
    // dropped, then the page hears about it.
    b.document.visibilityState = "hidden";
    b.sentinels[0].drop();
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

  it("asks again after the page was hidden, even when the browser never says it let go", async () => {
    // A lock with neither `released` nor a release event: hiding the page is the only clue.
    const locks: { release: ReturnType<typeof vi.fn> }[] = [];
    const request = vi.fn(async () => { const l = { release: vi.fn(async () => {}) }; locks.push(l); return l; });
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    document.show("hidden");
    expect(locks[0].release).toHaveBeenCalledTimes(1);
    document.show("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
    expect(locks[1].release).toHaveBeenCalledTimes(1);
  });

  it("asks again when the page comes back while a refused request was still out", async () => {
    let refuse!: (e: Error) => void;
    const request = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }))
      .mockImplementation(async () => new FakeSentinel());
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    document.show("hidden");
    document.show("visible"); // the first request is still out
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    refuse(new Error("page was hidden"));
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
  });

  it("swaps a lock granted while the page was hidden for a fresh one", async () => {
    let grant!: (s: FakeSentinel) => void;
    const request = vi.fn()
      .mockImplementationOnce(() => new Promise<FakeSentinel>(r => { grant = r; }))
      .mockImplementation(async () => new FakeSentinel());
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    document.show("hidden");
    document.show("visible");
    const stale = new FakeSentinel();
    grant(stale);
    await flush();
    expect(stale.release).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledTimes(2);
    stop();
  });

  it("waits for the page to be shown when a request comes back while it is still hidden", async () => {
    let refuse!: (e: Error) => void;
    const request = vi.fn()
      .mockImplementationOnce(() => new Promise((_, reject) => { refuse = reject; }))
      .mockImplementation(async () => new FakeSentinel());
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    await flush();
    document.show("hidden");
    refuse(new Error("page is hidden"));
    await flush();
    expect(request).toHaveBeenCalledTimes(1);
    document.show("visible");
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    stop();
  });

  it("asks again at once when the browser lets go while the page stays on screen", async () => {
    const b = fakeBrowser();
    const stop = holdScreenOn(b.env);
    await flush();
    b.sentinels[0].drop(); // battery saver, a system dialog…
    await flush();
    expect(b.request).toHaveBeenCalledTimes(2);
    stop();
    expect(b.sentinels[1].release).toHaveBeenCalledTimes(1);
    expect(b.request).toHaveBeenCalledTimes(2); // letting go ourselves never asks again
  });

  it("asks again when a lock arrives already let go, but not endlessly", async () => {
    // The browser let go between granting the lock and the request coming back: no release event
    // will reach us, since it fired before we could listen.
    const request = vi.fn(async () => { const s = new FakeSentinel(); s.drop(); return s; });
    const document = fakeDoc();
    const stop = holdScreenOn({ wakeLock: { request }, document });
    for (let i = 0; i < 6; i++) await flush();
    expect(request).toHaveBeenCalledTimes(4); // the first ask and three more
    stop();
  });

  it("keeps asking through a long workout: a lock that held for a while starts the count over", async () => {
    let t = 0;
    const b = fakeBrowser();
    const stop = holdScreenOn({ ...b.env, now: () => t });
    for (let i = 0; i < 6; i++) { await flush(); t += 120_000; b.sentinels.at(-1)!.drop(); } // every 2 minutes
    await flush();
    expect(b.request).toHaveBeenCalledTimes(7); // asked again after every drop
    stop();
  });

  it("stops asking when the browser keeps letting go, until the page is shown again", async () => {
    const b = fakeBrowser();
    const stop = holdScreenOn(b.env);
    for (let i = 0; i < 8; i++) { await flush(); b.sentinels.at(-1)?.drop(); }
    await flush();
    expect(b.request).toHaveBeenCalledTimes(4); // the first ask and three more
    b.document.show("hidden");
    b.document.show("visible");
    await flush();
    expect(b.request).toHaveBeenCalledTimes(5);
    b.sentinels[4].drop(); // a fresh start: it asks again
    await flush();
    expect(b.request).toHaveBeenCalledTimes(6);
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
