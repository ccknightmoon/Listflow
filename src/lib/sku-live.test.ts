import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ebay-listings", () => ({ fetchAllOfListType: vi.fn(), isListTypeError: () => false, toListing: vi.fn() }));
import { findLiveSkuHolder } from "@/lib/sku-live";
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
