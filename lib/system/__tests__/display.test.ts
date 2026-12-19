// What Home and Quests say (R3): numbers, momentum, the daily-quest scroll, weekly rows, trials.
// Synthetic engine output only.
import { describe, expect, it } from "vitest";
import {
  dailyScroll, decayNote, fmtCount, joinAnd, ledgerXp, leftText, levelSpan, momentumScale, momentumView, partRows,
  shortfallNote, signedXp, targetsText, trialRows, weeklyRows,
} from "../display";
import type { DailyDay, DailyTotals, PenaltyQuest, TrialStatus } from "../engine";
import { RULES, type Rank } from "../rules";
import type { WeekStatus, WeeklyQuestStatus } from "../weekly";

const totals = (pushup: number, situp: number, squat: number, plank: number): DailyTotals => ({ pushup, situp, squat, plank });
const NONE = totals(0, 0, 0, 0);

describe("numbers", () => {
  it("groups thousands and uses a real minus sign", () => {
    expect(fmtCount(2380)).toBe("2,380");
    expect(fmtCount(1234567)).toBe("1,234,567");
    expect(fmtCount(999)).toBe("999");
    expect(fmtCount(0)).toBe("0");
    expect(fmtCount(-150)).toBe("−150");
    expect(fmtCount(-0.4)).toBe("0");
  });

  it("signs XP: plus for gains, minus for losses, nothing for zero", () => {
    expect(signedXp(100)).toBe("+100");
    expect(signedXp(1000)).toBe("+1,000");
    expect(signedXp(-150)).toBe("−150");
    expect(signedXp(0)).toBe("0");
    expect(ledgerXp(0)).toBe("");
    expect(ledgerXp(-100)).toBe("−100");
  });

  it("joins lists the way a sentence does", () => {
    expect(joinAnd([])).toBe("");
    expect(joinAnd(["a"])).toBe("a");
    expect(joinAnd(["a", "b"])).toBe("a and b");
    expect(joinAnd(["a", "b", "c"])).toBe("a, b and c");
  });

  it("knows how much XP a level spans (SPEC §7)", () => {
    expect(levelSpan(1)).toBe(150);
    expect(levelSpan(26)).toBe(2650);
  });
});

describe("momentum meter (SPEC §4)", () => {
  it("places momentum on the ×1.0–×1.5 scale and says what lights it fully", () => {
    expect(momentumView(1.375, 6, 4)).toEqual({
      label: "×1.38", pct: 75, full: false, needed: 8, note: "6 workouts in the last 14 days. 8 lights it fully.",
    });
  });

  it("is full, and says so, at the top", () => {
    expect(momentumView(1.5, 9, 4)).toMatchObject({ label: "×1.50", pct: 100, full: true, note: "9 workouts in the last 14 days. Fully lit." });
  });

  it("starts empty after a break, with the target setting the bar", () => {
    expect(momentumView(1, 0, 3)).toMatchObject({ label: "×1.00", pct: 0, full: false, needed: 6, note: "No workouts in the last 14 days. 6 lights it fully." });
    expect(momentumView(1 + 0.5 / 8, 1, 4).note).toBe("1 workout in the last 14 days. 8 lights it fully.");
  });

  it("labels the scale in tenths", () => {
    expect(momentumScale()).toEqual(["×1.0", "×1.1", "×1.2", "×1.3", "×1.4", "×1.5"]);
  });
});

describe("daily quest words (SPEC §3)", () => {
  it("lists what's left, skipping finished parts", () => {
    expect(leftText(totals(0, 15, 0, 30))).toBe("15 sit-ups and 30 s of plank");
    expect(leftText(totals(1, 0, 2, 0))).toBe("1 push-up and 2 squats");
    expect(leftText(NONE)).toBe("");
  });

  it("states a rank's targets, with the weighted set at the top rank", () => {
    expect(targetsText(RULES.dailyTargets.D)).toBe("15 push-ups, 15 sit-ups, 25 squats and 60 s of plank");
    expect(targetsText(RULES.dailyTargets.S)).toBe("75 push-ups, 75 sit-ups, 100 squats, 150 s of plank and one weighted set");
  });

  it("builds one row per part with its progress", () => {
    const rows = partRows(RULES.dailyTargets.D, totals(15, 9, 60, 0));
    expect(rows.map(r => [r.label, r.text, r.pct, r.full])).toEqual([
      ["Push-ups", "15 / 15", 100, true],
      ["Sit-ups", "9 / 15", 60, false],
      ["Squats", "60 / 25", 100, true],
      ["Plank", "0 / 60 s", 0, false],
    ]);
  });
});

describe("today's quest scroll", () => {
  const day = (status: DailyDay["status"], t: DailyTotals, rank: Rank = "D"): DailyDay =>
    ({ day: "2026-12-15", rank, targets: RULES.dailyTargets[rank], totals: t, status });
  const left = (t: DailyTotals, rank: Rank = "D") => {
    const tg = RULES.dailyTargets[rank];
    return totals(Math.max(0, tg.pushup - t.pushup), Math.max(0, tg.situp - t.situp), Math.max(0, tg.squat - t.squat), Math.max(0, tg.plank - t.plank));
  };

  it("open: parts done, what's left and the reward", () => {
    const t = totals(15, 9, 25, 0);
    const v = dailyScroll({ daily: day("open", t), penalty: null, quickLog: left(t), streak: 3 });
    expect(v).toMatchObject({
      kind: "daily", title: "Daily quest", state: "2 of 4", cleared: false, threat: false, canLog: true,
      foot: "6 sit-ups and 60 s of plank left. Clear it for +100 XP.",
    });
  });

  it("cleared: sealed, with the XP and the streak", () => {
    const v = dailyScroll({ daily: day("cleared", totals(40, 40, 50, 90)), penalty: null, quickLog: NONE, streak: 12 });
    expect(v).toMatchObject({ state: null, cleared: true, canLog: false, foot: "Daily quest cleared. +100 XP. Streak: 12 days." });
    expect(dailyScroll({ daily: day("cleared", totals(40, 40, 50, 90)), penalty: null, quickLog: NONE, streak: 1 }).foot).toMatch(/Streak: 1 day\.$/);
  });

  it("paused and not started: nothing to log", () => {
    expect(dailyScroll({ daily: day("paused", NONE), penalty: null, quickLog: left(NONE), streak: 0 })).toMatchObject({ state: "Paused", canLog: false, foot: "Paused today. No quest, no penalty." });
    expect(dailyScroll({ daily: day("not_started", NONE), penalty: null, quickLog: left(NONE), streak: 0 })).toMatchObject({ state: null, canLog: false });
  });

  it("top rank: the weighted set is the last thing left", () => {
    const t = totals(100, 100, 100, 180);
    const v = dailyScroll({ daily: day("open", t, "S"), penalty: null, quickLog: NONE, streak: 0 });
    expect(v).toMatchObject({ weighted: true, state: "4 of 4", foot: "One weighted set left. Clear it for +100 XP." });
  });

  it("a penalty day shows the penalty quest in the daily's place, as a threat", () => {
    const t = totals(30, 0, 0, 0);
    const targets = { pushup: 60, situp: 60, squat: 75, plank: 135, weightedVariant: false };
    const pen: PenaltyQuest = { day: "2026-12-15", missedDay: "2026-12-14", targets, totals: t, status: "open" };
    const v = dailyScroll({ daily: day("open", t), penalty: pen, quickLog: totals(30, 60, 75, 135), streak: 0 });
    expect(v).toMatchObject({ kind: "penalty", title: "Penalty quest", state: "Open", threat: true, canLog: true, cleared: false });
    expect(v.rows[0].text).toBe("30 / 60");
    expect(v.foot).toBe("30 push-ups, 60 sit-ups, 75 squats and 135 s of plank left. Miss it: −150 XP.");
  });

  it("a cleared penalty quest stops threatening and says the daily counts too", () => {
    const t = totals(60, 60, 75, 135);
    const pen: PenaltyQuest = { day: "2026-12-15", missedDay: "2026-12-14", targets: { ...t, weightedVariant: false }, totals: t, status: "cleared" };
    expect(dailyScroll({ daily: day("cleared", t), penalty: pen, quickLog: NONE, streak: 0 })).toMatchObject({
      kind: "penalty", cleared: true, threat: false, canLog: false, state: null, foot: "Penalty quest cleared. Today's daily counts too.",
    });
  });
});

describe("weekly quests (SPEC §5)", () => {
  const q = (quest: WeeklyQuestStatus["quest"], xp: number, over: Partial<WeeklyQuestStatus> = {}): WeeklyQuestStatus =>
    ({ quest, xp, clearedOn: null, available: true, ...over });
  const week = (over: Partial<WeekStatus> = {}, quests: Partial<Record<WeeklyQuestStatus["quest"], Partial<WeeklyQuestStatus>>> = {}): WeekStatus => ({
    week: "2026-12-14", isoWeek: 51, wildcard: "extra",
    quests: [
      q("attendance", 300, quests.attendance), q("seven_for_seven", 300, quests.seven_for_seven), q("know_your_body", 150, quests.know_your_body),
      q("wildcard", 200, quests.wildcard), q("clean_sweep", 200, quests.clean_sweep),
    ],
    workouts: 2, target: 4, dailies: 2, weighIns: 1, shortfallExempt: false, ...over,
  });

  it("shows each quest with its progress and reward", () => {
    const rows = weeklyRows(week(), "2026-12-16", false);
    expect(rows.map(r => [r.name, r.progress?.text, r.chip])).toEqual([
      ["Full attendance", "2 / 4 workouts", "+300 XP"],
      ["Seven for seven", "2 / 7 days", "+300 XP"],
      ["Know your body", "1 / 3 weigh-ins", "+150 XP"],
      ["Wildcard", "2 / 5 workouts", "+200 XP"],
      ["Clean sweep", "0 / 4 cleared", "+200 XP"],
    ]);
    expect(rows[0].sub).toBe("Your weekly target: 4 workouts");
    expect(rows[3].sub).toBe("One workout more than your weekly target");
    expect(rows[0].progress?.pct).toBe(50);
  });

  it("marks cleared quests, and quests the week can't offer", () => {
    const rows = weeklyRows(week({ workouts: 4 }, { attendance: { clearedOn: "2026-12-16" }, wildcard: { available: false }, clean_sweep: { available: false } }), "2026-12-16", false);
    expect(rows.map(r => r.chip)).toEqual(["Cleared", "+300 XP", "+150 XP", "Not this week", "Not this week"]);
    expect(rows[0].cleared).toBe(true);
    expect(rows[4].progress?.text).toBe("1 / 4 cleared");
  });

  it("Seven for seven is missed once an earlier day this week went uncleared, and so is Clean sweep", () => {
    // Wednesday: Monday and Tuesday both needed. Only one cleared.
    const rows = weeklyRows(week({ dailies: 1 }), "2026-12-16", false);
    expect(rows[1]).toMatchObject({ missed: true, chip: "Missed" });
    expect(rows[4]).toMatchObject({ missed: true, chip: "Missed" });
    // Today cleared counts in dailies but isn't an earlier day: 2 with today means one earlier day is missing.
    expect(weeklyRows(week({ dailies: 2 }), "2026-12-16", true)[1].missed).toBe(true);
    expect(weeklyRows(week({ dailies: 3 }), "2026-12-16", true)[1].missed).toBe(false);
    // Monday: nothing earlier to miss.
    expect(weeklyRows(week({ dailies: 0 }), "2026-12-14", false)[1].missed).toBe(false);
  });

  it("the record wildcard is one record", () => {
    const rows = weeklyRows(week({ wildcard: "record" }, { wildcard: { clearedOn: "2026-12-15" } }), "2026-12-16", false);
    expect(rows[3]).toMatchObject({ sub: "Set a new e1RM record", chip: "Cleared" });
    expect(rows[3].progress?.text).toBe("1 / 1 record");
    expect(weeklyRows(week({ wildcard: "rpe" }), "2026-12-16", false)[3]).toMatchObject({ sub: "Log RPE on every working set", progress: null });
  });

  it("says what falling short of the target costs, or that it costs nothing (SPEC §6.2)", () => {
    expect(shortfallNote(week({ workouts: 3 }))).toBe("1 short: −100 XP at the end of Sunday.");
    expect(shortfallNote(week({ workouts: 0 }))).toBe("4 short: −400 XP at the end of Sunday.");
    expect(shortfallNote(week({ workouts: 4 }))).toBeNull();
    expect(shortfallNote(week({ workouts: 0, shortfallExempt: true }))).toBe("No shortfall penalty this week.");
  });
});

describe("rank trials (SPEC §8)", () => {
  const t = (rank: TrialStatus["rank"], level: number, status: TrialStatus["status"], clearedOn: string | null = null): TrialStatus =>
    ({ rank, level, text: `trial ${rank}`, status, clearedOn });

  it("names each trial by its rank and says where it stands", () => {
    const rows = trialRows([t("D", 10, "cleared", "2026-11-02"), t("C", 25, "open"), t("B", 45, "locked"), t("A", 70, "locked"), t("S", 100, "locked")], 30);
    expect(rows.map(r => [r.name, r.chip])).toEqual([["Iron", "Cleared"], ["Steel", "Open"], ["Silver", "Level 45"], ["Gold", "Level 70"], ["Obsidian", "Level 100"]]);
    expect(rows[0].clearedOn).toBe("2026-11-02");
  });

  it("a trial whose level is reached waits for the one before it", () => {
    const rows = trialRows([t("D", 10, "open"), t("C", 25, "locked"), t("B", 45, "locked"), t("A", 70, "locked"), t("S", 100, "locked")], 26);
    expect(rows[1]).toMatchObject({ chip: "Locked", waitsFor: "Iron trial" });
    expect(rows[2].waitsFor).toBeNull();
    expect(rows.every(r => !/\b[EDCBAS]\b/.test(`${r.name} ${r.chip} ${r.waitsFor ?? ""}`))).toBe(true);
  });
});

describe("decay note (SPEC §6.4)", () => {
  it("says nothing while all is well", () => {
    expect(decayNote({ inactiveDays: 3, tiers: 0, warning: false })).toBeNull();
  });

  it("warns how many days are left before the rank drops", () => {
    expect(decayNote({ inactiveDays: 9, tiers: 0, warning: true })).toEqual({
      title: "Warning", text: "9 days without a quest. 5 more days and your rank drops. Clear the daily or train.",
    });
    expect(decayNote({ inactiveDays: 13, tiers: 0, warning: true })?.text).toMatch(/^13 days without a quest\. 1 more day and/);
  });

  it("after a drop, says how to win it back", () => {
    expect(decayNote({ inactiveDays: 15, tiers: 1, warning: true })).toEqual({
      title: "Rank lost", text: "Decay took 1 tier. Comeback: 5 dailies and 2 workouts within 7 days.",
    });
    expect(decayNote({ inactiveDays: 0, tiers: 2, warning: false })?.text).toMatch(/^Decay took 2 tiers\./);
  });
});
