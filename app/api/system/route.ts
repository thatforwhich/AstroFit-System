import { route } from "@/lib/api";
import { systemView } from "@/lib/system/service";

// GET /api/system?offset=N: the System's state, today's quests, weekly, trials, unseen popups and a
// page of the ledger (newest first). Recomputes only when history, config, day or rules changed.
export const GET = route(({ req, user }) => {
  const offset = Number(req.nextUrl.searchParams.get("offset") ?? 0);
  return systemView(user.id, { offset: Number.isFinite(offset) ? offset : 0 });
});
