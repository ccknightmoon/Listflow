import { describe, it, expect } from "vitest";
import { memoryDb } from "@/test/memory-db";
import { importLiveItem } from "@/lib/ebay-item-import";
import type { LiveItem } from "@/lib/ebay-item";

const live: LiveItem = {
  itemId: "256111222333", title: "Levi's 501 Jeans 32x30", descriptionHtml: "<p>Great</p>", price: 28, quantity: 1, quantitySold: 0,
  sku: "1004", conditionId: 3000, conditionName: "Pre-owned - Good", conditionDescription: null, categoryId: "11483", categoryName: "Men:Jeans",
  specifics: { Brand: ["Levi's"] }, pictures: ["https://i.ebayimg.com/1.jpg"], storeCategoryId: null, status: "Active",
  startTime: null, endTime: null, watchCount: 0, inventoryModel: false,
};
const unique = [{ table: "drafts", cols: ["user_id", "ebay_listing_id"], name: "drafts_user_listing_unique" }, { table: "drafts", cols: ["custom_sku"], name: "drafts_custom_sku_unique" }];

describe("importLiveItem", () => {
  it("reuses the draft already linked to the listing", async () => {
    const m = memoryDb({ drafts: [{ id: "d-existing", user_id: "u1", ebay_listing_id: live.itemId }], app_settings: [] }, { unique });
    const r = await importLiveItem(m.db, "u1", live.itemId, { live });
    expect(r).toMatchObject({ draftId: "d-existing", created: false });
    expect(m.tables.drafts).toHaveLength(1);
  });

  it("creates a linked draft from eBay's data", async () => {
    const m = memoryDb({ drafts: [], app_settings: [{ user_id: "u1" }] }, { unique });
    const r = await importLiveItem(m.db, "u1", live.itemId, { live });
    expect(r).toMatchObject({ created: true });
    expect(m.tables.drafts).toHaveLength(1);
    expect(m.tables.drafts[0]).toMatchObject({ id: r.draftId, user_id: "u1", ebay_listing_id: live.itemId, custom_sku: "1004", title: live.title, quantity: 1 });
  });

  it("another user's draft for the same item number is not theirs", async () => {
    const m = memoryDb({ drafts: [{ id: "other", user_id: "u2", ebay_listing_id: live.itemId, custom_sku: "x1" }], app_settings: [] }, { unique });
    const r = await importLiveItem(m.db, "u1", live.itemId, { live });
    expect(r.created).toBe(true);
    expect(m.tables.drafts.filter((d) => d.user_id === "u1")).toHaveLength(1);
  });
});
