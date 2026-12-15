import { route, int } from "@/lib/api";
import { saveToLoadout } from "@/lib/system/loadoutService";

// POST: "Save today's numbers to the loadout?" → Yes (SPEC §14). Writes this finished workout's
// numbers into the loadout it was started from. The server compares again; the body is unused.
export const POST = route<{ id: string }>(({ user, params }) => saveToLoadout(user, int(params.id)));
