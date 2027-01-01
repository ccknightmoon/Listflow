import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({ requireUser: async () => ({ user: { id: "u1" } }) }));
vi.mock("@/lib/ebay-connection", () => ({ requireEbayConnection: async () => ({ userId: "u1" }) }));
vi.mock("@/lib/ebay-request-context", () => ({ ebayContext: { run: (_c: unknown, fn: () => unknown) => fn() } }));
const choose = vi.hoisted(() => vi.fn());
const refill = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ebay-category", () => ({ chooseCategory: choose }));
vi.mock("@/lib/listing-enrich", () => ({ refillForCategory: refill }));
import { POST } from "./route";

const post = async (body: unknown) => (await POST(new Request("http://x", { method: "POST", body: JSON.stringify(body) }) as NextRequest)).json();
beforeEach(() => { choose.mockReset(); refill.mockReset().mockImplementation(async (_k: unknown, i: object) => i); });

describe("Make it Youth M", () => {
  const body = { kids: "Boys", title: "SpongeBob T-Shirt Medium", itemType: "T-Shirt", brand: "Gildan", aspects: { Size: ["M"], Department: ["Teens"] } };
  it("finds eBay's kids' category and re-checks the fields, with no AI call", async () => {
    choose.mockResolvedValue({ categoryId: "175521", categoryPath: "Clothing > Kids > Boys", needsReview: false });
    const r = await post(body);
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ department: "Boys" }));
    expect(refill.mock.calls[0][0]).toBeNull();
    expect(r).toMatchObject({ categoryId: "175521", aspects: { Size: ["M"], Department: ["Boys"] } });
  });
  it("says so, and changes nothing, when no kids' category fits", async () => {
    choose.mockResolvedValue({ categoryId: "15687", categoryPath: null, needsReview: true });
    expect((await post(body)).error).toMatch(/kids' category/);
    expect(refill).not.toHaveBeenCalled();
  });
});
