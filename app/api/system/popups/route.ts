import { route } from "@/lib/api";
import { popupsView } from "@/lib/system/service";

// GET /api/system/popups: just the unseen System windows, for the app-wide popup (M5).
export const GET = route(({ user }) => popupsView(user.id));
