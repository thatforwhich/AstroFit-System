// SPEC §5: weekly quests, Monday 00:00 → Sunday 23:59 local. Pure.
// Each quest is awarded on the local day it is first cleared. Only days on or after the
// System start date count toward a week's quests. Full attendance and the "extra" wildcard
// count workouts against the user's weekly target (SPEC §4, §5).

import { addDays, localDay, mondayOf } from "../tz";
import { finishedInOrder, isWorking } from "./lifts";
import type { Rules, Wildcard } from "./rules";
import type { Snapshot } from "./snapshot";

export type WeeklyQuest = "attendance" | "seven_for_seven" | "know_your_body" | "wildcard" | "clean_sweep";

/** The weekly quests' names, as the screens and the log show them (SPEC §5). */
export const WEEKLY_NAMES: Readonly<Record<WeeklyQuest, string>> = {
  attendance: "Full attendance", seven_for_seven: "Seven for seven", know_your_body: "Know your body", wildcard: "Wildcard", clean_sweep: "Clean sweep",
};
/** What this week's wildcard asks for, in a word or two, for the log. */
export const WILDCARD_NAMES: Readonly<Record<Wildcard, string>> = {
  record: "new record", volume: "more working sets", rpe: "RPE on every set", extra: "one extra workout",
};

export type WeeklyQuestStatus = {
  quest: WeeklyQuest;
  xp: number;
  /** Local day it cleared, or null if it hasn't (yet). */
  clearedOn: string | null;
  /** False when the quest can't be cleared this week, e.g. "one more than the target" with a target of 7. */
  available: boolean;
};

export type WeekStatus = {
  /** Monday of the week. */
  week: string;
  isoWeek: number;
  wildcard: Wildcard;
  quests: WeeklyQuestStatus[];
  /** Counted workouts this week so far (SPEC §4), on or after the start date and not on paused days. */
  workouts: number;
  /** The weekly target in effect. */
  target: number;
  /** Days this week (on or after the start date, up to today) with the daily quest cleared: Seven for seven's progress. */
  dailies: number;
  /** Days this week (same span) with a weigh-in: Know your body's progress. */
  weighIns: number;
  /**
   * SPEC §6.2: no shortfall penalty for a week that contains the start date or a paused day. Weeks
   * that end before the start date are exempt too (SPEC §2: those days never give penalties); the
   * engine never asks for them.
   */
  shortfallExempt: boolean;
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
  /** Days with a counted workout (SPEC §4), on or after the start date and not paused. */
  counted: Set<string>;
  /** The weekly target: counted workouts a week (SPEC §5). */
  target: number;
  /** Days with a new e1RM record (SPEC §4 New record), for the record wildcard. */
  recordDays: Set<string>;
  /** Paused days (SPEC §6.5). */
  paused: Set<string>;
  /** Exercise ids that count toward the daily quest; their sets are not "working sets" for weekly volume. */
  dailyExercises: Set<number>;
  rules: Rules;
};

const later = (a: string | null, b: string | null) => (a == null || b == null ? null : a > b ? a : b);

/**
 * Builds a function that evaluates one week (by its Monday) as of `today`, given the days whose
 * daily quest was cleared so far. The engine calls it inside its day loop, because the daily
 * quest's targets depend on rank, which depends on XP, which weekly quests feed.
 */
export function weeklyEvaluator(input: WeeklyInput) {
  const { snapshot, tz, startDate, counted, target, recordDays, paused, dailyExercises, rules } = input;
  const x = rules.weekly;

  // Working sets for weekly purposes: non-warm-up sets of lifts outside the daily quest, in finished sessions.
  const sessions = finishedInOrder(snapshot).map(s => ({
    s, day: localDay(s.startedAt, tz),
    work: s.sets.filter(st => isWorking(st) && st.exerciseId != null && !dailyExercises.has(st.exerciseId)),
  }));
  const byWeek = new Map<string, typeof sessions>();
  for (const w of sessions) {
    const m = mondayOf(w.day);
    byWeek.set(m, [...(byWeek.get(m) ?? []), w]);
  }
  const workoutDays = [...counted].sort();
  const records = [...recordDays].sort();
  const weighInDays = [...new Set(snapshot.bodyEntries.map(b => b.date))].sort();

  return (week: string, today: string, dailyCleared: Set<string>): { status: WeekStatus; events: WeeklyEvent[] } => {
    const sunday = addDays(week, 6);
    const from = week > startDate ? week : startDate;
    const to = sunday < today ? sunday : today;
    const inWeek = (d: string) => d >= from && d <= to;
    const over = sunday < today;
    const weekSessions = (byWeek.get(week) ?? []).filter(w => inWeek(w.day));

    // Full attendance: the week's `target`-th counted workout.
    const workouts = workoutDays.filter(inWeek);
    const attendance: WeeklyQuestStatus = { quest: "attendance", xp: x.attendance, clearedOn: workouts[target - 1] ?? null, available: true };

    // Seven for seven: the daily cleared on all 7 days. A week that starts before the start date can't clear it.
    const seven: WeeklyQuestStatus = { quest: "seven_for_seven", xp: x.sevenForSeven, clearedOn: null, available: week >= startDate };
    if (seven.available && Array.from({ length: 7 }, (_, i) => addDays(week, i)).every(d => d <= today && dailyCleared.has(d))) seven.clearedOn = sunday;

    // Know your body: weigh-ins on at least N different days.
    const weighIns = weighInDays.filter(inWeek);
    const body: WeeklyQuestStatus = { quest: "know_your_body", xp: x.knowYourBody, clearedOn: weighIns[rules.weeklyWeighIns - 1] ?? null, available: true };

    const wildcard = wildcardFor(week, rules);
    const wild: WeeklyQuestStatus = { quest: "wildcard", xp: x.wildcard, clearedOn: null, available: true };
    if (wildcard === "record") {
      wild.clearedOn = records.find(inWeek) ?? null;
    } else if (wildcard === "volume") {
      let prior = 0;
      for (let i = 1; i <= rules.wildcardVolumeWeeks; i++) for (const w of byWeek.get(addDays(week, -7 * i)) ?? []) prior += w.work.length;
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
      // One workout more than the weekly target. A target of 7 leaves no room for it.
      wild.available = target < 7;
      wild.clearedOn = workouts[target] ?? null;
    }

    const parts = [attendance, seven, body, wild];
    const sweep: WeeklyQuestStatus = {
      quest: "clean_sweep", xp: x.cleanSweep, available: parts.every(p => p.available),
      clearedOn: parts.map(p => p.clearedOn).reduce(later),
    };

    const quests = [...parts, sweep];
    const events: WeeklyEvent[] = [];
    for (const q of quests) {
      if (!q.clearedOn || q.clearedOn > today || q.clearedOn < startDate) continue;
      events.push({
        key: `weekly:${week}:${q.quest}`, day: q.clearedOn, kind: "weekly_cleared", quest: q.quest, xp: q.xp,
        reason: q.quest === "wildcard" ? `Weekly quest cleared: Wildcard (${WILDCARD_NAMES[wildcard]})` : `Weekly quest cleared: ${WEEKLY_NAMES[q.quest]}`,
      });
    }
    // `week` is a Monday, so week <= startDate means the week contains the start date or ends before it.
    let shortfallExempt = week <= startDate;
    for (let i = 0; i < 7 && !shortfallExempt; i++) if (paused.has(addDays(week, i))) shortfallExempt = true;
    let dailies = 0;
    for (let d = from; d <= to; d = addDays(d, 1)) if (dailyCleared.has(d)) dailies++;
    return {
      status: { week, isoWeek: isoWeek(week), wildcard, quests, workouts: workouts.length, target, dailies, weighIns: weighIns.length, shortfallExempt },
      events,
    };
  };
}
