// M5 (SPEC §11): which System pushes are due. Pure planner over engine results from synthetic
// histories. December 2026: Tue 1 … Sun 6, Mon 7 … Sun 13, Mon 14.
import { describe, expect, it } from "vitest";
import { runEngine, type EngineResult } from "../engine";
import { clockOf, duePushes, pushKey, remaining } from "../notify";
import { RULES } from "../rules";
import { localStamp } from "../../tz";
import { cfg, daily, eDaily, rankDaily, session, set, EX, snap } from "./fixtures";

const at = (day: string, h = 10) => `${day}T${String(h).padStart(2, "0")}:00:00Z`;
const none = new Set<string>();
const keys = (r: EngineResult, day: string, time: string, done: Set<string> = none) => duePushes(r, day, time, done, RULES).map(p => p.key);
/** Reminder and penalty pushes only (these histories also level up along the way). */
const quest = (r: EngineResult, day: string, time: string, done: Set<string> = none) => keys(r, day, time, done).filter(k => /^push:(reminder|penalty):/.test(k));
const questPushes = (r: EngineResult, day: string, time: string, done: Set<string> = none) => duePushes(r, day, time, done, RULES).filter(p => !p.tag.match(/level|rank/));

describe("daily reminder at 20:00 local", () => {
  // Days 1–4 cleared, today (Dec 5) nothing yet.
  const open = runEngine(snap(daily("2026-12-01", 4)), cfg(), "2026-12-05");

  it("is due from 20:00 while today's daily is open, not before", () => {
    expect(open.today.status).toBe("open");
    expect(quest(open, "2026-12-05", "19:59")).toEqual([]);
    expect(quest(open, "2026-12-05", "20:00")).toEqual(["push:reminder:2026-12-05"]);
    expect(quest(open, "2026-12-05", "23:59")).toEqual(["push:reminder:2026-12-05"]);
  });

  it("lists what's left of the daily", () => {
    const partial = runEngine(snap([...daily("2026-12-01", 4), session(at("2026-12-05"), [set(EX.pushup, 15, at("2026-12-05"))])]), cfg(), "2026-12-05");
    expect(remaining(partial)).toEqual({ pushup: 5, situp: 20, squat: 30, plank: 60 });
    const [p] = questPushes(partial, "2026-12-05", "20:00");
    expect(p).toMatchObject({ title: "DAILY QUEST INCOMPLETE", url: "/system", tag: "system-reminder", ttlSeconds: RULES.push.ttl.reminder });
    expect(p.body).toContain("5 push-ups, 20 sit-ups, 30 squats, 60s plank");
  });

  it("is sent once a day", () => {
    expect(quest(open, "2026-12-05", "21:00", new Set(["push:reminder:2026-12-05"]))).toEqual([]);
    expect(quest(open, "2026-12-05", "21:00", new Set(["push:reminder:2026-12-04"]))).toEqual(["push:reminder:2026-12-05"]);
  });

  it("is not due once the daily is cleared", () => {
    const r = runEngine(snap(daily("2026-12-01", 5)), cfg(), "2026-12-05");
    expect(r.today.status).toBe("cleared");
    expect(quest(r, "2026-12-05", "20:30")).toEqual([]);
  });

  it("is not due when the System is off, before the start date, or on a paused day", () => {
    expect(quest(runEngine(snap([]), cfg({ enabled: false }), "2026-12-05"), "2026-12-05", "20:00")).toEqual([]);
    expect(quest(runEngine(snap([]), cfg({ startDate: "2026-12-10" }), "2026-12-05"), "2026-12-05", "20:00")).toEqual([]);
    const paused = runEngine(snap(daily("2026-12-01", 4)), cfg({ pauses: [{ start: "2026-12-05", end: "2026-12-06", declaredOn: "2026-12-03" }] }), "2026-12-05");
    expect(paused.paused).toBe(true);
    expect(quest(paused, "2026-12-05", "20:00")).toEqual([]);
  });

  it("uses the user's local clock: 20:00 in New York is 01:00 UTC the next day", () => {
    // Dec 5 20:00 EST = Dec 6 01:00Z. The local day is still Dec 5.
    const now = "2026-12-06T01:00:00Z";
    const stamp = localStamp(now, "America/New_York");
    expect(stamp.slice(0, 10)).toBe("2026-12-05");
    expect(clockOf(stamp)).toBe("20:00");
    const r = runEngine(snap(daily("2026-12-01", 4, eDaily, 15)), cfg({ tz: "America/New_York" }), "2026-12-05");
    expect(quest(r, "2026-12-05", clockOf(stamp))).toEqual(["push:reminder:2026-12-05"]);
    expect(clockOf(localStamp("2026-12-06T00:59:00Z", "America/New_York"))).toBe("19:59");
  });
});

describe("penalty quest at 00:05 local", () => {
  // Dec 1–3 cleared, Dec 4 missed: Dec 5 has an open penalty quest.
  const r = runEngine(snap(daily("2026-12-01", 3)), cfg(), "2026-12-05");

  it("is due from 00:05 on the penalty day, not at 00:04", () => {
    expect(r.penalty).toMatchObject({ day: "2026-12-05", status: "open" });
    expect(quest(r, "2026-12-05", "00:04")).toEqual([]);
    expect(quest(r, "2026-12-05", "00:05")).toEqual(["push:penalty:2026-12-05"]);
    const [p] = questPushes(r, "2026-12-05", "00:05");
    expect(p.title).toBe("PENALTY QUEST ISSUED");
    expect(p.body).toContain("30 push-ups, 30 sit-ups, 45 squats, 90s plank");
    expect(p.body).toContain("150 XP");
  });

  it("is sent once, and the evening reminder then names the penalty quest", () => {
    const done = new Set(["push:penalty:2026-12-05"]);
    expect(quest(r, "2026-12-05", "12:00", done)).toEqual([]);
    const [p] = questPushes(r, "2026-12-05", "20:00", done);
    expect(p).toMatchObject({ key: "push:reminder:2026-12-05", title: "PENALTY QUEST INCOMPLETE" });
  });

  it("still reminds at 20:00 when the plain daily is done but the penalty quest isn't", () => {
    const s = snap([...daily("2026-12-01", 3), session(at("2026-12-05"), eDaily(at("2026-12-05")))]);
    const r2 = runEngine(s, cfg(), "2026-12-05");
    expect(r2.penalty?.status).toBe("open");
    expect(quest(r2, "2026-12-05", "20:00", new Set(["push:penalty:2026-12-05"]))).toEqual(["push:reminder:2026-12-05"]);
    expect(remaining(r2)).toEqual({ pushup: 10, situp: 10, squat: 15, plank: 30 });
  });

  it("is not due once cleared, and never without a missed day", () => {
    const cleared = runEngine(snap([...daily("2026-12-01", 3), session(at("2026-12-05"), rankDaily(at("2026-12-05"), "E", 1.5))]), cfg(), "2026-12-05");
    expect(cleared.penalty?.status).toBe("cleared");
    expect(quest(cleared, "2026-12-05", "20:00")).toEqual([]);
    const clean = runEngine(snap(daily("2026-12-01", 4)), cfg(), "2026-12-05");
    expect(clean.penalty).toBeNull();
    expect(quest(clean, "2026-12-05", "00:05")).toEqual([]);
  });
});

describe("level-up and rank-up", () => {
  // 100 XP a day: level 2 (150 XP) on Dec 2, level 3 (400 XP) on Dec 4.
  const r = runEngine(snap(daily("2026-12-01", 4)), cfg(), "2026-12-04");

  it("pushes a fresh level-up any time of day, as one notice for the highest level", () => {
    expect(r.ledger.filter(e => e.kind === "level_up").map(e => `${e.key}@${e.day}`)).toEqual(["level:2@2026-12-02", "level:3@2026-12-04"]);
    const due = duePushes(r, "2026-12-04", "10:00", none, RULES);
    // Level 2 is older than the lookback (yesterday), so only level 3 counts.
    expect(due).toEqual([expect.objectContaining({ key: "push:level:3", covers: ["level:3"], title: "LEVEL UP", tag: "system-level" })]);
    expect(due[0].body).toContain("Level 3");
  });

  it("combines several level-ups inside the lookback", () => {
    const r3 = runEngine(snap(daily("2026-12-01", 4)), cfg(), "2026-12-03"); // level 2 on Dec 2, nothing on Dec 3
    expect(keys(r3, "2026-12-03", "10:00")).toEqual(["push:level:2"]);
    const big: EngineResult = { ...r, ledger: [...r.ledger, { key: "level:4", day: "2026-12-04", kind: "level_up", xp: 0, level: 4, reason: "" }] };
    const due = duePushes(big, "2026-12-04", "10:00", none, RULES);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ key: "push:level:4", covers: ["level:3", "level:4"] });
  });

  it("skips level-ups already seen in the app or already pushed", () => {
    expect(keys(r, "2026-12-04", "10:00", new Set(["level:3"]))).toEqual([]);
    expect(keys(r, "2026-12-04", "10:00", new Set([pushKey("level:3")]))).toEqual([]);
  });

  it("pushes rank-ups with their rank, once", () => {
    const ranked: EngineResult = { ...r, ledger: [...r.ledger, { key: "rank:2026-12-04:D", day: "2026-12-04", kind: "rank_up", xp: 0, rank: "D", reason: "Rank up: Iron" }] };
    const due = duePushes(ranked, "2026-12-04", "10:00", new Set(["level:3"]), RULES);
    expect(due).toEqual([expect.objectContaining({ key: "push:rank:2026-12-04:D", title: "RANK ASCENSION", tag: "system-rank" })]);
    expect(due[0].body).toContain("rank is now Iron.");
    expect(due[0].body).not.toMatch(/\b[EDCBAS]\b/); // the name, never the letter (SPEC §8)
    expect(keys(ranked, "2026-12-04", "10:00", new Set(["level:3", "push:rank:2026-12-04:D"]))).toEqual([]);
  });
});
