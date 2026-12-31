import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ebay-listings", () => ({ fetchAllOfListType: vi.fn(), isListTypeError: () => false, toListing: (x: unknown) => x }));
import { fetchAllOfListType } from "@/lib/ebay-listings";
import { findLiveSkuHolder, followEbaySku, forgetSkuLists } from "@/lib/sku-live";
import type { SupabaseClient } from "@supabase/supabase-js";

function db(rows: unknown[] | Error) {
  const chain = {
    select: () => chain, eq: () => chain, ilike: () => chain,
    limit: async () => (rows instanceof Error ? { data: null, error: rows } : { data: rows, error: null }),
  };
  return { from: () => chain } as unknown as SupabaseClient;
}

describe("findLiveSkuHolder", () => {
  it("finds a listed draft holding the SKU", async () => {
    const r = await findLiveSkuHolder(db([{ id: "a", title: "Wilsons jacket", custom_sku: "1777", ebay_listing_id: "111", ebay_scheduled_for: null, sold_at: null, lot_parent_id: null }]), "u", "1777", { draftId: "b" }, { ebay: false });
    expect(r.status).toBe("live");
  });
  it("is free when only this draft has it", async () => {
    const r = await findLiveSkuHolder(db([{ id: "b", title: "x", custom_sku: "1792", ebay_listing_id: null, ebay_scheduled_for: null, sold_at: null, lot_parent_id: null }]), "u", "1792", { draftId: "b" }, { ebay: false });
    expect(r.status).toBe("free");
  });
  it("never throws: a broken lookup is unknown", async () => {
    const broken = { from: () => { throw new Error("boom"); } } as unknown as SupabaseClient;
    expect((await findLiveSkuHolder(broken, "u", "1", {}, { ebay: false })).status).toBe("unknown");
  });
});

describe("listing many items in a row", () => {
  const onEbay = (...skus: string[]) => ({ items: skus.map((sku, i) => ({ listingId: `9${i}${sku}`, title: `Item ${sku}`, sku })), total: skus.length }) as never;
  const listed = (sku: string, item: string) => ({ id: `d-${sku}`, title: "x", custom_sku: sku, ebay_listing_id: item, ebay_scheduled_for: null, sold_at: null, lot_parent_id: null });
  beforeEach(() => { forgetSkuLists(); vi.mocked(fetchAllOfListType).mockReset(); });

  it("reads the store once for 50 free SKUs", async () => {
    vi.mocked(fetchAllOfListType).mockResolvedValue(onEbay("1", "2"));
    for (let i = 100; i < 150; i++) expect((await findLiveSkuHolder(db([]), "u", String(i), {})).status).toBe("free");
    expect(fetchAllOfListType).toHaveBeenCalledTimes(1);
  });
  it("a SKU on an eBay-only listing is found, and checked again before saying so", async () => {
    vi.mocked(fetchAllOfListType).mockResolvedValue(onEbay("1", "2"));
    expect((await findLiveSkuHolder(db([]), "u", "2", {})).status).toBe("live");
    vi.mocked(fetchAllOfListType).mockResolvedValue(onEbay("1")); // ended since
    expect((await findLiveSkuHolder(db([]), "u", "2", {})).status).toBe("free");
  });
  it("a draft listed a minute ago is found although the kept list is older", async () => {
    vi.mocked(fetchAllOfListType).mockResolvedValue(onEbay("1"));
    await findLiveSkuHolder(db([]), "u", "5", {});
    vi.mocked(fetchAllOfListType).mockResolvedValue({ items: [{ listingId: "777", title: "New", sku: "5" }], total: 1 } as never);
    expect((await findLiveSkuHolder(db([listed("5", "777")]), "u", "5", { draftId: "other" })).status).toBe("live");
  });
  it("one seller's list is never used for another", async () => {
    vi.mocked(fetchAllOfListType).mockResolvedValueOnce(onEbay("7")).mockResolvedValue(onEbay("8"));
    await findLiveSkuHolder(db([]), "a", "1", {});
    expect((await findLiveSkuHolder(db([]), "b", "7", {})).status).toBe("free");
  });
});

describe("followEbaySku", () => {
  const setup = (ebaySku: string) => {
    forgetSkuLists();
    vi.mocked(fetchAllOfListType).mockResolvedValue({ items: [{ listingId: "111", title: "Polo", sku: ebaySku }], total: 1 } as never);
    const updates: unknown[] = [];
    const chain = {
      select: () => (updates.length ? Promise.resolve({ data: [{ id: "d" }], error: null }) : chain), eq: () => chain,
      maybeSingle: async () => ({ data: { id: "d", custom_sku: "1905", ebay_listing_id: "111" }, error: null }),
      update: (v: unknown) => { updates.push(v); return chain; },
    };
    return { db: { from: () => chain } as unknown as SupabaseClient, updates };
  };
  it("takes the number eBay shows now", async () => {
    const { db: d, updates } = setup("1705");
    expect(await followEbaySku(d, "u", "1905", "d")).toBe(true);
    expect(updates).toEqual([{ custom_sku: "1705" }]);
  });
  it("leaves it alone while eBay still shows the SKU, or none", async () => {
    for (const sku of ["1905", ""]) {
      const { db: d, updates } = setup(sku);
      expect(await followEbaySku(d, "u", "1905", "d")).toBe(false);
      expect(updates).toEqual([]);
    }
  });
});
