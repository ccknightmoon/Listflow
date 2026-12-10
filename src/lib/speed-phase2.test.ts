import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { pausedAutomationUsers } from "./speed-settings-server";
import { parseSpeedSettings, speedPatch, SPEED_DEFAULTS } from "./speed-settings";
import { splitHaulCost } from "./hauls";
import ReplyHelpers from "@/components/ReplyHelpers";

describe("speed plan Phase 2 extras", () => {
  it("pause all automations: off by default, one switch, read for every seller", async () => {
    expect(SPEED_DEFAULTS.automationsPaused).toBe(false);
    expect(speedPatch({ automationsPaused: true })).toEqual({ values: { automationsPaused: true } });
    expect(parseSpeedSettings({ automationsPaused: "yes" }).automationsPaused).toBe(false);
    const db = { from: () => ({ select: () => ({ in: async () => ({ data: [{ user_id: "a", speed_settings: { automationsPaused: true } }, { user_id: "b", speed_settings: null }], error: null }) }) }) };
    expect([...(await pausedAutomationUsers(db as never, ["a", "b"]))]).toEqual(["a"]);
    // Can't read the switch -> treat as paused (fail closed).
    expect([...(await pausedAutomationUsers({ from: () => { throw new Error("x"); } } as never, ["a"]))]).toEqual(["a"]);
    const cron = readFileSync("src/app/api/cron/snapshot-listings/route.ts", "utf8");
    expect(cron.match(/pausedUsers\.has\(row\.user_id\)/g)?.length).toBe(2); // morning (drops + relist, via approvals-cron), offers
    expect(readFileSync("src/lib/approvals-server.ts", "utf8")).toContain("automationsPaused"); // approving waits while paused
    expect(readFileSync("src/app/api/listings/bulk-floor/route.ts", "utf8")).toContain("automationsPaused");
  });
  it("haul cost in one tap: split by price to the cent", () => {
    const split = splitHaulCost(40, [{ id: "0", price: 40 }, { id: "1", price: 12 }, { id: "2", price: 28 }], "price");
    expect(split).toEqual({ "0": 20, "1": 6, "2": 14 });
    const page = readFileSync("src/app/batch-upload/page.tsx", "utf8");
    expect(page).toContain('splitHaulCost(total, idx.map((i) => ({ id: String(i), price: parseMoneyText(priceTextFor(i)) })), "price")');
  });
  it("buyer questions: the opened one is drafted by AI on its own, never sent", () => {
    const html = renderToStaticMarkup(createElement(ReplyHelpers, { question: "Pit to pit?", itemId: "1", onFill: () => {}, autoDraft: true }));
    // Before a draft has arrived the hint doesn't claim one exists (review item 18).
    expect(html).not.toContain("AI drafted this");
    const page = readFileSync("src/app/messages/page.tsx", "utf8");
    expect(page.match(/autoDraft=\{!text\.trim\(\)\}/g)?.length).toBe(2);
    // A late auto draft never replaces what the seller typed.
    expect(page.match(/auto && prev\[key\]\?\.trim\(\) \? prev/g)?.length).toBe(2);
  });
});
