import { describe, it, expect, vi } from "vitest";
import { fakeSupabase } from "@/test/fake-supabase";

vi.mock("@/lib/description-settings-server", () => ({ loadDescriptionSettings: async () => ({ storeFooter: null, descPrefs: {} }) }));
vi.mock("@/lib/ebay-inventory", async (orig) => ({
  ...(await orig<typeof import("@/lib/ebay-inventory")>()),
  inventoryRequest: vi.fn(async () => ({ status: 200, data: { fulfillmentPolicies: [{ fulfillmentPolicyId: "S1", name: "Calc", shippingOptions: [{ costType: "CALCULATED", optionType: "DOMESTIC" }], categoryTypes: [{ default: true }] }] } })),
}));
vi.mock("@/lib/ebay-item", async (orig) => ({
  ...(await orig<typeof import("@/lib/ebay-item")>()),
  getLiveItem: vi.fn(async () => ({ error: "offline" })),
}));
vi.mock("@/lib/ebay-category", () => ({ chooseCategory: async () => ({ categoryId: "155183" }) }));
const revise = vi.fn();
const tradingAdd = vi.fn();
vi.mock("@/lib/trading-publish", async (orig) => ({
  ...(await orig<typeof import("@/lib/trading-publish")>()),
  reviseDraftListing: (...a: unknown[]) => revise(...a),
  publishDraftTrading: (...a: unknown[]) => tradingAdd(...a),
}));

import { publishDraft } from "@/lib/publish-draft";

const draft = {
  id: "11111111-2222-3333-4444-555555555555", user_id: "u1", title: "Nike Hoodie Mens L", condition: "Excellent used", suggested_price: 25,
  photo_urls: ["https://x/1.jpg"], custom_sku: "1001", ebay_listing_id: "256000000001", package_override: { weightOz: 16 },
};

describe("Update on eBay (Trading revise)", () => {
  it("a network error keeps the live listing linked and says it's unchanged", async () => {
    revise.mockRejectedValueOnce(new Error("socket hang up"));
    const fake = fakeSupabase({ drafts: { data: draft } });
    const conn = { userId: "u1", policies: { shippingCalculatedId: "S1", returnPolicyId: null } } as never;
    const res = await publishDraft({ supabase: fake.client as never, userId: "u1", connection: conn }, { draftId: draft.id, allowRelist: true });
    const body = await res.json();
    expect(body.error).toMatch(/unchanged/);
    expect(body.listingEnded).toBeUndefined();
    const cleared = fake.calls.some((c) => c.table === "drafts" && c.ops.some(([m, a]) => m === "update" && (a[0] as Record<string, unknown>)?.ebay_listing_id === null));
    expect(cleared).toBe(false);
  });
});

describe("Check with eBay (verifyOnly)", () => {
  it("never claims a SKU on the draft (an open batch screen would see it as changed elsewhere)", async () => {
    const { NextResponse } = await import("next/server");
    tradingAdd.mockResolvedValueOnce(NextResponse.json({ success: true, verified: true, verifyOnly: true }));
    const fake = fakeSupabase({ drafts: { data: { ...draft, custom_sku: null, ebay_listing_id: null } } });
    const conn = { userId: "u1", policies: { shippingCalculatedId: "S1", returnPolicyId: null } } as never;
    const res = await publishDraft({ supabase: fake.client as never, userId: "u1", connection: conn }, { draftId: draft.id, verifyOnly: true });
    expect((await res.json()).success).toBe(true);
    const wroteSku = fake.calls.some((c) => c.table === "drafts" && c.ops.some(([m, a]) => m === "update" && "custom_sku" in ((a[0] as Record<string, unknown>) ?? {})));
    expect(wroteSku).toBe(false);
    expect((tradingAdd.mock.calls[0][0] as { sku: string }).sku).toMatch(/^CHK\d+$/);
  });
});
