import { describe, it, expect } from "vitest";
import { decideSync, hasLocalEdits, parseSellerEventIds, fieldsFromEbay } from "@/lib/ebay-sync";
import type { LiveItem } from "@/lib/ebay-item";

const base = { id: "d", ebay_listing_id: "256000000001", ebay_revision_hash: "A".repeat(32), ebay_synced_at: "2026-11-24T10:00:00.000Z", updated_at: "2026-11-24T10:00:01.000Z" };

describe("decideSync", () => {
  it("in sync when nothing changed on eBay", () => expect(decideSync(base, base.ebay_revision_hash, true)).toBe("in-sync"));
  it("takes eBay's version when only eBay changed", () => expect(decideSync(base, "B".repeat(32), true)).toBe("updated"));
  it("conflict when both changed", () => {
    const edited = { ...base, updated_at: "2026-11-24T10:05:00.000Z" };
    expect(hasLocalEdits(edited)).toBe(true);
    expect(decideSync(edited, "B".repeat(32), true)).toBe("conflict");
  });
  it("baseline on first sync, untracked before migration 034", () => {
    expect(decideSync({ ...base, ebay_revision_hash: null }, "B".repeat(32), true)).toBe("baseline");
    expect(decideSync(base, "B".repeat(32), false)).toBe("untracked");
  });
});

describe("GetSellerEvents", () => {
  it("reads changed item numbers", () => {
    const xml = "<R><Ack>Success</Ack><ItemArray><Item><ItemID>256000000001</ItemID></Item><Item><ItemID>256000000002</ItemID></Item><Item><ItemID>256000000001</ItemID></Item></ItemArray></R>";
    expect(parseSellerEventIds(xml)).toEqual(["256000000001", "256000000002"]);
    expect(parseSellerEventIds("<R><Ack>Failure</Ack></R>")).toBeNull();
  });
});

describe("fieldsFromEbay", () => {
  it("never touches Listflow-only fields", () => {
    const live = { itemId: "1", title: "T", descriptionHtml: "<p>x</p>", price: 9, quantity: 1, quantitySold: 0, sku: "9", conditionId: 1000, conditionName: "New with tags", conditionDescription: null, categoryId: "1", categoryName: "A", specifics: {}, pictures: [], storeCategoryId: null, status: "Active", startTime: null, endTime: null, watchCount: 0, inventoryModel: false } as LiveItem;
    const f = fieldsFromEbay(live) as Record<string, unknown>;
    expect(f).not.toHaveProperty("custom_sku");
    expect(f).not.toHaveProperty("cost_basis");
    expect(f).not.toHaveProperty("ebay_listing_id");
    expect(f.suggested_price).toBe(9);
  });
});

describe("mergeFromEbay (Dec 16: eBay-app edits always come in)", async () => {
  const { mergeFromEbay } = await import("@/lib/ebay-sync");
  const eb = (o: Record<string, unknown> = {}) => ({ title: "Vintage Tee", photo_urls: ["e1", "e2"], thumbnail_url: "e1", suggested_price: 30, description: "<p>d</p>", item_specifics: { categoryId: "1", aspects: { Size: ["L"] } }, quantity: 1, ...o });
  it("new main photo on eBay comes in after photo cleanup + a price drop (Sel's Dec 15 batch)", () => {
    const base = eb({ suggested_price: 35 });
    const draft = { ...eb(), item_specifics: { categoryId: "1", aspects: { Size: ["L"] }, measurements: ["m"] } };
    const ebay = eb({ photo_urls: ["e2", "e1"], thumbnail_url: "e2" });
    const m = mergeFromEbay(draft, base, ebay, true);
    expect(m.patch).toEqual({ photo_urls: ["e2", "e1"], thumbnail_url: "e2" });
    expect(m.conflicts).toEqual([]);
  });
  it("keeps a Listflow-only edit waiting for Update", () => {
    const m = mergeFromEbay(eb({ description: "<p>mine</p>" }), eb(), eb(), true);
    expect(m.patch).toEqual({});
    expect(m.kept).toEqual(["description"]);
  });
  it("both changed: the face follows eBay, other fields are a conflict", () => {
    const m = mergeFromEbay(eb({ title: "Mine", description: "<p>mine</p>" }), eb(), eb({ title: "eBay", description: "<p>ebay</p>" }), true);
    expect(m.patch).toEqual({ title: "eBay" });
    expect(m.conflicts).toEqual(["description"]);
    expect(m.nextBase.description).toBe("<p>d</p>");
  });
  it("no base yet: face always follows eBay; if saved since, the rest waits", () => {
    const draft = eb({ thumbnail_url: "old", photo_urls: ["old"], description: "plain" });
    expect(mergeFromEbay(draft, null, eb(), true)).toMatchObject({ patch: { photo_urls: ["e1", "e2"], thumbnail_url: "e1" }, kept: ["description"], conflicts: [] });
    expect(mergeFromEbay(draft, null, eb(), false).patch).toMatchObject({ description: "<p>d</p>" });
  });
  it("Listflow-only item specifics keys never count as a change and are kept", () => {
    const draft = { ...eb(), item_specifics: { categoryId: "1", aspects: { Size: ["L"] }, noTag: true } };
    expect(mergeFromEbay(draft, eb(), eb(), true).patch).toEqual({});
    const m = mergeFromEbay(draft, eb(), eb({ item_specifics: { categoryId: "1", aspects: { Size: ["XL"] } } }), true);
    expect(m.patch.item_specifics).toMatchObject({ noTag: true, aspects: { Size: ["XL"] } });
  });
});
