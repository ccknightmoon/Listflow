import { describe, it, expect } from "vitest";
import { parseSoldElsewhere, ALREADY_ENDED } from "./sold-elsewhere";

describe("sold on another site", () => {
  it("accepts a place and an optional price", () => {
    expect(parseSoldElsewhere({ place: "poshmark", price: "24.5" })).toEqual({ ok: true, place: "poshmark", price: 24.5 });
    expect(parseSoldElsewhere({ place: "in_person" })).toEqual({ ok: true, place: "in_person", price: null });
    expect(parseSoldElsewhere({ place: "vinted" }).ok).toBe(false);
    expect(parseSoldElsewhere({ place: "etsy", price: -1 }).ok).toBe(false);
  });
  it("treats an already-ended listing as done", () => {
    expect(ALREADY_ENDED.test("The auction has already ended.")).toBe(true);
    expect(ALREADY_ENDED.test("Internal error")).toBe(false);
  });
});
