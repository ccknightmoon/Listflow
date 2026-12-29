import { describe, expect, it } from "vitest";
import { aiPriceFill } from "@/lib/draft-row";
import { newSession, recordItemDone, summarizeSession, parseSessionSummary } from "@/lib/session-metrics";
import { lookupPrice, priceInputFor, type PriceLookupDeps } from "@/lib/price-lookup-server";
import type { PriceSuggestion } from "@/lib/pricing";

describe("aiPriceFill", () => {
  it("only takes a real suggestion", () => {
    expect(aiPriceFill({ aiPrice: 32, aiPriceSource: "estimate" })).toBeNull();
    expect(aiPriceFill({ aiPrice: 32 })).toBeNull();
    expect(aiPriceFill({ aiPrice: 0, aiPriceSource: "comps" })).toBeNull();
    expect(aiPriceFill({ aiPrice: 24.994, aiPriceSource: "own" })).toEqual({ ai_price: 24.99, ai_price_source: "own" });
  });
});

describe("Ready at arrival in the session summary", () => {
  it("counts ready items and the ones still changed", () => {
    const s = newSession();
    recordItemDone(s, 0, "listed", [], true);
    recordItemDone(s, 1, "listed", ["price"], true);
    recordItemDone(s, 2, "listed", ["sku"], false);
    const sum = summarizeSession(s);
    expect(sum.readyItems).toBe(2);
    expect(sum.readyCorrected).toBe(1);
    expect(parseSessionSummary(sum)?.readyCorrected).toBe(1);
  });
  it("leaves the numbers out when nothing was measured", () => {
    const s = newSession();
    recordItemDone(s, 0, "listed", []);
    expect(summarizeSession(s).readyItems).toBeUndefined();
  });
});

describe("lookupPrice", () => {
  const comps: PriceSuggestion = { suggestedPrice: 30, avgSold: 30, activeRangeLow: 20, activeRangeHigh: 40, sellOdds: "High", comparableSoldCount: 0, comparableActiveCount: 8 };
  it("asks all three sources at once and picks", async () => {
    const started: string[] = [];
    const deps: PriceLookupDeps = {
      comps: async () => { started.push("comps"); return comps; },
      own: async () => { started.push("own"); return null; },
      house: async () => { started.push("house"); return null; },
    };
    const p = await lookupPrice(priceInputFor({ suggestedTitle: "Nike Tee", brand: "Nike", condition: "Pre-owned", itemType: "T-Shirt", size: "L" }), deps);
    expect(started.sort()).toEqual(["comps", "house", "own"]);
    expect(p.priceSource).toBe("comps");
  });
  it("reads the uploaded photo when only its link came (big batches)", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const asked: string[] = [];
    const deps: PriceLookupDeps = {
      comps: async (i) => { seen.push(i as unknown as Record<string, unknown>); return comps; }, own: async () => null, house: async () => null,
      photo: async (u) => { asked.push(u); if (u.includes("gone")) throw new Error("gone"); return "PHOTO"; },
    };
    const ask = (hint: { image?: string; imageUrl?: string }) => lookupPrice(priceInputFor({ suggestedTitle: "Nike Tee" }, hint), deps);
    await ask({ imageUrl: "/api/photos/u/a.jpg" });
    await ask({ image: "SMALL", imageUrl: "/api/photos/u/a.jpg" }); // the phone's own copy wins: nothing to read
    const p = await ask({ imageUrl: "/api/photos/u/gone.jpg" }); // unreadable: still priced by words
    expect(seen.map((s) => s.image)).toEqual(["PHOTO", "SMALL", undefined]);
    expect(seen.some((s) => "imageUrl" in s)).toBe(false);
    expect(asked).toEqual(["/api/photos/u/a.jpg", "/api/photos/u/gone.jpg"]);
    expect(p.priceSource).toBe("comps");
  });
  it("throws with no data at all", async () => {
    const none: PriceLookupDeps = { comps: async () => { throw new Error("x"); }, own: async () => null, house: async () => null };
    await expect(lookupPrice(priceInputFor({ suggestedTitle: "x" }), none)).rejects.toThrow();
  });
});
