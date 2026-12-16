import { route } from "@/lib/api";
import { confirmCheckin } from "@/lib/system/service";

// POST /api/system/checkin { kind: "rest" | "eat" | "stretch" }: confirms today's check-in (SPEC §10a)
// and returns the System view.
export const POST = route(({ user, body }) => confirmCheckin(user.id, body && typeof body === "object" ? body : {}));
