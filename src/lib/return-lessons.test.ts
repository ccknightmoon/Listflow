import { describe, it, expect } from "vitest";
import { lessonKind, returnLessons } from "@/lib/return-lessons";
import { returnHistoryPath, type OpenReturn } from "@/lib/ebay-returns";

const ret = (reason: string, refund: number | null, itemId: string | null = "1"): OpenReturn => ({
  returnId: Math.random().toString(), buyer: "b", itemId, transactionId: null, reason, comments: "", openedAt: null,
  sellerAction: null, respondBy: null, refund, state: "CLOSED", url: "",
});

describe("returnLessons", () => {
  it("sorts reasons into kinds", () => {
    expect(lessonKind("doesnt fit")).toBe("fit");
    expect(lessonKind("not as described")).toBe("described");
    expect(lessonKind("arrived damaged")).toBe("damaged");
    expect(lessonKind("no longer need item")).toBe("mind");
    expect(lessonKind("")).toBe("other");
  });
  it("groups, totals and orders biggest first, other last", () => {
    const l = returnLessons([ret("doesnt fit", 20, "a"), ret("wrong size", 10, "b"), ret("not as described", 30), ret("something", 5)]);
    expect(l.map((x) => x.kind)).toEqual(["fit", "described", "other"]);
    expect(l[0]).toMatchObject({ count: 2, refunds: 30, itemIds: ["a", "b"] });
  });
  it("history path stays inside eBay's 18-month window", () => {
    const p = returnHistoryPath(9999, new Date("2026-12-11T00:00:00Z"));
    expect(p).toContain("creation_date_range_from=2025-06-19");
    expect(p).toContain("creation_date_range_to=2026-12-11");
  });
});
