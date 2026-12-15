// The System's announcements as scrolls (SPEC §13): seals by kind, merged events, wording.
// Synthetic ledger entries only.
import { describe, expect, it } from "vitest";
import { dayLong, dayShort, dayText, dayWeekday } from "../display";
import type { LedgerEntry, LedgerKind } from "../engine";
import { questClearedScroll, scrollsFor, sealFor } from "../scrolls";

const e = (kind: LedgerKind, day: string, over: Partial<LedgerEntry> = {}): LedgerEntry =>
  ({ key: `${kind}:${day}${over.level ?? ""}${over.rank ?? ""}`, day, kind, xp: 0, reason: kind, ...over });
const ctx = { today: "2026-12-15", level: 27, xpToNext: 2750 };
const noLetters = (s: string) => !/\b[EDCBAS]\b/.test(s);
/** POPUP_KINDS in service.ts (not imported: it opens the database). */
const POPUP_KINDS: LedgerKind[] = [
  "level_up", "rank_up", "rank_down", "rank_decay", "trial_cleared", "comeback", "decay_warning", "daily_missed", "penalty_failed", "week_short",
];

describe("seals by kind", () => {
  it("ember for rewards, blood for penalties and warnings, arcane for rank changes", () => {
    expect(sealFor("level_up")).toBe("ember");
    expect(sealFor("daily_cleared")).toBe("ember");
    for (const k of ["rank_up", "rank_down", "rank_decay", "trial_cleared", "comeback"] as const) expect(sealFor(k)).toBe("arcane");
    for (const k of ["decay_warning", "daily_missed", "penalty_failed", "week_short"] as const) expect(sealFor(k)).toBe("blood");
  });

  it("every popup kind gets a scroll with a headline of its own", () => {
    for (const k of POPUP_KINDS) {
      const [s] = scrollsFor([e(k, "2026-12-14", { level: 5, rank: "D", xp: k === "week_short" ? -200 : k === "penalty_failed" ? -150 : 0 })], ctx);
      expect(s.headline, k).not.toBe("Notice");
      expect(noLetters(`${s.headline} ${s.message} ${s.meta ?? ""}`), k).toBe(true);
    }
  });
});

describe("scrolls for unseen events", () => {
  it("level up: the medallion, rays and how far the next level is", () => {
    const [s] = scrollsFor([e("level_up", "2026-12-15", { level: 27 })], ctx);
    expect(s).toMatchObject({
      headline: "Level up", message: "Level 27 reached.", meta: "Next level in 2,750 XP.", seal: "ember",
      rays: "ember", emblem: { kind: "level", level: 27 }, sound: "levelUp", threat: false, keys: ["level_up:2026-12-1527"],
    });
  });

  it("several level-ups become one scroll for the highest, answering for all of them", () => {
    const list = scrollsFor([e("level_up", "2026-12-14", { level: 25 }), e("daily_missed", "2026-12-14"), e("level_up", "2026-12-15", { level: 26 }), e("level_up", "2026-12-15", { level: 27 })], ctx);
    expect(list.map(s => s.headline)).toEqual(["Penalty quest", "Level up"]);
    expect(list[1]).toMatchObject({ message: "Level 27 reached.", meta: "3 levels at once. Next level in 2,750 XP." });
    expect(list[1].keys).toHaveLength(3);
  });

  it("rank up with its trial: one scroll, the shield, the rank's name and tomorrow's daily", () => {
    const list = scrollsFor([e("trial_cleared", "2026-12-15", { rank: "C" }), e("rank_up", "2026-12-15", { rank: "C" })], ctx);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      headline: "Rank up", message: "Steel trial cleared. Rank: Steel.", seal: "arcane", rays: "arcane",
      emblem: { kind: "rank", rank: "C", name: "Steel" }, sound: "levelUp",
      meta: "Daily quest from tomorrow: 60 push-ups, 60 sit-ups, 70 squats and 120 s of plank.",
    });
    expect(list[0].keys).toEqual(["rank_up:2026-12-15C", "trial_cleared:2026-12-15C"]);
  });

  it("a rank-up seen days later says the new daily applies now", () => {
    const [s] = scrollsFor([e("rank_up", "2026-12-12", { rank: "D" })], ctx);
    expect(s).toMatchObject({ message: "Rank: Iron.", meta: "Daily quest now: 40 push-ups, 40 sit-ups, 50 squats and 90 s of plank." });
  });

  it("a Comeback shows with the rank it brings back", () => {
    const [s, ...rest] = scrollsFor([e("comeback", "2026-12-15"), e("rank_up", "2026-12-15", { rank: "B" })], ctx);
    expect(rest).toEqual([]);
    expect(s.message).toBe("Comeback complete. Rank: Silver.");
    expect(scrollsFor([e("comeback", "2026-12-15")], ctx)[0]).toMatchObject({ headline: "Comeback", seal: "arcane", rays: null, sound: null });
  });

  it("a trial cleared on its own still breaks out in rays", () => {
    expect(scrollsFor([e("trial_cleared", "2026-12-15", { rank: "D" })], ctx)[0]).toMatchObject({
      headline: "Trial cleared", message: "Iron trial cleared.", rays: "arcane", emblem: { kind: "rank", rank: "D", name: "Iron" },
    });
  });

  it("decay: the tier and the rank it costs are one scroll, sealed as a rank change on a red ground", () => {
    const list = scrollsFor([e("rank_decay", "2026-12-15", { rank: "E" }), e("rank_down", "2026-12-15", { rank: "E" })], ctx);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      headline: "Rank lost", message: "Decay. Rank: Ash.", seal: "arcane", threat: true, rays: null,
      meta: "Comeback: 5 dailies and 2 workouts within 7 days restores it.",
    });
  });

  it("penalties and warnings: blood seal, red ground, the XP lost", () => {
    const [warn, missed, failed, short] = scrollsFor([
      e("decay_warning", "2026-12-11"), e("daily_missed", "2026-12-13"),
      e("penalty_failed", "2026-12-14", { xp: -150 }), e("week_short", "2026-12-13", { xp: -200 }),
    ], ctx);
    expect(warn).toMatchObject({ headline: "Warning", message: "7 days without a quest.", meta: "At 14, your rank drops. Clear a daily or train.", seal: "blood", threat: true });
    expect(missed).toMatchObject({ headline: "Penalty quest", message: "Daily quest not cleared.", meta: "Next day: the daily plus half. Miss it: −150 XP." });
    expect(failed).toMatchObject({ headline: "Penalty", message: "Penalty quest failed. −150 XP.", meta: "Streak broken." });
    expect(short).toMatchObject({ headline: "Penalty", message: "Weekly target missed. −200 XP.", meta: "Week of 7 December. −100 XP for each workout short." });
    for (const s of [warn, missed, failed, short]) expect(s).toMatchObject({ seal: "blood", threat: true, rays: null, sound: null });
  });

  it("a penalty the XP floor swallowed doesn't claim XP was lost", () => {
    expect(scrollsFor([e("penalty_failed", "2026-12-14", { xp: 0 })], ctx)[0].message).toBe("Penalty quest failed.");
    expect(scrollsFor([e("week_short", "2026-12-13", { xp: 0 })], ctx)[0].message).toBe("Weekly target missed.");
  });

  it("keeps the ledger's order", () => {
    const list = scrollsFor([e("daily_missed", "2026-12-13"), e("penalty_failed", "2026-12-14", { xp: -150 }), e("level_up", "2026-12-15", { level: 27 })], ctx);
    expect(list.map(s => s.headline)).toEqual(["Penalty quest", "Penalty", "Level up"]);
  });
});

describe("the quest-cleared scroll", () => {
  it("says what was cleared, the XP and the streak", () => {
    expect(questClearedScroll({ today: "2026-12-15", penalty: false, streak: 10 })).toMatchObject({
      headline: "Quest cleared", message: "Daily quest cleared. +100 XP.", meta: "Streak: 10 days.", seal: "ember", sound: "quest", keys: [], rays: null,
    });
    expect(questClearedScroll({ today: "2026-12-15", penalty: true, streak: 1 })).toMatchObject({ message: "Penalty quest cleared.", meta: "The daily counts too. +100 XP. Streak: 1 day." });
    expect(questClearedScroll({ today: "2026-12-15", penalty: true, streak: 0 }).meta).toBe("The daily counts too. +100 XP.");
    expect(questClearedScroll({ today: "2026-12-15", penalty: false, streak: 0 }).meta).toBeNull();
  });
});

describe("days in words", () => {
  it("writes a day without the year, in the forms the screens use", () => {
    expect(dayText("2026-12-07")).toBe("7 December");
    expect(dayText("2027-01-31")).toBe("31 January");
    expect(dayShort("2026-12-07")).toBe("7 Dec");
    expect(dayWeekday("2026-12-17")).toBe("Thu 17 Dec");
    expect(dayLong("2026-12-17")).toBe("Thursday 17 December");
    // A bare day is never shifted by the viewer's zone.
    expect(dayWeekday("2027-01-03")).toBe("Sun 3 Jan");
  });
});
