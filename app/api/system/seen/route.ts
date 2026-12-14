import { route } from "@/lib/api";
import { markPopupsSeen } from "@/lib/system/service";

// POST /api/system/seen { keys?: string[], all?: true }: System windows the page has shown.
export const POST = route(({ user, body }) => markPopupsSeen(user.id, body && typeof body === "object" ? body : {}));
