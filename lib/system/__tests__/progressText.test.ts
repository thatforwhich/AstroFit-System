// What the Progress screen says and its chart's axes (R6). Synthetic values only.
import { describe, expect, it } from "vitest";
import type { BodyweightTarget, Trend } from "../bodyweight";
import type { HistoryDay } from "../history";
import { historyText, kgText, laneLine, niceStep, paceText, rateText, targetText, trendText, xTicks, yScale } from "../progressText";

const gain: BodyweightTarget = { goalKg: 80, ratePerWeek: 0.25, setOn: "2026-11-01" };
const trend = (kgPerWeek: number): Trend => ({ kgPerWeek, weighIns: 20, from: "2026-11-20", to: "2026-12-17" });

describe("bodyweight words", () => {
  it("shows weights with one decimal and rates with a sign, in the user's unit", () => {
    expect(kgText(80, "kg")).toBe("80.0");
    expect(kgText(80, "lb")).toBe("176.4");
    expect(rateText(0.25, "kg")).toBe("+0.25 kg a week");
    expect(rateText(-0.5, "kg")).toBe("−0.5 kg a week");
    expect(rateText(0.25, "lb")).toBe("+0.55 lb a week");
    expect(rateText(0, "kg")).toBe("0 kg a week");
    expect(targetText(gain, "kg")).toBe("Target 80.0 kg · +0.25 kg a week");
  });

  it("says the pace (SPEC §11), or what stands in for it", () => {
    const v = (pace: Parameters<typeof paceText>[0]["pace"], avg7: number | null = 78.2) => paceText({ target: gain, pace, avg7 }, "kg");
    expect(v({ kind: "date", day: "2027-01-26", days: 40 })).toEqual({ before: "At this pace: ", strong: "80.0 kg by 26 Jan", after: "" });
    expect(v({ kind: "reached" })?.strong).toBe("80.0 kg");
    expect(v({ kind: "away" })).toEqual({ before: "At this pace: ", strong: "never", after: ". The trend runs away from 80.0 kg." });
    expect(v({ kind: "slow" })?.strong).toBe("more than 2 years");
    expect(v({ kind: "unknown" }, null)?.strong).toBe("No weigh-in in the last 7 days.");
    expect(v({ kind: "unknown" })?.strong).toBe("Too few weigh-ins to judge the pace.");
    expect(paceText({ target: null, pace: null, avg7: 78 }, "kg")).toBeNull();
  });

  it("gives the last 4 weeks' trend with the lane", () => {
    expect(trendText(trend(0.32), "ahead", "kg")).toBe("Last 4 weeks: +0.32 kg a week, ahead of the lane.");
    expect(trendText(trend(-0.1), "behind", "kg")).toBe("Last 4 weeks: −0.1 kg a week, behind the lane.");
    expect(trendText(trend(0.32), null, "kg")).toBe("Last 4 weeks: +0.32 kg a week.");
    expect(trendText(null, "in", "kg")).toBeNull();
  });

  it("gives Home a short line on the target", () => {
    expect(laneLine(gain, "in", { kind: "unknown" }, "kg")).toBe("Target 80.0 kg · in the lane");
    expect(laneLine(gain, "ahead", { kind: "reached" }, "kg")).toBe("Target 80.0 kg · reached");
    expect(laneLine(gain, null, null, "kg")).toBe("Target 80.0 kg");
    expect(laneLine(null, null, null, "kg")).toBeNull();
  });
});

describe("history rows", () => {
  const day = (o: Partial<HistoryDay>): HistoryDay => ({ day: "2026-12-12", sessions: [{ id: 1, name: "Lower A" }], sets: 16, durationS: 58 * 60, distanceM: 0, xp: 345, ...o });

  it("names the day's sessions and sums them up", () => {
    expect(historyText(day({}), "km")).toEqual({ title: "Lower A", sub: "Sat 12 Dec · 16 sets · 58 min" });
    expect(historyText(day({ sessions: [{ id: 1, name: "Run" }], sets: 0, distanceM: 5200, durationS: 31 * 60 }), "km").sub).toBe("Sat 12 Dec · 5.2 km · 31 min");
    expect(historyText(day({ sessions: [{ id: 1, name: "Upper A" }, { id: 2, name: "Run" }], sets: 1, durationS: 75 * 60 }), "mi"))
      .toEqual({ title: "Upper A + Run", sub: "Sat 12 Dec · 1 set · 1 h 15 min" });
    expect(historyText(day({ durationS: 0 }), "km").sub).toBe("Sat 12 Dec · 16 sets");
  });
});

describe("chart axes", () => {
  it("steps by 1, 2 or 5 times a power of ten", () => {
    expect(niceStep(5, 4)).toBe(2);
    expect(niceStep(4, 4)).toBe(1);
    expect(niceStep(12, 4)).toBe(5);
    expect(niceStep(0.8, 4)).toBe(0.2);
  });

  it("widens a flat stretch, pads, and rounds out to whole ticks", () => {
    expect(yScale(75, 80, 2)).toEqual({ min: 74, max: 82, ticks: [74, 76, 78, 80, 82] });
    const flat = yScale(80, 80, 2);
    expect(flat.min).toBeLessThanOrEqual(79);
    expect(flat.max).toBeGreaterThanOrEqual(81);
    expect(flat.ticks[0]).toBe(flat.min);
    expect(flat.ticks[flat.ticks.length - 1]).toBe(flat.max);
  });

  it("labels months, or Mondays for a short span", () => {
    expect(xTicks("2026-09-26", "2027-02-04")).toEqual([
      { day: "2026-10-01", label: "Oct" }, { day: "2026-11-01", label: "Nov" }, { day: "2026-12-01", label: "Dec" },
      { day: "2027-01-01", label: "Jan" }, { day: "2027-02-01", label: "Feb" },
    ]);
    expect(xTicks("2025-12-17", "2026-12-17").length).toBeLessThanOrEqual(6);
    expect(xTicks("2026-11-20", "2026-12-17").map(t => t.label)).toEqual(["23 Nov", "30 Nov", "7 Dec", "14 Dec"]);
    expect(xTicks("2026-11-01", "2026-12-17").map(t => t.label)).toEqual(["2 Nov", "16 Nov", "30 Nov", "14 Dec"]);
  });
});
