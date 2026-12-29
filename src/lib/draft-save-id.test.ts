import { describe, expect, it } from "vitest";
import { draftSaveId, sameSavedItem } from "./draft-save-id";

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
describe("draftSaveId", () => {
  it("stays the same when another photo becomes the main one", () => {
    const photos = [{ pid: id(0) }, { pid: id(1) }, { pid: id(2) }];
    expect(draftSaveId(photos, [1, 2])).toBe(id(1));
    expect(draftSaveId(photos, [2, 1])).toBe(id(1));
  });
  it("no photo id (an older batch): the database picks", () => {
    expect(draftSaveId([{}], [0])).toBeUndefined();
    expect(draftSaveId([{ pid: "c3a1" }], [0])).toBeUndefined();
    expect(draftSaveId([], [])).toBeUndefined();
  });
});
describe("sameSavedItem", () => {
  it("same photos, or unknown photos, is the same item", () => {
    expect(sameSavedItem(["a", "b"], ["b", "a", "c"])).toBe(true);
    expect(sameSavedItem(null, ["a"])).toBe(true);
  });
  it("only one moved photo in common isn't", () => {
    expect(sameSavedItem(["a", "b", "c"], ["a", "z"])).toBe(false);
  });
});
