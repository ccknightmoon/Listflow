import { describe, expect, it } from "vitest";
import { solveSkuRun, bestRunStart, shiftFrom } from "./sku-run";

describe("SKU cards as one run", () => {
  it("Sel's Dec 11 batch comes out 1751-1761", () => {
    const r = solveSkuRun(["1751", "1752", "1753", "1753", "1754", "1955", "157", "1758", "1758", "1760", "1760"]);
    expect(r.codes).toEqual(["1751", "1752", "1753", "1754", "1755", "1756", "1757", "1758", "1759", "1760", "1761"]);
    expect(r.doubtful).toEqual([]);
  });
  it("two misreads side by side and the last card", () => {
    expect(solveSkuRun(["101", "102", "1O3", "184", "105", "106", "167"]).codes).toEqual(["101", "102", "103", "104", "105", "106", "107"]);
  });
  it("keeps a real skipped card", () => {
    const r = solveSkuRun(["101", "102", "104", "105", "106"]);
    expect(r.codes).toEqual(["101", "102", "104", "105", "106"]);
    expect(r.skipped).toEqual(["103"]);
    expect(r.fixed).toEqual([]);
  });
  it("a card the sharp re-read is sure of is flagged, not changed", () => {
    const r = solveSkuRun(["101", "102", "193", "104", "105"], { sure: [false, false, true, false, false] });
    expect(r.codes[2]).toBe("193");
    expect(r.doubtful).toEqual([2]);
  });
  it("never renumbers onto a SKU another draft already has", () => {
    const r = solveSkuRun(["101", "102", "102", "104"], { used: new Set(["103"]) });
    expect(r.codes[2]).toBe("102");
    expect(r.doubtful).toEqual([2]);
  });
  it("no clear run = nothing changes", () => {
    expect(bestRunStart(["5", "90", "300"])).toBeNull();
    expect(solveSkuRun(["5", "90", "300"]).fixed).toEqual([]);
  });
  it("keeps leading zeros", () => {
    expect(solveSkuRun(["041", "042", "042", "044"]).codes).toEqual(["041", "042", "043", "044"]);
  });
  it("a misread right after a real skip is fixed, nothing else moves (Sel's vest, Dec 12)", () => {
    const a = solveSkuRun(["1751", "1752", "1753", "1755", "1956", "1757"]);
    expect(a.codes).toEqual(["1751", "1752", "1753", "1755", "1756", "1757"]);
    expect(a.fixed).toEqual([{ group: 4, from: "1956", to: "1756" }]);
    expect(a.skipped).toEqual(["1754"]);
    expect(solveSkuRun(["1753", "1755", "1956", "1757", "1758", "1759"]).codes).toEqual(["1753", "1755", "1756", "1757", "1758", "1759"]);
    expect(solveSkuRun(["1755", "1956", "1757"]).codes).toEqual(["1755", "1756", "1757"]);
  });
  it("first and last cards: fixed only when one number is a digit away", () => {
    expect(solveSkuRun(["1956", "1757", "1758"]).codes).toEqual(["1756", "1757", "1758"]);
    expect(solveSkuRun(["1757", "1758", "1959"]).codes).toEqual(["1757", "1758", "1759"]);
    const far = solveSkuRun(["1757", "1758", "2041"]);
    expect(far.codes[2]).toBe("2041");
    expect(far.doubtful).toEqual([2]);
  });
  it("after a skip, a card that could be two numbers is flagged, not guessed", () => {
    // 1752 -> 1756: the middle card could be 1753, 1754 or 1755.
    const r = solveSkuRun(["1751", "1752", "1888", "1756", "1757"]);
    expect(r.codes[2]).toBe("1888");
    expect(r.doubtful).toEqual([2]);
  });
  it("runs that count down work too", () => {
    expect(solveSkuRun(["120", "119", "178", "117", "116"]).codes).toEqual(["120", "119", "118", "117", "116"]);
  });
  it("cards in no order (another seller's style) are left alone", () => {
    const r = solveSkuRun(["A12", "907", "33", "5120", "61"]);
    expect(r.fixed).toEqual([]);
    expect(r.codes).toEqual(["A12", "907", "33", "5120", "61"]);
  });
  it("shift the rest after a typed SKU", () => {
    expect(shiftFrom(["10", "11", "99", "13", "14"], 2, "12")).toEqual([]);
    expect(shiftFrom(["10", "11", "12", "12", "13"], 2, "12")).toEqual([{ group: 3, to: "13" }, { group: 4, to: "14" }]);
  });
});

describe("sharp card re-read answer", () => {
  it("keeps good rows, O -> 0, drops junk", async () => {
    const { parseCardReads } = await import("./sku-run");
    expect(parseCardReads('```json\n{"cards":[{"index":0,"code":"17O5","sure":true},{"index":5,"code":"9"},{"index":1,"code":"1756"}]}```', 2)).toEqual([
      { index: 0, code: "1705", sure: true },
      { index: 1, code: "1756", sure: false },
    ]);
    expect(parseCardReads("nope", 2)).toEqual([]);
  });
});
