import { describe, expect, it } from "vitest";
import {
  approvalExpiryHours, combinedMessage, flushDue, hoursToNextRoundup, inQuietHours, parseNotificationsPatch, resolveNotifications,
  routeAlert, storeNotifications, withPreset, withType, type QueuedAlert,
} from "@/lib/notifications";
import { shipAlertWindow } from "@/lib/ship-alert-server";
import { buyerAlertMessage } from "@/lib/buyer-alerts-server";

const q = (type: QueuedAlert["type"], viaRoundup = true, body = ""): QueuedAlert => ({ type, title: type, body, url: "/x", createdAt: "2026-12-11T10:00:00Z", viaRoundup });

describe("resolve / store", () => {
  it("defaults to Recommended with an 8 AM roundup", () => {
    const p = resolveNotifications(null);
    expect(p.preset).toBe("recommended");
    expect(p.roundupHours).toEqual([8]);
    expect(p.types.offers).toBe("now");
    expect(p.types.sale).toBe("roundup");
    expect(p.quiet).toEqual({ on: true, from: 21, to: 7 });
    expect(p.dailyLimit).toBe(8);
  });
  it("stores only changes from the style", () => {
    const p = withType(resolveNotifications(null), "ship", "off");
    expect(p.preset).toBe("custom");
    expect(storeNotifications(p)).toEqual({ preset: "custom", types: { ship: "off" } });
    expect(storeNotifications(resolveNotifications(null))).toEqual({ preset: "recommended" });
  });
  it("matching a style again picks it", () => {
    const p = withType(withType(resolveNotifications(null), "ship", "off"), "ship", "roundup");
    expect(p.preset).toBe("recommended");
    expect(withPreset(p, "once_a_day").types.offers).toBe("roundup");
  });
  it("odd values fall back, patch validates", () => {
    const p = resolveNotifications({ preset: "zzz", roundupHours: [99], types: { sale: "loud" }, dailyLimit: -1 });
    expect(p.preset).toBe("recommended");
    expect(p.roundupHours).toEqual([8]);
    expect(p.types.sale).toBe("roundup");
    expect(p.dailyLimit).toBe(8);
    expect(resolveNotifications({ roundupHours: [19, 8, 8] }).roundupHours).toEqual([8, 19]);
    expect(parseNotificationsPatch({ types: { nope: "now" } }).ok).toBe(false);
    expect(parseNotificationsPatch({ dailyLimit: null }).ok).toBe(true);
    const ok = parseNotificationsPatch({ preset: "once_a_day", roundupHours: [19] });
    expect(ok.ok && ok.value).toEqual({ preset: "once_a_day", roundupHours: [19] });
  });
});

describe("routing", () => {
  const p = resolveNotifications(null);
  it("roundup types queue, off drops, now sends", () => {
    expect(routeAlert(p, "sale", { hour: 12, sentToday: 0 })).toBe("queue");
    expect(routeAlert(p, "didIt", { hour: 12, sentToday: 0 })).toBe("drop");
    expect(routeAlert(p, "offers", { hour: 12, sentToday: 0 })).toBe("now");
  });
  it("quiet hours and the daily limit hold right-away alerts", () => {
    expect(inQuietHours(p.quiet, 23)).toBe(true);
    expect(inQuietHours(p.quiet, 6)).toBe(true);
    expect(inQuietHours(p.quiet, 7)).toBe(false);
    expect(routeAlert(p, "offers", { hour: 23, sentToday: 0 })).toBe("queue");
    expect(routeAlert(p, "offers", { hour: 12, sentToday: 8 })).toBe("queue");
    expect(routeAlert({ ...p, dailyLimit: null }, "offers", { hour: 12, sentToday: 99 })).toBe("now");
  });
  it("an offer that would expire before the roundup comes now", () => {
    const once = withPreset(p, "once_a_day");
    expect(hoursToNextRoundup([8], 12)).toBe(20);
    expect(routeAlert(once, "offers", { hour: 12, sentToday: 0, expiresInHours: 10 })).toBe("now");
    expect(routeAlert(once, "offers", { hour: 12, sentToday: 0, expiresInHours: 40 })).toBe("queue");
  });
});

describe("flush", () => {
  const p = resolveNotifications(null);
  it("everything goes at a roundup hour, once per hour", () => {
    const items = [q("sale"), q("offers", false)];
    expect(flushDue(p, 8, items, null, "k").flush).toHaveLength(2);
    expect(flushDue(p, 8, items, "k", "k").flush).toHaveLength(0);
    expect(flushDue(p, 8, [], null, "k").flush).toHaveLength(0);
  });
  it("after quiet hours only held alerts go", () => {
    const r = flushDue(p, 7, [q("sale"), q("offers", false)], null, "k");
    expect(r.roundup).toBe(false);
    expect(r.flush.map((x) => x.type)).toEqual(["offers"]);
    expect(flushDue(p, 3, [q("offers", false)], null, "k").flush).toHaveLength(0);
  });
  it("one combined alert with counts", () => {
    const m = combinedMessage([q("sale"), q("sale"), q("approvals"), q("ship", true, "3 orders must ship today")], { roundup: true, hour: 19, shipCount: 3 });
    expect(m.title).toBe("Your 7 PM to-do");
    expect(m.body).toBe("2 sales · 3 to ship · 1 OK waiting");
    expect(m.url).toBe("/todo");
    expect(combinedMessage([q("offers", false)], { roundup: false, hour: 7 }).title).toBe("offers");
  });
  it("approval requests outlast the next roundup", () => {
    expect(approvalExpiryHours(p, 5)).toBe(23);
    expect(approvalExpiryHours({ ...p, roundupHours: [19] }, 20)).toBe(26);
    expect(approvalExpiryHours(withType(p, "approvals", "now"), 20)).toBe(23);
  });
});

describe("ship alert timing", () => {
  it("right away = 3 PM; roundup = the hour before each roundup; off = never", () => {
    const ny = "America/New_York";
    expect(shipAlertWindow(Date.parse("2026-12-09T20:30:00Z"), ny, "now").due).toBe(true);
    expect(shipAlertWindow(Date.parse("2026-12-09T12:30:00Z"), ny, "roundup", [8]).due).toBe(true); // 7:30 AM
    expect(shipAlertWindow(Date.parse("2026-12-09T20:30:00Z"), ny, "roundup", [8]).due).toBe(false);
    expect(shipAlertWindow(Date.parse("2026-12-09T20:30:00Z"), ny, "off").due).toBe(false);
  });
});

describe("buyer alerts text", () => {
  it("one or a count", () => {
    expect(buyerAlertMessage("offers", [{ key: "a", title: "$20.00 on Tee" }]).title).toBe("New Best Offer");
    expect(buyerAlertMessage("returns", [{ key: "a", title: "x" }, { key: "b", title: "y" }])).toMatchObject({ title: "2 returns opened", url: "/returns" });
  });
});
