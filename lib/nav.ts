// App navigation (SPEC.md §14): the bottom bar, the More sheet's entries and which tab is lit.
// Pure data and helpers, no React, so the rules are easy to test (lib/__tests__/nav.test.ts).

export type TabKey = "home" | "quests" | "train" | "progress" | "more";

/** A bar slot either goes somewhere (href) or opens a sheet (Train, More). */
export type BarItem = { key: TabKey; label: string; icon: string; href?: string };

export const BAR: BarItem[] = [
  { key: "home", label: "Home", icon: "home", href: "/system" },
  // Interim until the Quests screen exists (R3): the quest windows on the System page.
  { key: "quests", label: "Quests", icon: "scroll", href: "/system#quests" },
  { key: "train", label: "Train", icon: "dumbbell" },
  { key: "progress", label: "Progress", icon: "progress", href: "/progress" },
  { key: "more", label: "More", icon: "menu" },
];

export type MoreItem = { href: string; label: string; icon: string; adminOnly?: boolean };

// Food, run import, Strava, tape measurements and body fat are hidden (§14): no entries here.
export const MORE: MoreItem[] = [
  { href: "/exercises", label: "Exercises", icon: "exercises" },
  { href: "/routines", label: "Loadouts", icon: "routines" },
  { href: "/builder", label: "Builder", icon: "builder" },
  { href: "/history", label: "History", icon: "history" },
  { href: "/body", label: "Body", icon: "body" },
  { href: "/week", label: "This week", icon: "calendar" },
  { href: "/settings", label: "Settings", icon: "settings" },
  { href: "/admin", label: "Admin", icon: "admin", adminOnly: true },
];

/** Where the Train sheet's links go. */
export const DAILY_HREF = "/system#daily";
export const LOADOUTS_HREF = "/routines";

export function moreItems(isAdmin: boolean): MoreItem[] {
  return MORE.filter(i => !i.adminOnly || isAdmin);
}

/** "/system#quests?x" → { path: "/system", hash: "#quests" }. Query strings are ignored. */
export function splitHref(href: string): { path: string; hash: string } {
  const i = href.indexOf("#");
  const path = (i < 0 ? href : href.slice(0, i)).split("?")[0] || "/";
  return { path, hash: i < 0 ? "" : href.slice(i) };
}

/**
 * Is the nav entry `href` the page at `path`? `path` is the current pathname, optionally with
 * its #hash. A plain href also covers its sub-pages ("/settings" is lit on "/settings/import");
 * an href with a hash only matches that exact page and hash.
 */
export function isActive(path: string, href: string): boolean {
  const cur = splitHref(path);
  const target = splitHref(href);
  if (target.hash) return cur.path === target.path && cur.hash === target.hash;
  if (target.path === "/") return cur.path === "/";
  return cur.path === target.path || cur.path.startsWith(target.path + "/");
}

/**
 * The one bar tab to light for `path` (pathname plus optional #hash). A hash entry wins over a
 * plain one on the same page (Quests over Home on /system#quests), and pages reached from the
 * More sheet light More.
 */
export function activeTab(path: string): TabKey | null {
  const links = BAR.filter(i => i.href);
  const exact = links.find(i => splitHref(i.href!).hash && isActive(path, i.href!));
  if (exact) return exact.key;
  const plain = links.find(i => !splitHref(i.href!).hash && isActive(path, i.href!));
  if (plain) return plain.key;
  return MORE.some(i => isActive(path, i.href)) ? "more" : null;
}

/** The bar is hidden during a live workout (and on a finished one being edited). */
export function hidesBar(path: string): boolean {
  return path.startsWith("/session/");
}
