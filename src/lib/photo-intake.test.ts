import { describe, expect, it } from "vitest";
import { createIntakeStore, createNumberer, describeFiles, timeLeftText } from "./photo-intake";
import { createLanePacer, createLimiter } from "./concurrency";

describe("photo intake", () => {
  it("numbers photos in shot order as they finish, closing the gap of one that couldn't be read", () => {
    const got: Array<[number, string]> = [];
    const n = createNumberer<string>(10, (i, x) => got.push([i, x]));
    n(2, "c"); n(0, "a");
    expect(got).toEqual([[10, "a"]]);
    n(1, null); n(3, "d");
    expect(got).toEqual([[10, "a"], [11, "c"], [12, "d"]]);
  });
  it("counts, keeps pictures in place and works out the time left", () => {
    let t = 0;
    const s = createIntakeStore(0, () => t);
    expect(s.get()).toBeNull();
    s.begin(101);
    expect(s.get()).toMatchObject({ total: 101, done: 0, leftSec: null });
    for (let i = 0; i < 11; i++) { t = 5000 + i * 200; s.ready(i, `p${i}`); }
    s.setTotal(101);
    expect(s.get()!.done).toBe(11);
    expect(s.get()!.leftSec).toBeCloseTo(18); // 90 left at 5 a second
    s.end();
    expect(s.get()).toBeNull();
  });
  it("time left in plain words", () => {
    expect(timeLeftText(null)).toBeNull();
    expect(timeLeftText(2)).toBe("almost done");
    expect(timeLeftText(18)).toBe("about 20 seconds left");
    expect(timeLeftText(61)).toBe("about 2 minutes left");
    expect(timeLeftText(60)).toBe("about 1 minute left");
  });
  it("describes what the phone handed over", () => {
    expect(describeFiles([{ type: "image/jpeg", size: 2048 }, { type: "", size: 0 }])).toEqual({ total: 2, types: { jpeg: 1, unknown: 1 }, avgKb: 1 });
  });
});

describe("upload lanes", () => {
  it("goes up after six quick uploads and back down on a failure or a slow one", () => {
    const p = createLanePacer(4, 6);
    for (let i = 0; i < 5; i++) expect(p(1000, true)).toBe(4);
    expect(p(1000, true)).toBe(6);
    expect(p(4000, true)).toBe(6);
    expect(p(9000, true)).toBe(4);
    for (let i = 0; i < 6; i++) p(1000, true);
    expect(p(100, false)).toBe(1);
  });
  it("one at a time on a weak signal, back to normal after two decent uploads (Dec 30)", () => {
    const p = createLanePacer(4, 6);
    expect(p(30_000, true)).toBe(1);
    expect(p(12_000, true)).toBe(1);
    expect(p(3000, true)).toBe(1);
    expect(p(3000, true)).toBe(4);
  });
  it("a raised limit starts waiting work at once", async () => {
    const l = createLimiter(1);
    const free: Array<() => void> = [];
    const jobs = [1, 2, 3].map(() => l.run(() => new Promise<void>((r) => free.push(r))));
    expect(l.active).toBe(1);
    l.setLimit(3);
    expect(l.active).toBe(3);
    free.forEach((f) => f());
    await Promise.all(jobs);
    expect(l.active).toBe(0);
  });
});
