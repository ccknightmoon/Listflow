import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidSubscription, pushConfigured, saleAlertPayload, sendSaleAlerts } from "./push";
import { fakeDb } from "@/test/fake-db";

afterEach(() => vi.unstubAllEnvs());

describe("sale alerts", () => {
  it("off without VAPID keys", async () => {
    expect(pushConfigured({})).toBe(false);
    const { db } = fakeDb({ push_subscriptions: [{ id: "1", user_id: "u", endpoint: "https://x", p256dh: "p", auth: "a" }] });
    const send = vi.fn();
    expect(await sendSaleAlerts(db, "u", [{ listingId: "1", title: "Tee" }], send as never)).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
  it("sends to each device; forgets gone ones", async () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U");
    vi.stubEnv("VAPID_PRIVATE_KEY", "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls");
    const { db } = fakeDb({ push_subscriptions: [
      { id: "1", user_id: "u", endpoint: "https://a", p256dh: "p", auth: "a" },
      { id: "2", user_id: "u", endpoint: "https://b", p256dh: "p", auth: "a" },
    ] });
    const send = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(Object.assign(new Error("gone"), { statusCode: 410 }));
    expect(await sendSaleAlerts(db, "u", [{ listingId: "1", title: "Tee" }], send as never)).toBe(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(JSON.parse(send.mock.calls[0][1])).toMatchObject({ body: "Tee", url: "/ship" });
  });
  it("payload + validation", () => {
    expect(saleAlertPayload([{ listingId: "1", title: "A" }, { listingId: "2", title: "B" }]).title).toBe("Sold 2 items 🎉");
    expect(isValidSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a", auth: "b" } })).toBe(true);
    expect(isValidSubscription({ endpoint: "http://x", keys: { p256dh: "a", auth: "b" } })).toBe(false);
  });
});
