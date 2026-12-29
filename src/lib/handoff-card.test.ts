// Server-finished items come back as normal cards on the batch screen (Sel, Dec 14, 2026).
import { describe, it, expect } from "vitest";
import { handoffCard } from "@/lib/handoff-card";

const urls: Record<number, string> = { 4: "/p/4.jpg", 5: "/p/5.jpg", 6: "/p/6.jpg" };
const urlOf = (i: number) => urls[i];
const analysis = { suggestedTitle: "Vintage Leather Fringe Jacket", itemType: "Jacket", brand: "Wilsons", size: "M", condition: "Pre-owned", color: "Brown", flaws: "" };

describe("handoffCard", () => {
  it("turns a finished job into the card's answer, price, SKU and the server's photo order", () => {
    const c = handoffCard({ draft_id: "d1", result: { price: 64.99, floor: 52, sku: "1772", tagPhoto: "/p/5.jpg", card: { analysis, pricing: { suggestedPrice: 64.99 }, photoOrder: ["/p/6.jpg", "/p/4.jpg", "/p/5.jpg"], cost: null, storeCategory: { id: "123", name: "Jackets" } } } }, [4, 5, 6], urlOf);
    expect(c).toMatchObject({ draftId: "d1", order: [6, 4, 5], price: "64.99", floor: "52", sku: "1772", cost: null, storeCategory: { id: "123" } });
    expect(c!.result.tagPhotoId).toBe(5);
    expect(c!.result.suggestedTitle).toBe("Vintage Leather Fringe Jacket");
    expect((c!.result as { pricing?: unknown }).pricing).toEqual({ suggestedPrice: 64.99 });
  });
  it("keeps the page's order when a photo can't be matched", () => {
    const c = handoffCard({ draft_id: "d1", result: { card: { analysis, photoOrder: ["/p/6.jpg", "/x.jpg", "/p/5.jpg"] } } }, [4, 5, 6], urlOf);
    expect(c!.order).toBeNull();
  });
  it("older jobs (no card data) and auto-listed items keep the Done-on-the-server line", () => {
    expect(handoffCard({ draft_id: "d1", result: { price: 10 } }, [4], urlOf)).toBeNull();
    expect(handoffCard({ draft_id: "d1", result: { card: { analysis }, autoList: { scheduled: true } } }, [4], urlOf)).toBeNull();
    expect(handoffCard({ draft_id: null, result: { card: { analysis } } }, [4], urlOf)).toBeNull();
  });
});
