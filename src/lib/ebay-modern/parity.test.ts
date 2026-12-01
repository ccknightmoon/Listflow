import { describe, it, expect } from "vitest";
import { sameValue, compareRecords, isAdmin } from "./parity";
import { readFileSync } from "node:fs";

describe("parity check (read-only legacy vs modern comparison)", () => {
  it("treats equivalent values as equal", () => {
    expect(sameValue(19.5, "19.50")).toBe(true);
    expect(sameValue("2026-11-30T15:00:00.000Z", "2026-11-30T15:00:00Z")).toBe(true);
    expect(sameValue(null, "")).toBe(true);
    expect(sameValue(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameValue({ Size: ["M"] }, { Size: ["M"] })).toBe(true);
    expect(sameValue(19.5, 19.49)).toBe(false);
    expect(sameValue("Tee", null)).toBe(false);
  });
  it("reports missing ids and field mismatches, skipping known gaps", () => {
    const legacy: Array<{ id: string; title: string; price: number; watch: number | null }> = [{ id: "1", title: "Tee", price: 20, watch: 3 }, { id: "2", title: "Hat", price: 10, watch: 0 }];
    const modern = [{ id: "1", title: "Tee ", price: 21, watch: null }, { id: "3", title: "Cap", price: 5, watch: null }];
    const r = compareRecords("x", legacy, modern, (x) => x.id, ["title", "price", "watch"], ["watch"]);
    expect(r.onlyLegacy).toEqual(["2"]);
    expect(r.onlyModern).toEqual(["3"]);
    expect(r.mismatches).toEqual([{ id: "1", field: "price", legacy: 20, modern: 21 }]);
    expect(r.expectedGaps).toEqual(["watch"]);
  });
  it("admin only via ADMIN_USER_IDS (unset = nobody)", () => {
    expect(isAdmin("u1", {})).toBe(false);
    expect(isAdmin("u1", { ADMIN_USER_IDS: "u0, u1" })).toBe(true);
  });
  it("never writes: the parity module only uses read calls", () => {
    const src = readFileSync("src/lib/ebay-modern/parity.ts", "utf8");
    for (const w of ["AddFixedPriceItem", "ReviseFixedPriceItem", "EndItem", "Relist", "AddMemberMessageRTQ", "RespondToBestOffer", "createListing", "updateListing", "endListing", ".insert(", ".update(", ".delete("]) expect(src, w).not.toContain(w);
  });
});
