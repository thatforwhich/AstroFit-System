// Progress history (SPEC §14): one row per local day of finished sessions, with the XP the ledger
// booked for that day's workout quests and cardio. Synthetic histories only.
import { describe, expect, it } from "vitest";
import type { LedgerEntry } from "../engine";
import { historyDays } from "../history";
import { cardioBlock, EX, lift, session, snap, workout } from "./fixtures";

const entry = (day: string, kind: LedgerEntry["kind"], xp: number): LedgerEntry => ({ key: `${kind}:${day}:${xp}`, day, kind, xp, reason: "" });

describe("historyDays", () => {
  it("groups a local day's finished sessions into one row, newest day first", () => {
    const s = snap([
      workout("2026-12-10T10:00:00Z", 4, { name: "Upper A", endedAt: "2026-12-10T10:55:00Z" }),
      session("2026-12-12T08:00:00Z", [], { name: "Run", endedAt: "2026-12-12T08:31:00Z", cardio: [cardioBlock(31, 5200)] }),
      workout("2026-12-12T17:00:00Z", 6, { name: "Lower B", endedAt: "2026-12-12T17:49:00Z" }),
    ]);
    const rows = historyDays(s, null, "UTC", 6);
    expect(rows.map(r => r.day)).toEqual(["2026-12-12", "2026-12-10"]);
    expect(rows[0]).toMatchObject({ sessions: [{ name: "Run" }, { name: "Lower B" }], sets: 6, durationS: 80 * 60, distanceM: 5200, xp: null });
    expect(rows[1]).toMatchObject({ sessions: [{ name: "Upper A" }], sets: 4, durationS: 55 * 60, distanceM: 0 });
  });

  it("uses the zone's day: 23:30 UTC is the next day in Athens", () => {
    const s = snap([workout("2026-12-16T23:30:00Z")]);
    expect(historyDays(s, null, "UTC", 6)[0].day).toBe("2026-12-16");
    expect(historyDays(s, null, "Europe/Athens", 6)[0].day).toBe("2026-12-17");
  });

  it("leaves out unfinished sessions and the quick-log session, and doesn't count warm-ups", () => {
    const s = snap([
      workout("2026-12-14T10:00:00Z", 4, { endedAt: null }),
      session("2026-12-15T10:00:00Z", [lift(EX.pushup, 0, 20, "2026-12-15T10:00:00Z")], { name: "Daily Quest" }),
      session("2026-12-16T10:00:00Z", [lift(EX.bench, 40, 8, "2026-12-16T10:00:00Z", { kind: "warmup" }), lift(EX.bench, 60, 8, "2026-12-16T10:05:00Z")]),
    ]);
    const rows = historyDays(s, null, "UTC", 6, "Daily Quest");
    expect(rows.map(r => [r.day, r.sets])).toEqual([["2026-12-16", 1]]);
  });

  it("keeps the latest `limit` days", () => {
    const s = snap(["01", "02", "03", "04"].map(d => workout(`2026-12-${d}T10:00:00Z`)));
    expect(historyDays(s, null, "UTC", 2).map(r => r.day)).toEqual(["2026-12-04", "2026-12-03"]);
  });

  it("adds up the day's workout quests and cardio from the ledger, and nothing else", () => {
    const s = snap([workout("2026-12-10T10:00:00Z"), workout("2026-12-11T10:00:00Z")]);
    const ledger = [
      entry("2026-12-10", "workout_show_up", 40), entry("2026-12-10", "workout_effort", 57), entry("2026-12-10", "workout_loadout", 25),
      entry("2026-12-10", "workout_beat_last_time", 25), entry("2026-12-10", "workout_record", 50), entry("2026-12-10", "cardio", 30),
      entry("2026-12-10", "daily_cleared", 100), entry("2026-12-10", "weigh_in", 10), entry("2026-12-10", "level_up", 0),
      entry("2026-12-09", "workout_show_up", 40),
    ];
    const rows = historyDays(s, ledger, "UTC", 6);
    expect(rows.map(r => [r.day, r.xp])).toEqual([["2026-12-11", 0], ["2026-12-10", 227]]);
  });
});
