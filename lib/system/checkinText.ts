// What the System says about check-ins and its advice (SPEC §10a). The check-in messages and the
// finish-screen lines are the spec's own words. Pure and client-safe. Tested in
// __tests__/checkins.test.ts.

import type { CheckinKind } from "./checkins";

export const CHECKIN_NAMES: Record<CheckinKind, string> = { rest: "Rest", eat: "Eat", stretch: "Stretch" };

export const CHECKIN_MESSAGES: Record<CheckinKind, string> = {
  rest: "Recovery is part of the work. Rest today.",
  eat: "Weight is behind target. Eat more.",
  stretch: "Five minutes of stretching before you leave.",
};

/** Under the finish tally of every counted workout. No XP. */
export const FINISH_ADVICE: readonly string[] = [
  "Eat a real meal with protein in the next few hours.",
  "Five minutes of stretching before you leave.",
];

/** On Home, on a rest day after a counted workout. No XP. */
export const MOBILITY_ADVICE = "Rest day. Keep it to light mobility work.";
