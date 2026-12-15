import { bad, route } from "@/lib/api";
import { progressView } from "@/lib/system/service";

// GET /api/system/progress?weeks=N&tz=Zone: the Progress screen's bodyweight chart (weigh-ins, the
// 7-day average, the target lane, "at this pace") and its latest workout days with their XP (R6,
// SPEC §11 and §14). weeks: 0 for all of it, default 12. tz is used only before the System is set up.
export const GET = route(({ req, user }) => {
  const q = req.nextUrl.searchParams;
  const weeks = Number(q.get("weeks") ?? 12);
  if (!Number.isInteger(weeks) || weeks < 0 || weeks > 520) throw bad("weeks must be a whole number from 0 to 520");
  return progressView(user.id, { weeks, tz: q.get("tz") });
});
