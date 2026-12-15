import { bad, route } from "@/lib/api";
import { sessionView } from "@/lib/system/service";

// GET /api/system/live?session=N: what finishing that workout now would add (per-set XP, quest
// progress, momentum, the projected total), or its tally once it is finished (R4, SPEC §4 and §14).
export const GET = route(({ req, user }) => {
  const id = Number(req.nextUrl.searchParams.get("session"));
  if (!Number.isInteger(id) || id <= 0) throw bad("session must be a workout id");
  return sessionView(user.id, id);
});
