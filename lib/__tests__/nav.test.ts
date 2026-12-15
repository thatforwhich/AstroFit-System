import { describe, expect, it } from "vitest";
import { activeTab, BAR, DAILY_HREF, hidesBar, isActive, MORE, moreItems, splitHref } from "../nav";

describe("isActive", () => {
  it("matches a page and its sub-pages, not look-alike paths", () => {
    expect(isActive("/system", "/system")).toBe(true);
    expect(isActive("/settings/import", "/settings")).toBe(true);
    expect(isActive("/systematic", "/system")).toBe(false);
    expect(isActive("/progress", "/system")).toBe(false);
  });

  it("only matches the root on the root", () => {
    expect(isActive("/", "/")).toBe(true);
    expect(isActive("/system", "/")).toBe(false);
  });

  it("matches a hash entry only on that page with that hash", () => {
    expect(isActive("/system#quests", "/system#quests")).toBe(true);
    expect(isActive("/system", "/system#quests")).toBe(false);
    expect(isActive("/system#daily", "/system#quests")).toBe(false);
    expect(isActive("/progress#quests", "/system#quests")).toBe(false);
  });

  it("ignores the hash and query of the current page for plain entries", () => {
    expect(isActive("/system#quests", "/system")).toBe(true);
    expect(isActive("/history?page=2", "/history")).toBe(true);
  });
});

describe("splitHref", () => {
  it("separates path and hash", () => {
    expect(splitHref("/system#quests")).toEqual({ path: "/system", hash: "#quests" });
    expect(splitHref("/progress")).toEqual({ path: "/progress", hash: "" });
    expect(splitHref("#daily")).toEqual({ path: "/", hash: "#daily" });
  });
});

describe("activeTab", () => {
  it("lights Home on the System and Quests on the Quests page (R3)", () => {
    expect(activeTab("/system")).toBe("home");
    expect(activeTab("/system#daily")).toBe("home");
    expect(activeTab("/quests")).toBe("quests");
    expect(activeTab("/quests#daily")).toBe("quests");
    // The old quest anchor on the System page is just Home now.
    expect(activeTab("/system#quests")).toBe("home");
  });

  it("lights Progress on Progress", () => {
    expect(activeTab("/progress")).toBe("progress");
  });

  it("lights More on pages reached from the More sheet", () => {
    for (const p of ["/exercises/12", "/routines", "/builder", "/history", "/body", "/week", "/settings", "/admin"]) {
      expect(activeTab(p)).toBe("more");
    }
  });

  it("lights nothing on pages outside the bar and the More sheet", () => {
    expect(activeTab("/session/4")).toBe(null);
    expect(activeTab("/food")).toBe(null);
  });
});

describe("bar and More sheet", () => {
  it("has the five bar slots in order, with Home on the System", () => {
    expect(BAR.map(i => i.key)).toEqual(["home", "quests", "train", "progress", "more"]);
    expect(BAR[0].href).toBe("/system");
    expect(BAR.find(i => i.key === "quests")?.href).toBe("/quests");
    expect(BAR.find(i => i.key === "train")?.href).toBeUndefined();
    expect(BAR.find(i => i.key === "more")?.href).toBeUndefined();
  });

  it("shows Admin to admins only", () => {
    expect(moreItems(false).some(i => i.href === "/admin")).toBe(false);
    expect(moreItems(true).some(i => i.href === "/admin")).toBe(true);
  });

  it("has no entry for hidden features (SPEC §14)", () => {
    for (const hidden of ["/food", "/strava", "/import"]) {
      expect(MORE.some(i => isActive(hidden, i.href))).toBe(false);
    }
  });

  it("says Loadouts, never routines, in labels (SPEC §13)", () => {
    const labels = [...BAR, ...MORE].map(i => i.label);
    expect(labels).toContain("Loadouts");
    expect(labels.some(l => /routine/i.test(l))).toBe(false);
  });

  it("sends Log daily quest to the daily window", () => {
    expect(DAILY_HREF).toBe("/system#daily");
  });
});

describe("hidesBar", () => {
  it("hides the bar during a workout only", () => {
    expect(hidesBar("/session/12")).toBe(true);
    expect(hidesBar("/system")).toBe(false);
    expect(hidesBar("/history")).toBe(false);
  });
});
