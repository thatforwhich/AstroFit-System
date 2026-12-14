// SPEC §5: weekly quests, Monday 00:00 → Sunday 23:59 local. Pure.
// Each quest is awarded on the local day it is first cleared. Only days on or after the
// System start date count toward a week's quests.

import { addDays, localDay, mondayOf } from "../tz";
import { finishedInOrder, isWorking, type LiftHistory } from "./lifts";
import type { PlanOutcome } from "./plan";
import type { Rules, Wildcard } from "./rules";
import type { Snapshot, SnapshotSession } from "./snapshot";

export type WeeklyQuest = "attendance" | "seven_for_seven" | "know_your_body" | "wildcard" | "clean_sweep";

export type WeeklyQuestStatus = {
  quest: WeeklyQuest;
  xp: number;
  /** Local day it cleared, or null if it hasn't (yet). */
  clearedOn: string | null;
  /** False when the quest can't be cleared this week, e.g. no planned sessions. */
  available: boolean;
};

export type WeekStatus = {
  /** Monday of the week. */
  week: string;
  isoWeek: number;
  wildcard: Wildcard;
  quests: WeeklyQuestStatus[];
};

export type WeeklyEvent = {
  key: string;
  day: string;
  kind: "weekly_cleared";
  quest: WeeklyQuest;
  xp: number;
  reason: string;
};

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);

/** ISO-8601 week number of the week starting on Monday `week`. */
export function isoWeek(week: string): number {
  const thursday = addDays(week, 3);
  return Math.floor(daysBetween(`${thursday.slice(0, 4)}-01-01`, thursday) / 7) + 1;
}

export function wildcardFor(week: string, rules: Rules): Wildcard {
  return rules.wildcards[isoWeek(week) % rules.wildcards.length];
}

export type WeeklyInput = {
  snapshot: Snapshot;
  tz: string;
  startDate: string;
  today: string;
  dailyCleared: Set<string>;
  plan: PlanOutcome[];
  /** Exercise ids that count toward the daily quest; their sets are not "working sets" for weekly volume. */
  dailyExercises: Set<number>;
  history: LiftHistory;
  rules: Rules;
};

const later = (a: string | null, b: string | null) => (a == null || b == null ? null : a > b ? a : b);

/** Evaluates every week from the one holding startDate to the one holding today. */
export function evaluateWeeks(input: WeeklyInput): { weeks: WeekStatus[]; events: WeeklyEvent[] } {
  const { snapshot, tz, startDate, today, dailyCleared, plan, dailyExercises, history, rules } = input;
  const x = rules.weekly;

  // Working sets for weekly purposes: non-warm-up sets of lifts outside the daily quest, in finished sessions.
  const sessions = finishedInOrder(snapshot).map(s => ({
    s, day: localDay(s.startedAt, tz),
    work: s.sets.filter(st => isWorking(st) && st.exerciseId != null && !dailyExercises.has(st.exerciseId)),
  }));
  const planSessions = new Set(plan.map(p => p.sessionId).filter((id): id is number => id != null));
  const weighInDays = [...new Set(snapshot.bodyEntries.map(b => b.date))].sort();
  const recordCache = new Map<number, boolean>();
  const hasRecord = (s: SnapshotSession) => {
    let v = recordCache.get(s.id);
    if (v === undefined) recordCache.set(s.id, (v = history.records(s).length > 0));
    return v;
  };

  const weeks: WeekStatus[] = [];
  const events: WeeklyEvent[] = [];
  for (let week = mondayOf(startDate); week <= today; week = addDays(week, 7)) {
    const sunday = addDays(week, 6);
    const from = week > startDate ? week : startDate;
    const to = sunday < today ? sunday : today;
    const inWeek = (d: string) => d >= from && d <= to;
    const over = sunday < today;
    const weekSessions = sessions.filter(w => inWeek(w.day));

    // Full attendance: every planned session of the week done; make-ups count, even on next Monday.
    const planned = plan.filter(p => p.day >= from && p.day <= sunday);
    const attendance: WeeklyQuestStatus = { quest: "attendance", xp: x.attendance, clearedOn: null, available: planned.length > 0 };
    if (planned.length > 0) attendance.clearedOn = planned.map(p => p.doneOn).reduce(later);

    // Seven for seven: the daily cleared on all 7 days. A week that starts before the start date can't clear it.
    const seven: WeeklyQuestStatus = { quest: "seven_for_seven", xp: x.sevenForSeven, clearedOn: null, available: week >= startDate };
    if (seven.available && Array.from({ length: 7 }, (_, i) => addDays(week, i)).every(d => d <= today && dailyCleared.has(d))) seven.clearedOn = sunday;

    // Know your body: weigh-ins on at least N different days.
    const weighIns = weighInDays.filter(inWeek);
    const body: WeeklyQuestStatus = { quest: "know_your_body", xp: x.knowYourBody, clearedOn: weighIns[rules.weeklyWeighIns - 1] ?? null, available: true };

    const wildcard = wildcardFor(week, rules);
    const wild: WeeklyQuestStatus = { quest: "wildcard", xp: x.wildcard, clearedOn: null, available: true };
    if (wildcard === "record") {
      wild.clearedOn = weekSessions.find(w => hasRecord(w.s))?.day ?? null;
    } else if (wildcard === "volume") {
      const prevFrom = addDays(week, -7 * rules.wildcardVolumeWeeks);
      const prior = sessions.filter(w => w.day >= prevFrom && w.day < week).reduce((n, w) => n + w.work.length, 0);
      const avg = prior / rules.wildcardVolumeWeeks;
      wild.available = avg > 0;
      if (avg > 0) {
        let n = 0;
        for (const w of weekSessions) {
          n += w.work.length;
          if (n >= avg * rules.wildcardVolumeFactor - 1e-9) { wild.clearedOn = w.day; break; }
        }
      }
    } else if (wildcard === "rpe") {
      // Only settles once the week is over: a later session could still break it.
      const lifting = weekSessions.filter(w => w.work.length > 0);
      if (over && lifting.length > 0 && lifting.every(w => w.work.every(st => st.rpe != null))) wild.clearedOn = sunday;
    } else {
      // One extra unplanned session: a lifting session that didn't clear a planned day.
      wild.clearedOn = weekSessions.find(w => w.work.length > 0 && !planSessions.has(w.s.id))?.day ?? null;
    }

    const parts = [attendance, seven, body, wild];
    const sweep: WeeklyQuestStatus = {
      quest: "clean_sweep", xp: x.cleanSweep, available: parts.every(p => p.available),
      clearedOn: parts.map(p => p.clearedOn).reduce(later),
    };

    const quests = [...parts, sweep];
    weeks.push({ week, isoWeek: isoWeek(week), wildcard, quests });
    for (const q of quests) {
      if (!q.clearedOn || q.clearedOn > today || q.clearedOn < startDate) continue;
      events.push({
        key: `weekly:${week}:${q.quest}`, day: q.clearedOn, kind: "weekly_cleared", quest: q.quest, xp: q.xp,
        reason: q.quest === "wildcard" ? `Weekly quest cleared: wildcard (${wildcard})` : `Weekly quest cleared: ${q.quest.replace(/_/g, " ")}`,
      });
    }
  }
  return { weeks, events };
}
