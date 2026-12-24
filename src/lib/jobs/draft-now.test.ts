import { describe, expect, it } from "vitest";
import { withDraftNow } from "./draft-now";

describe("withDraftNow", () => {
  const job = { title: "AI title", price: 30, floor: 24, thumbnail: "old.jpg", ready: true };
  it("the seller's saved edits win over what the AI said", () => {
    expect(withDraftNow(job, { title: "My title", suggested_price: "149.99", best_offer_floor: null, thumbnail_url: "new.jpg" }))
      .toEqual({ title: "My title", price: 149.99, floor: null, thumbnail: "new.jpg", ready: true });
  });
  it("blanks on the draft keep the job's own values", () => {
    expect(withDraftNow(job, { title: " ", suggested_price: null, best_offer_floor: null, thumbnail_url: null })).toEqual(job);
  });
});
