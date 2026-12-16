// SPEC §12: the Milestones window's words and badge states.
import { describe, expect, it } from "vitest";
import { milestoneRows, milestonesMeta } from "../milestoneText";
import { milestonesOf, type MilestoneLine, type MilestoneProgress } from "../milestones";

const TODAY = "2026-12-16";
/** One line with these thresholds; `earned` maps a threshold to the day it was earned. */
function progress(line: MilestoneLine, value: number, thresholds: number[], earned: Record<number, string> = {}): MilestoneProgress {
  const family = ({ attendance: "attendance", dailies: "quests", sweeps: "quests", workingSets: "volume", streaks: "streaks", records: "records", bulk: "bulk" } as const)[line];
  return { line, family, value, badges: thresholds.map(threshold => ({ threshold, earnedOn: earned[threshold] ?? null })) };
}
const row = (p: MilestoneProgress, unit: "kg" | "lb" = "kg") => milestoneRows([p], TODAY, unit)[0];

describe("milestone text (SPEC §12)", () => {
  it("names every line and starts with nothing earned", () => {
    const rows = milestoneRows(milestonesOf(null), TODAY, "kg");
    expect(rows.map(r => r.name)).toEqual(["Attendance", "Dailies", "Clean sweeps", "Volume", "Streaks", "Records", "Bulk"]);
    expect(milestonesMeta(rows)).toBe("0 of 25 earned");
    expect(rows.map(r => r.text)).toEqual([
      "0 counted workouts · 10 to the next",
      "0 dailies cleared · 10 to the next",
      "0 clean sweeps · 1 to the next",
      "0 working sets · 100 to the next",
      "Streak: 0 days · 7 days to the next",
      "0 new records · 10 to the next",
      "0 kg on the 7-day average · 2 kg to the next",
    ]);
  });

  it("marks earned badges, rings the next one with its progress and leaves the rest locked", () => {
    const r = row(progress("attendance", 12, [10, 25, 50, 100, 250], { 10: "2026-11-20" }));
    expect(r.text).toBe("12 counted workouts · 13 to the next");
    expect(r.earned).toBe(1);
    expect(r.badges.map(b => [b.label, b.state, b.pct])).toEqual([["10", "earned", 100], ["25", "next", 48], ["50", "locked", 0], ["100", "locked", 0], ["250", "locked", 0]]);
    expect(r.badges.map(b => b.text)).toEqual([
      "10 counted workouts: earned", "25 counted workouts: 13 to go", "50 counted workouts", "100 counted workouts", "250 counted workouts",
    ]);
  });

  it("marks badges earned in the last 7 days as New", () => {
    const r = row(progress("dailies", 120, [10, 50, 100, 365], { 10: "2026-08-01", 50: "2026-12-09", 100: "2026-12-10" }));
    expect(r.badges.map(b => b.isNew)).toEqual([false, false, true, false]);
    expect(row(progress("records", 10, [10, 50], { 10: TODAY })).badges[0].isNew).toBe(true);
  });

  it("says when a line is done", () => {
    const r = row(progress("sweeps", 26, [1, 10, 25], { 1: "2026-01-04", 10: "2026-03-08", 25: "2026-06-21" }));
    expect(r.text).toBe("26 clean sweeps · All earned");
    expect(r.badges.every(b => b.state === "earned")).toBe(true);
  });

  it("writes thousands of working sets as 1k and 5k, with separators in the text", () => {
    const r = row(progress("workingSets", 1234, [100, 500, 1000, 5000], { 100: "2026-01-10", 500: "2026-04-01", 1000: "2026-09-01" }));
    expect(r.badges.map(b => b.label)).toEqual(["100", "500", "1k", "5k"]);
    expect(r.text).toBe("1,234 working sets · 3,766 to the next");
  });

  it("counts a streak in days from today's streak", () => {
    const r = row(progress("streaks", 3, [7, 30, 100], { 7: "2026-11-01" }));
    expect(r.text).toBe("Streak: 3 days · 27 days to the next");
    expect(r.badges.map(b => [b.label, b.sub])).toEqual([["7", "days"], ["30", "days"], ["100", "days"]]);
    expect(r.badges[1].text).toBe("A 30-day streak: 27 days to go");
    expect(row(progress("streaks", 1, [7])).text).toBe("Streak: 1 day · 6 days to the next");
  });

  it("shows bulk in the user's unit, with the sign, and a loss as no progress", () => {
    const kg = row(progress("bulk", 0.5, [2, 5, 10]));
    expect(kg.text).toBe("+0.5 kg on the 7-day average · 1.5 kg to the next");
    expect(kg.badges.map(b => [b.label, b.sub])).toEqual([["+2", "kg"], ["+5", "kg"], ["+10", "kg"]]);
    expect(kg.badges[0].pct).toBe(25);

    const lb = row(progress("bulk", 2.5, [2, 5, 10], { 2: "2026-12-01" }), "lb");
    expect(lb.badges.map(b => b.label)).toEqual(["+4.4", "+11", "+22"]);
    expect(lb.text).toBe("+5.5 lb on the 7-day average · 5.5 lb to the next");
    expect(lb.badges[1].text).toBe("+11 lb on the 7-day average: 5.5 lb to go");

    const loss = row(progress("bulk", -3, [2, 5, 10]));
    expect(loss.text).toBe("−3 kg on the 7-day average · 5 kg to the next");
    expect(loss.badges[0].pct).toBe(0);
  });

  it("singular words for one", () => {
    expect(row(progress("attendance", 1, [10])).text).toBe("1 counted workout · 9 to the next");
    expect(row(progress("dailies", 1, [10])).text).toBe("1 daily cleared · 9 to the next");
    expect(row(progress("sweeps", 0, [1])).badges[0].text).toBe("1 clean sweep: 1 to go");
    expect(row(progress("records", 1, [10])).text).toBe("1 new record · 9 to the next");
  });

  it("totals earned badges across lines", () => {
    const rows = milestoneRows([
      progress("attendance", 30, [10, 25, 50], { 10: "2026-11-01", 25: "2026-12-01" }),
      progress("streaks", 8, [7, 30], { 7: "2026-12-14" }),
    ], TODAY, "kg");
    expect(milestonesMeta(rows)).toBe("3 of 5 earned");
  });
});
