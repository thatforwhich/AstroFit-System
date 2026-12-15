import { route } from "@/lib/api";
import { updateConfig } from "@/lib/system/service";

// PUT /api/system/config: enable, start date, time zone, pauses, exercise mapping, weekly target. See updateConfig.
export const PUT = route(({ user, body }) => updateConfig(user.id, body && typeof body === "object" ? body : {}));
