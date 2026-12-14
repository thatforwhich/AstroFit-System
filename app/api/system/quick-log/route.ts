import { route } from "@/lib/api";
import { quickLogDaily } from "@/lib/system/service";

// POST /api/system/quick-log { pushup?, situp?, squat?, plank? }: logs the daily quest into today's
// "Daily Quest" session. Parts left out default to what's still needed today.
export const POST = route(({ user, body }) => quickLogDaily(user, body && typeof body === "object" ? body : {}));
