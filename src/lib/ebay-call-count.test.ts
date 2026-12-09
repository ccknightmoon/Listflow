import { describe, it, expect, afterEach } from "vitest";
import { countEbayCall, flushEbayCallCounts, setCallCountWriter } from "@/lib/ebay-call-count";
import { ebayContext } from "@/lib/ebay-request-context";

const ctx = (userId: string) => ({ userId, ebayUserId: null, encryptedRefreshToken: "x", policies: {} }) as unknown as Parameters<typeof ebayContext.run>[0];

describe("eBay call counts", () => {
  const env = process.env.SUPABASE_SERVICE_ROLE_KEY;
  afterEach(() => { setCallCountWriter(null); process.env.SUPABASE_SERVICE_ROLE_KEY = env; });

  it("adds up calls per seller, day and call name", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    const got: string[] = [];
    setCallCountWriter(async (u, d, c, n) => { got.push(`${u} ${d} ${c} ${n}`); });
    const now = new Date("2026-12-09T12:00:00Z");
    ebayContext.run(ctx("a"), () => { countEbayCall("GetItem", now); countEbayCall("GetItem", now); countEbayCall("ReviseItem", now); });
    ebayContext.run(ctx("b"), () => countEbayCall("GetItem", now));
    await flushEbayCallCounts();
    expect(got.sort()).toEqual(["a 2026-12-09 GetItem 2", "a 2026-12-09 ReviseItem 1", "b 2026-12-09 GetItem 1"]);
  });

  it("does nothing outside a seller's eBay context, and a failed write never throws", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "k";
    let calls = 0;
    setCallCountWriter(async () => { calls++; throw new Error("db down"); });
    countEbayCall("GetItem");
    await flushEbayCallCounts();
    expect(calls).toBe(0);
    ebayContext.run(ctx("a"), () => countEbayCall("GetItem"));
    await expect(flushEbayCallCounts()).resolves.toBeUndefined();
    expect(calls).toBe(1);
  });
});
