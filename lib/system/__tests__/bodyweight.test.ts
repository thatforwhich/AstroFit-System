// Home's bodyweight card (SPEC §14): the latest weigh-in and the 7-day average. Synthetic entries only.
import { describe, expect, it } from "vitest";
import { bodyweightSummary } from "../bodyweight";
import type { SnapshotBodyEntry } from "../snapshot";

let id = 0;
const entry = (date: string, weightKg: number | null): SnapshotBodyEntry => ({ id: ++id, date, weightKg });

describe("bodyweightSummary", () => {
  it("is empty without weigh-ins", () => {
    expect(bodyweightSummary([], "2026-12-17")).toEqual({ latest: null, avg7: null, count7: 0 });
  });

  it("takes the latest weigh-in and averages the 7 days ending today", () => {
    const s = bodyweightSummary([
      entry("2026-12-09", 78.0), // 8 days before: outside the window
      entry("2026-12-11", 77.9), // 6 days before: the window's first day
      entry("2026-12-14", 78.2),
      entry("2026-12-16", 78.4),
    ], "2026-12-17");
    expect(s.latest).toEqual({ date: "2026-12-16", weightKg: 78.4 });
    expect(s.count7).toBe(3);
    expect(s.avg7).toBeCloseTo((77.9 + 78.2 + 78.4) / 3, 10);
  });

  it("counts today, skips entries without a weight, and ignores days after today", () => {
    const s = bodyweightSummary([entry("2026-12-17", 80), entry("2026-12-15", null), entry("2026-12-18", 90)], "2026-12-17");
    expect(s).toEqual({ latest: { date: "2026-12-17", weightKg: 80 }, avg7: 80, count7: 1 });
  });

  it("keeps the latest weigh-in when it is older than the window, with no average", () => {
    const s = bodyweightSummary([entry("2026-11-30", 76.5), entry("2026-11-20", 76)], "2026-12-17");
    expect(s).toEqual({ latest: { date: "2026-11-30", weightKg: 76.5 }, avg7: null, count7: 0 });
  });

  it("orders by day, whatever order the entries come in", () => {
    expect(bodyweightSummary([entry("2026-12-16", 79), entry("2026-12-10", 70)], "2026-12-17").latest?.date).toBe("2026-12-16");
  });
});
