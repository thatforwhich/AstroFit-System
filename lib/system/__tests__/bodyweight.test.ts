// Bodyweight (SPEC §11, §14): the 7-day average, the trend, the target lane, "at this pace" and the
// Progress chart's view. Synthetic entries only.
import { describe, expect, it } from "vitest";
import { addDays } from "../../tz";
import {
  averageSeries, avg7On, bodyweightSummary, bodyweightView, laneAt, laneOf, laneStatusOf, paceOf, trendOf, weighInsOf,
  type BodyweightTarget, type Trend, type WeighIn,
} from "../bodyweight";
import type { SnapshotBodyEntry } from "../snapshot";

let id = 0;
const entry = (date: string, weightKg: number | null): SnapshotBodyEntry => ({ id: ++id, date, weightKg });
const w = (date: string, kg: number): WeighIn => ({ date, kg });
/** A weigh-in every day from `from` for `days` days, `kg(i)` on day i. */
const daily = (from: string, days: number, kg: (i: number) => number) => Array.from({ length: days }, (_, i) => w(addDays(from, i), kg(i)));
const trend = (kgPerWeek: number): Trend => ({ kgPerWeek, weighIns: 10, from: "2026-11-20", to: "2026-12-17" });
const TODAY = "2026-12-17";

describe("bodyweightSummary (Home, SPEC §14)", () => {
  it("is empty without weigh-ins", () => {
    expect(bodyweightSummary([], TODAY)).toEqual({ latest: null, avg7: null, count7: 0, target: null, laneStatus: null, pace: null });
  });

  it("takes the latest weigh-in and averages the 7 days ending today", () => {
    const s = bodyweightSummary([
      entry("2026-12-09", 78.0), // 8 days before: outside the window
      entry("2026-12-11", 77.9), // 6 days before: the window's first day
      entry("2026-12-14", 78.2),
      entry("2026-12-16", 78.4),
    ], TODAY);
    expect(s.latest).toEqual({ date: "2026-12-16", weightKg: 78.4 });
    expect(s.count7).toBe(3);
    expect(s.avg7).toBeCloseTo((77.9 + 78.2 + 78.4) / 3, 10);
  });

  it("counts today, skips entries without a weight, and ignores days after today", () => {
    const s = bodyweightSummary([entry("2026-12-17", 80), entry("2026-12-15", null), entry("2026-12-18", 90)], TODAY);
    expect(s).toMatchObject({ latest: { date: "2026-12-17", weightKg: 80 }, avg7: 80, count7: 1 });
  });

  it("keeps the latest weigh-in when it is older than the window, with no average", () => {
    const s = bodyweightSummary([entry("2026-11-30", 76.5), entry("2026-11-20", 76)], TODAY);
    expect(s).toMatchObject({ latest: { date: "2026-11-30", weightKg: 76.5 }, avg7: null, count7: 0 });
  });

  it("orders by day, whatever order the entries come in", () => {
    expect(bodyweightSummary([entry("2026-12-16", 79), entry("2026-12-10", 70)], TODAY).latest?.date).toBe("2026-12-16");
  });

  it("with a target, says where today's average sits against the lane and the pace", () => {
    // Up 0.1 kg a day for four weeks, 77.0 to 79.7: today's average is 79.4.
    const entries = daily("2026-11-20", 28, i => 77.0 + 0.1 * i).map(x => entry(x.date, x.kg));
    const target: BodyweightTarget = { goalKg: 82.05, ratePerWeek: 0.25, setOn: "2026-11-26" };
    const s = bodyweightSummary(entries, TODAY, target);
    expect(s.avg7).toBeCloseTo(79.4, 6);
    expect(s.target).toEqual(target);
    expect(s.laneStatus).toBe("ahead"); // the lane: 77.3 on 26 Nov, plus 0.75 by today
    expect(s.pace).toEqual({ kind: "date", day: "2027-01-13", days: 27 }); // 2.65 kg at 0.1 kg a day
  });
});

describe("weigh-ins and the 7-day average (SPEC §11)", () => {
  it("weighInsOf keeps weights above zero up to today, oldest first", () => {
    expect(weighInsOf([entry("2026-12-10", 80), entry("2026-12-01", 79), entry("2026-12-05", 0), entry("2026-12-06", null), entry("2026-12-18", 81)], TODAY))
      .toEqual([w("2026-12-01", 79), w("2026-12-10", 80)]);
  });

  it("avg7On covers the day and the 6 before it", () => {
    const list = [w("2026-12-10", 70), w("2026-12-11", 80), w("2026-12-17", 90)];
    expect(avg7On(list, TODAY)).toBe(85); // 11 Dec is 6 days before; 10 Dec is 7
    expect(avg7On(list, "2026-12-16")).toBeCloseTo(75, 10);
    expect(avg7On(list, "2026-12-09")).toBeNull();
  });

  it("averageSeries gives each weigh-in the average of its own 7 days", () => {
    expect(averageSeries([w("2026-12-01", 80), w("2026-12-03", 81), w("2026-12-08", 82)])).toEqual([
      { date: "2026-12-01", kg: 80, avg7: 80 },
      { date: "2026-12-03", kg: 81, avg7: 80.5 },
      { date: "2026-12-08", kg: 82, avg7: 81.5 }, // 1 Dec has dropped out
    ]);
  });
});

describe("trend (SPEC §11: the last 4 weeks)", () => {
  it("is the least-squares slope in kg a week", () => {
    expect(trendOf(daily("2026-11-20", 28, i => 75 + 0.1 * i), TODAY)?.kgPerWeek).toBeCloseTo(0.7, 10);
    // Uneven: x = 13, 20, 27 days into the window; sxy = 7, sxx = 98, so 1/14 kg a day.
    const t = trendOf([w("2026-12-03", 80.0), w("2026-12-10", 80.7), w("2026-12-17", 81.0)], TODAY);
    expect(t?.kgPerWeek).toBeCloseTo(0.5, 10);
    expect(t).toMatchObject({ weighIns: 3, from: "2026-12-03", to: "2026-12-17" });
  });

  it("only uses the 28 days ending today", () => {
    const list = [w("2026-11-19", 200), ...daily("2026-11-20", 28, i => 75 - 0.05 * i), w("2026-12-18", 10)];
    expect(trendOf(list, TODAY)?.kgPerWeek).toBeCloseTo(-0.35, 10);
    expect(trendOf(list, TODAY)?.weighIns).toBe(28);
  });

  it("needs 3 weigh-ins spanning at least 7 days", () => {
    expect(trendOf([w("2026-12-01", 80), w("2026-12-15", 81)], TODAY)).toBeNull();
    expect(trendOf([w("2026-12-10", 80), w("2026-12-12", 81), w("2026-12-16", 82)], TODAY)).toBeNull(); // 6 days
    expect(trendOf([w("2026-12-10", 80), w("2026-12-12", 81), w("2026-12-17", 82)], TODAY)).not.toBeNull(); // 7 days
  });

  it("takes another window length, for the Eat check-in's 14 days (SPEC §10a)", () => {
    const list = [...daily("2026-11-20", 14, () => 80), ...daily("2026-12-04", 14, i => 80 + 0.1 * i)];
    expect(trendOf(list, TODAY, 14)?.kgPerWeek).toBeCloseTo(0.7, 10);
    expect(trendOf(list, TODAY)!.kgPerWeek).toBeLessThan(0.7);
  });
});

describe("target lane (SPEC §11)", () => {
  const gain: BodyweightTarget = { goalKg: 80, ratePerWeek: 0.5, setOn: "2026-11-01" };
  const around = [w("2026-10-26", 77.5), w("2026-10-30", 78.0), w("2026-11-01", 78.5)]; // average 78.0 on 1 Nov

  it("starts at the 7-day average on the day the target was set", () => {
    expect(laneOf(gain, around)).toEqual({ startDay: "2026-11-01", startKg: 78, goalDay: "2026-11-29" }); // 2 kg at 0.5 a week: 28 days
  });

  it("moves at the weekly rate and stays at the goal once there", () => {
    const lane = laneOf(gain, around)!;
    expect(laneAt(lane, gain, "2026-10-31")).toBeNull();
    expect(laneAt(lane, gain, "2026-11-01")).toBe(78);
    expect(laneAt(lane, gain, "2026-11-08")).toBeCloseTo(78.5, 10);
    expect(laneAt(lane, gain, "2026-11-29")).toBeCloseTo(80, 10);
    expect(laneAt(lane, gain, "2026-12-20")).toBe(80);
  });

  it("goes down for a negative rate, and stops at the goal from above", () => {
    const lose: BodyweightTarget = { goalKg: 75, ratePerWeek: -0.5, setOn: "2026-11-01" };
    const lane = laneOf(lose, around)!;
    expect(lane.goalDay).toBe("2026-12-13"); // 3 kg at 0.5 a week: 42 days
    expect(laneAt(lane, lose, "2026-11-15")).toBeCloseTo(77, 10);
    expect(laneAt(lane, lose, "2026-12-31")).toBe(75);
  });

  it("without a weigh-in in the 7 days up to that day, starts at the first one after it", () => {
    const list = [w("2026-10-20", 70), w("2026-11-04", 78.4), w("2026-11-06", 79)];
    expect(laneOf(gain, list)).toMatchObject({ startDay: "2026-11-04", startKg: 78.4 });
    expect(laneOf(gain, [w("2026-10-20", 70)])).toBeNull();
  });

  it("is flat at the goal when it starts past it", () => {
    const lane = laneOf(gain, [w("2026-11-01", 81)])!;
    expect(lane.goalDay).toBe("2026-11-01");
    expect(laneAt(lane, gain, "2026-11-10")).toBe(80);
  });

  it("ahead, in or behind: half a lane's width either side, in the target's direction", () => {
    expect(laneStatusOf(gain, 78.5, 78.8)).toBe("ahead");
    expect(laneStatusOf(gain, 78.5, 78.75)).toBe("in"); // exactly the half width
    expect(laneStatusOf(gain, 78.5, 78.25)).toBe("in");
    expect(laneStatusOf(gain, 78.5, 78.2)).toBe("behind");
    const lose: BodyweightTarget = { goalKg: 75, ratePerWeek: -0.5, setOn: "2026-11-01" };
    expect(laneStatusOf(lose, 77, 76.6)).toBe("ahead");
    expect(laneStatusOf(lose, 77, 77.4)).toBe("behind");
    expect(laneStatusOf(gain, null, 78)).toBeNull();
    expect(laneStatusOf(gain, 78, null)).toBeNull();
  });
});

describe("at this pace (SPEC §11)", () => {
  const gain: BodyweightTarget = { goalKg: 80, ratePerWeek: 0.25, setOn: "2026-11-01" };
  const lose: BodyweightTarget = { goalKg: 75, ratePerWeek: -0.5, setOn: "2026-11-01" };

  it("dates the goal from today's average along the trend", () => {
    // 1.8 kg to go at 0.32 kg a week: 39.4 days, so the 40th day.
    expect(paceOf(gain, 78.2, trend(0.32), TODAY)).toEqual({ kind: "date", day: "2027-01-26", days: 40 });
    expect(paceOf(lose, 76, trend(-0.7), TODAY)).toEqual({ kind: "date", day: "2026-12-27", days: 10 }); // exactly 10, despite float noise
    expect(paceOf(lose, 76, trend(-0.6), TODAY)).toEqual({ kind: "date", day: "2026-12-29", days: 12 }); // 11.7 days
  });

  it("is reached at or past the goal in the target's direction", () => {
    expect(paceOf(gain, 80, trend(0.3), TODAY)).toEqual({ kind: "reached" });
    expect(paceOf(gain, 80.4, null, TODAY)).toEqual({ kind: "reached" });
    expect(paceOf(lose, 74.9, trend(0.2), TODAY)).toEqual({ kind: "reached" });
  });

  it("says so when the trend is flat or heads away", () => {
    expect(paceOf(gain, 78, trend(0), TODAY)).toEqual({ kind: "away" });
    expect(paceOf(gain, 78, trend(-0.1), TODAY)).toEqual({ kind: "away" });
    expect(paceOf(lose, 78, trend(0.2), TODAY)).toEqual({ kind: "away" });
  });

  it("gives no date beyond two years", () => {
    expect(paceOf(gain, 78.2, trend(0.01), TODAY)).toEqual({ kind: "slow" }); // 1,260 days
    expect(paceOf(gain, 78.2, trend(0.0175), TODAY).kind).toBe("date"); // 720 days
  });

  it("is unknown without a recent average or a trend", () => {
    expect(paceOf(gain, null, trend(0.3), TODAY)).toEqual({ kind: "unknown" });
    expect(paceOf(gain, 78, null, TODAY)).toEqual({ kind: "unknown" });
  });
});

describe("bodyweightView (the Progress chart)", () => {
  // A weigh-in every day from 26 Sep: 75 kg rising 0.05 a day, so 79.1 today and a 78.95 average.
  const FIRST = "2026-09-26";
  const rising = daily(FIRST, 83, i => 75 + 0.05 * i).map(x => entry(x.date, x.kg));
  const target: BodyweightTarget = { goalKg: 80.03, ratePerWeek: 0.25, setOn: "2026-11-01" };

  it("is empty without weigh-ins", () => {
    const v = bodyweightView([], target, TODAY, 12);
    expect(v).toMatchObject({ from: TODAY, to: TODAY, points: [], total: 0, firstDay: null, lane: [], projection: null, range: null });
  });

  it("looks back the chosen weeks, never before the first weigh-in, and at least 7 days", () => {
    expect(bodyweightView(rising, null, TODAY, 4).from).toBe("2026-11-20");
    expect(bodyweightView(rising, null, TODAY, 4).points).toHaveLength(28);
    expect(bodyweightView(rising, null, TODAY, 12).from).toBe(FIRST); // 12 weeks back is 25 Sep
    expect(bodyweightView(rising, null, TODAY, 0)).toMatchObject({ from: FIRST, total: 83, firstDay: FIRST });
    const one = bodyweightView([entry(TODAY, 80)], null, TODAY, 12);
    expect(one).toMatchObject({ from: "2026-12-11", to: TODAY, total: 1 });
  });

  it("without a target, ends today with no lane or projection", () => {
    const v = bodyweightView(rising, null, TODAY, 12);
    expect(v).toMatchObject({ to: TODAY, lane: [], projection: null, goalInView: false, pace: null, laneStatus: null });
    expect(v.trend?.kgPerWeek).toBeCloseTo(0.35, 10);
    expect(v.range![0]).toBeCloseTo(75, 10);
    expect(v.range![1]).toBeCloseTo(79.1, 10);
  });

  it("with a target, runs on to just past the goal's day: lane, projection and goal", () => {
    const v = bodyweightView(rising, target, TODAY, 12);
    // 1.08 kg to go at 0.05 kg a day: 21.6 days, so 8 Jan. Past it by a tenth of the 82 days shown: 9 days.
    expect(v.pace).toEqual({ kind: "date", day: "2027-01-08", days: 22 });
    expect(v.to).toBe("2027-01-17");
    expect(v.projection![0].date).toBe(TODAY);
    expect(v.projection![0].kg).toBeCloseTo(78.95, 6);
    expect(v.projection![1]).toEqual({ date: "2027-01-08", kg: 80.03 });
    // The lane starts at 1 Nov's average (76.65) and doesn't reach the goal by 17 Jan (77 days on).
    expect(v.lane.map(p => p.date)).toEqual(["2026-11-01", "2027-01-17"]);
    expect(v.lane[0].kg).toBeCloseTo(76.65, 6);
    expect(v.lane[1].kg).toBeCloseTo(79.4, 6);
    expect(v.laneStatus).toBe("ahead");
    expect(v.goalInView).toBe(true);
    expect(v.range![0]).toBeCloseTo(75, 6);
    expect(v.range![1]).toBe(80.03);
  });

  it("puts a knee in the lane where it reaches the goal", () => {
    const near: BodyweightTarget = { goalKg: 78, ratePerWeek: 0.5, setOn: "2026-11-01" };
    const v = bodyweightView(rising, near, TODAY, 12);
    // 76.65 to 78 at 0.5 a week: 18.9 days, so 20 Nov; the average is past 78 already.
    expect(v.pace).toEqual({ kind: "reached" });
    expect(v.lane.map(p => p.date)).toEqual(["2026-11-01", "2026-11-20", v.to]);
    expect(v.lane.slice(1).map(p => p.kg)).toEqual([78, 78]);
    expect(v.projection).toBeNull();
    expect(v.goalInView).toBe(true);
    expect(v.to).toBe(addDays(TODAY, 21)); // no date: a quarter of the 82 days back
  });

  it("draws the projection to the chart's end when the trend heads away", () => {
    const lose: BodyweightTarget = { goalKg: 70, ratePerWeek: -0.5, setOn: "2026-11-01" };
    const v = bodyweightView(rising, lose, TODAY, 12);
    expect(v.pace).toEqual({ kind: "away" });
    expect(v.laneStatus).toBe("behind");
    expect(v.to).toBe("2027-01-07");
    expect(v.projection![1].date).toBe("2027-01-07");
    expect(v.projection![1].kg).toBeCloseTo(80, 6); // 78.95 + 21 × 0.05
    expect(v.goalInView).toBe(false);
  });

  it("clips a lane that started before the chart", () => {
    const v = bodyweightView(rising, target, TODAY, 4);
    expect(v.lane[0].date).toBe("2026-11-20");
    expect(v.lane[0].kg).toBeCloseTo(76.65 + (0.25 * 19) / 7, 6);
  });
});
