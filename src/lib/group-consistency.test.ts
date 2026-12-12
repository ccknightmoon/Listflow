import { describe, expect, it } from "vitest";
import { findTwoItems, settleGroups } from "@/lib/group-consistency";
import { clearlyOneItem, colorsConflict, identityOf, parseFingerprints, photoFit, typesConflict, type Fingerprint } from "@/lib/photo-fingerprint";
import { hugeLimit } from "@/lib/split-check";

const fp = (shot: Fingerprint["shot"], type: Fingerprint["type"], colors: Fingerprint["colors"], fabric: Fingerprint["fabric"] = "unknown", print = false): Fingerprint => ({ shot, type, colors, print, fabric });
const redTee = (shot: Fingerprint["shot"] = "front") => fp(shot, "tee", ["red"], "knit", true);
const jeans = (shot: Fingerprint["shot"] = "front") => fp(shot, "jeans", ["blue"], "denim");
const blackHoodie = (shot: Fingerprint["shot"] = "front") => fp(shot, "sweatshirt", ["black"], "fleece");
const tag = () => fp("tag", "other", []);
const all = (groups: number[][]) => groups.flat().sort((a, b) => a - b);

describe("photo fingerprints", () => {
  it("parses only valid entries, never trusts bad indexes", () => {
    const out = parseFingerprints([{ index: 0, shot: "front", type: "tee", colors: ["red", "bogus"], print: true, fabric: "knit" }, { index: 9 }, { index: 1, shot: "??" }], 2);
    expect(out[0]).toEqual({ shot: "front", type: "tee", colors: ["red"], print: true, fabric: "knit" });
    expect(out[1]).toEqual({ shot: "other", type: "other", colors: [], print: false, fabric: "unknown" });
    expect(parseFingerprints("nope", 3)).toEqual([null, null, null]);
  });

  it("is tolerant of look-alikes, strict on clear differences", () => {
    expect(colorsConflict(["navy"], ["black"])).toBe(false);
    expect(colorsConflict(["red"], ["black"])).toBe(true);
    expect(typesConflict("sweatshirt", "jacket")).toBe(false);
    expect(typesConflict("tee", "jeans")).toBe(true);
    expect(photoFit(tag(), [redTee(), redTee("back")])).toBe("unknown");
    expect(photoFit(fp("tape", "tee", ["red"]), [redTee(), redTee("back")])).toBe("fits");
    expect(photoFit(jeans(), [redTee(), redTee("back")])).toBe("conflict");
  });

  it("finds an item's identity only with a clear majority", () => {
    expect(identityOf([redTee(), redTee("back"), jeans()])?.length).toBe(2);
    expect(identityOf([redTee(), jeans()])).toBeNull();
    expect(clearlyOneItem([redTee(), redTee("back"), redTee("front"), tag()])).toBe(true);
    expect(clearlyOneItem([redTee(), redTee("back"), jeans()])).toBe(false);
  });
});

describe("settleGroups", () => {
  it("leaves a clean batch alone", () => {
    const groups = [[0, 1, 2], [3, 4, 5], [6, 7, 8]];
    const fps = [redTee(), redTee("back"), tag(), jeans(), jeans("back"), tag(), blackHoodie(), blackHoodie("back"), tag()];
    const r = settleGroups({ groups, codes: ["100", "101", "102"], fps, position: "last" });
    expect(r.groups).toEqual(groups);
    expect(r.corrections).toEqual([]);
    expect(r.suspects).toEqual([]);
  });

  // Photos 3-4 were shot after a long pause and show the jeans: both clues agree.
  const times = [0, 5_000, 10_000, 100_000, 105_000, 110_000, 115_000, 120_000];
  it("moves photos only when the pause AND the look agree", () => {
    const fps = [redTee(), redTee("back"), tag(), jeans(), fp("tape", "jeans", ["blue"]), jeans(), jeans("back"), tag()];
    const r = settleGroups({ groups: [[0, 1, 2, 3, 4], [5, 6, 7]], codes: ["100", "101"], fps, times, position: "last" });
    expect(r.groups).toEqual([[0, 1, 2], [3, 4, 5, 6, 7]]);
    expect(r.corrections).toHaveLength(1);
    expect(r.corrections[0].text).toMatch(/Moved 2 photos to Item 2/);
    expect(r.suspects).toEqual([]);
  });

  it("only flags (never moves) when the look isn't known", () => {
    const fps: Array<Fingerprint | null> = new Array(8).fill(null);
    const r = settleGroups({ groups: [[0, 1, 2, 3, 4], [5, 6, 7]], codes: ["100", "101"], fps, times, position: "last" });
    expect(r.groups).toEqual([[0, 1, 2, 3, 4], [5, 6, 7]]);
    expect(r.corrections).toEqual([]);
    expect(r.suspects.map((s) => s.kind)).toEqual(["cut_off"]);
  });

  it("clears a pause flag when the photos clearly belong where they are", () => {
    const fps = [redTee(), redTee("back"), tag(), redTee("back"), fp("tape", "tee", ["red"]), jeans(), jeans("back"), tag()];
    const r = settleGroups({ groups: [[0, 1, 2, 3, 4], [5, 6, 7]], codes: ["100", "101"], fps, times, position: "last" });
    expect(r.groups).toEqual([[0, 1, 2, 3, 4], [5, 6, 7]]);
    expect(r.suspects).toEqual([]);
  });

  it("asks (one tap) when only the look says a photo belongs to the neighbour", () => {
    const fps = [redTee(), redTee("back"), tag(), jeans(), jeans(), jeans("back"), tag()];
    const r = settleGroups({ groups: [[0, 1, 2, 3], [4, 5, 6]], codes: ["100", "101"], fps, position: "last" });
    expect(r.groups).toEqual([[0, 1, 2, 3], [4, 5, 6]]);
    expect(r.corrections).toEqual([]);
    expect(r.suspects).toHaveLength(1);
    expect(r.suspects[0]).toMatchObject({ kind: "odd_photo", group: 0, photos: [3], fix: { move: { photos: [3], to: "next" } } });
  });

  it("splits two items only with a second clue (skipped SKU number), and numbers both", () => {
    const fps = [blackHoodie(), blackHoodie("back"), tag(), redTee(), redTee("back"), tag(), jeans(), jeans("back"), tag()];
    // Card 101 was missed: the red tee joined the jeans' item (cards close items).
    // Tag (5) shot right after the tee; a 20 s gap before the jeans (under the long-pause bar).
    const times = [0, 3_000, 6_000, 40_000, 43_000, 46_000, 66_000, 69_000, 72_000];
    const r = settleGroups({ groups: [[0, 1, 2], [3, 4, 5, 6, 7, 8]], codes: ["100", "102"], fps, times, position: "last" });
    expect(r.groups).toEqual([[0, 1, 2], [3, 4, 5], [6, 7, 8]]);
    expect(r.codes).toEqual(["100", "101", "102"]);
    expect(r.corrections[0].text).toMatch(/Split into Items 2 and 3/);
    expect(r.suspects).toEqual([]);
  });

  it("cards that open items: the new item gets the next number", () => {
    const fps = [redTee(), redTee("back"), tag(), jeans(), jeans("back"), blackHoodie(), blackHoodie("back")];
    const r = settleGroups({ groups: [[0, 1, 2, 3, 4], [5, 6]], codes: ["0041", "0043"], fps, times: [0, 3_000, 6_000, 26_000, 29_000, 60_000, 63_000], position: "first" });
    expect(r.groups).toEqual([[0, 1, 2], [3, 4], [5, 6]]);
    expect(r.codes).toEqual(["0041", "0042", "0043"]);
  });

  it("asks before splitting when there's no second clue", () => {
    const fps = [redTee(), redTee("back"), tag(), jeans(), jeans("back"), tag()];
    const r = settleGroups({ groups: [[0, 1, 2, 3, 4, 5]], codes: ["100"], fps, position: "last" });
    expect(r.groups).toEqual([[0, 1, 2, 3, 4, 5]]);
    expect(r.suspects[0]).toMatchObject({ kind: "two_items", fix: { splitAt: 3 } });
    expect(findTwoItems([0, 1, 2, 3, 4, 5], fps)).toEqual({ firstB: 3, lastA: 1 });
  });

  it("keeps a skipped-number flag even when the photos look like one item", () => {
    const fps = [redTee(), redTee("back"), tag(), redTee(), redTee("back"), redTee("back"), tag()];
    const r = settleGroups({ groups: [[0, 1, 2], [3, 4, 5, 6]], codes: ["100", "102"], fps, position: "last" });
    expect(r.suspects.map((s) => s.kind)).toEqual(["skipped_number"]);
  });

  it("flags items whose photos weren't checked for cards", () => {
    const fps = [redTee(), redTee("back"), jeans(), jeans("back")];
    const r = settleGroups({ groups: [[0, 1], [2, 3]], codes: ["1", "2"], fps, unread: [3] });
    expect(r.suspects).toEqual([{ kind: "unread", group: 1, photos: [] }]);
  });

  it("never loses or duplicates a photo", () => {
    const fps = [blackHoodie(), blackHoodie("back"), tag(), redTee(), redTee("back"), tag(), jeans(), jeans("back"), tag(), jeans()];
    const groups = [[0, 1, 2], [3, 4, 5, 6, 7, 8, 9]];
    const r = settleGroups({ groups, codes: ["100", "102"], fps, position: "last", times: fps.map((_, i) => i * 5_000) });
    expect(all(r.groups)).toEqual(all(groups));
  });
});

describe("settleGroups: never makes it worse (advisor review, Dec 12)", () => {
  const blackTee = (shot: Fingerprint["shot"] = "front") => fp(shot, "tee", ["black"], "knit");
  it("a close-up never moves by itself (red graphic close-up on a black tee)", () => {
    const fps = [blackTee(), blackTee("back"), fp("detail", "tee", ["red"], "knit", false), redTee(), redTee("back"), tag()];
    const r = settleGroups({ groups: [[0, 1, 2], [3, 4, 5]], codes: ["1", "2"], fps, times: [0, 3_000, 70_000, 72_000, 75_000, 78_000], position: "last" });
    expect(r.groups).toEqual([[0, 1, 2], [3, 4, 5]]);
    expect(r.corrections).toEqual([]);
  });
  it("colour alone never moves or splits by itself", () => {
    const tealA = (shot: Fingerprint["shot"]) => fp(shot, "tee", ["blue"], "knit");
    const tealB = (shot: Fingerprint["shot"]) => fp(shot, "tee", ["green"], "knit");
    const fps = [tealA("front"), tealA("back"), tealB("front"), tealB("back"), redTee(), redTee("back")];
    const r = settleGroups({ groups: [[0, 1, 2, 3], [4, 5]], codes: ["1", "3"], fps, position: "last" });
    expect(r.corrections).toEqual([]);
    expect(r.groups).toEqual([[0, 1, 2, 3], [4, 5]]);
  });
  it("graphic close-ups aren't colour-checked", () => {
    const fps = [blackTee(), blackTee("back"), fp("detail", "tee", ["red"], "knit", true), tag()];
    expect(settleGroups({ groups: [[0, 1, 2, 3]], codes: ["1"], fps }).suspects).toEqual([]);
  });
  it("two moves can't empty an item", () => {
    const fps = [redTee(), redTee("back"), tag(), jeans(), jeans("back"), blackHoodie(), blackHoodie("back"), blackHoodie(), blackHoodie("back"), tag()];
    const times = [0, 3_000, 6_000, 9_000, 12_000, 80_000, 83_000, 86_000, 89_000, 92_000];
    const r = settleGroups({ groups: [[0, 1, 2], [3, 4, 5, 6], [7, 8, 9]], codes: ["1", "2", "3"], fps, times, position: "last" });
    expect(r.groups.every((g) => g.length >= 2)).toBe(true);
    expect(all(r.groups)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
  it("skipped number with close-ups between and no times: asks, doesn't split", () => {
    const fps = [redTee(), redTee("back"), tag(), jeans(), jeans("back")];
    const r = settleGroups({ groups: [[0, 1, 2, 3, 4]], codes: ["2"], fps, position: "last" });
    expect(r.corrections).toEqual([]);
    expect(r.suspects.map((s) => s.kind)).toContain("two_items");
  });
});

describe("hugeLimit", () => {
  it("is relative to the batch, between 12 and 30", () => {
    expect(hugeLimit([6, 6, 5, 6, 6])).toBe(15);
    expect(hugeLimit([2, 2, 3, 2])).toBe(12);
    expect(hugeLimit([16, 16, 18, 15])).toBe(30);
    expect(hugeLimit([5, 19])).toBe(30);
  });
});

describe("settleGroups: tie on where the second item starts", () => {
  it("asks instead of guessing when two gaps are about equal", () => {
    const fps = [blackHoodie(), blackHoodie("back"), tag(), redTee(), redTee("back"), tag(), jeans(), jeans("back"), tag()];
    const times = [0, 3_000, 6_000, 40_000, 43_000, 46_000, 49_000, 52_000, 55_000];
    const r = settleGroups({ groups: [[0, 1, 2], [3, 4, 5, 6, 7, 8]], codes: ["1", "3"], fps, times, position: "last" });
    expect(r.corrections).toEqual([]);
    expect(r.suspects.some((s) => s.kind === "two_items" || s.kind === "skipped_number")).toBe(true);
  });
});
