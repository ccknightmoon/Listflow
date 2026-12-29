import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { homeNotices } from "./home-notices";
import { attentionItems } from "./attention";
import { showCrossList } from "./crosslist";
import { usableAutomations } from "@/components/AutomationSettings";
import NeedsAttention from "@/components/NeedsAttention";

const zero = { toShip: 0, offers: 0, questions: 0, approvals: 0, failedListings: 0, draftsNeedPhoto: 0, draftsNeedPrice: 0, stale: 0 };

describe("Home's one to-do list", () => {
  it("shows nothing when everything is fine", () => {
    expect(homeNotices({ health: { problems: 0, latest: null }, storage: { warnings: [] }, level: { available: true, summary: { tone: "good", headline: "Top Rated", warnings: [] } }, missingPermissions: [] })).toEqual([]);
    expect(homeNotices({})).toEqual([]);
  });
  it("a seller level at risk, a needed reconnect, photo space and a found problem are rows, most serious first", () => {
    const n = homeNotices({
      health: { problems: 1, latest: "t" },
      storage: { warnings: ["Photo storage is 80% full."], storage: { level: "warn" } },
      level: { available: true, summary: { tone: "bad", headline: "Below standard", warnings: ["Late shipments are over the limit"] } },
      missingPermissions: ["sell.inventory"],
      importFailures: 2,
    });
    expect(n.map((x) => x.key)).toEqual(["level", "permission", "import", "storage", "health"]);
    expect(n[0]).toMatchObject({ tone: "danger", detail: "Late shipments are over the limit" });
  });
  it("storage stays hidden from sellers who aren't the owner", () => {
    expect(homeNotices({ storage: { hidden: true, warnings: ["x"] } })).toEqual([]);
  });
  it("changes waiting for an OK count as a job, after buyers", () => {
    expect(attentionItems({ ...zero, approvals: 12, offers: 1 }).map((i) => [i.key, i.href])).toEqual([["offers", "/offers"], ["approvals", "/approvals"]]);
  });
  it("counts problems with the jobs, and only a found problem can be hidden", () => {
    const notices = homeNotices({ health: { problems: 1, latest: "t" }, missingPermissions: ["x"] });
    const html = renderToString(createElement(NeedsAttention, { counts: { ...zero, toShip: 2 }, notices })).replace(/<!-- -->/g, "");
    expect(html).toContain("4 to do");
    expect(html).not.toContain("All caught up");
    expect(html).toContain('<a href="/api/ebay/connect?scopes=modern"');
    expect(html.match(/aria-label="Hide: /g)).toHaveLength(1);
  });
});

describe("what can't be used isn't shown", () => {
  it("automation cards whose server side is off are hidden", () => {
    expect(usableAutomations({ autoOffersLive: false, live: { drops: false, sales: false, promoted: false } })).toEqual({ offers: false, drops: false, promoted: false });
    expect(usableAutomations({ autoOffersLive: true, live: { drops: true, sales: false, promoted: true } })).toEqual({ offers: true, drops: true, promoted: true });
  });
  it("cross-listing is hidden while paused, unless the item is marked as listed elsewhere", () => {
    expect(showCrossList(undefined)).toBe(false);
    expect(showCrossList([])).toBe(false);
    expect(showCrossList(["depop"])).toBe(true);
    expect(showCrossList([], false)).toBe(true);
  });
});
