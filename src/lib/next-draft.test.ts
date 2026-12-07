import { describe, it, expect } from "vitest";
import { pickNextDraft } from "./next-draft";

describe("pickNextDraft", () => {
  it("takes the next one in order, wrapping, skipping sent ones", () => {
    expect(pickNextDraft(["a", "b", "c"], "a", () => false)).toBe("b");
    expect(pickNextDraft(["a", "b", "c"], "b", (id) => id === "c")).toBe("a");
    expect(pickNextDraft(["a"], "a", () => false)).toBeNull();
    expect(pickNextDraft(["x", "y"], "gone", () => false)).toBe("x");
  });
});
