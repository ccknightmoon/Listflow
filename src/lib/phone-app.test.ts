import { describe, expect, it } from "vitest";
import { arrivedPhotos, parsePhoneBatch, phoneWait, photoGroupFile, PHONE_GIVE_UP_MS, withArrived } from "./phone-app";

const ID = "0b9f7a52-3f0e-4a56-8c1d-0123456789ab";
const file = (i: number, size = 10, at = i, test = false) => ({ name: photoGroupFile(ID, i, test), size, at });

describe("parsePhoneBatch", () => {
  it("takes a good request and drops repeats", () => {
    expect(parsePhoneBatch({ batchId: ID, count: 3, times: [1, null, "x"], need: [0, 2, 2] })).toEqual({ batchId: ID, count: 3, times: [1, null, null], need: [0, 2], test: false });
  });
  it("refuses bad ids, counts and photo numbers", () => {
    for (const b of [null, { batchId: "../x", count: 1 }, { batchId: ID, count: 0 }, { batchId: ID, count: 501 }, { batchId: ID, count: 2, need: [2] }, { batchId: ID, count: 2, need: [-1] }, { batchId: ID, count: 500, need: Array.from({ length: 101 }, (_, i) => i) }]) {
      expect(typeof parsePhoneBatch(b)).toBe("string");
    }
  });
  it("ignores times that don't line up", () => {
    expect(parsePhoneBatch({ batchId: ID, count: 2, times: [5] })).toMatchObject({ times: [null, null] });
  });
});

describe("arrivedPhotos", () => {
  it("counts real files of this batch only", () => {
    const r = arrivedPhotos([file(0), file(1, 0), file(2, 30), file(3, 5, 3, true), { name: "other.jpg", size: 9, at: 1 }], ID, 4, false);
    expect([...r.have]).toEqual([0, 2]);
    expect(r).toMatchObject({ bytes: 40, lastAt: 2 });
  });
});

describe("phoneWait", () => {
  const t0 = 1_000_000;
  it("runs when all are in, waits while they come, gives up after 12 quiet hours", () => {
    expect(phoneWait(5, 5, t0, t0, t0)).toEqual({ do: "run" });
    expect(phoneWait(5, 2, t0, t0, t0 + 60_000)).toEqual({ do: "wait", ms: 60_000 });
    expect(phoneWait(5, 2, t0, t0, t0 + 3_600_000)).toEqual({ do: "wait", ms: 600_000 });
    expect(phoneWait(5, 2, t0, t0, t0 + PHONE_GIVE_UP_MS)).toEqual({ do: "run" });
    expect(phoneWait(5, 0, 0, t0, t0 + PHONE_GIVE_UP_MS)).toEqual({ do: "skip" });
  });
});

it("withArrived keeps photos and times lined up and stops the waiting", () => {
  expect(withArrived({ photoUrls: ["a", "b", "c"], times: [1, 2, 3], phone: true, cards: true }, new Set([0, 2]))).toEqual({ photoUrls: ["a", "c"], times: [1, 3], cards: true, missingPhotos: 1 });
});
