import { describe, expect, it } from "vitest";
import { applyBackground, backgroundPool, BG_CATEGORIES, BG_PATTERNS, contentPad, EDGE, inHolidaySeason, inkCoverage, isBackgroundOn, MAX_PICKS, NO_BACKGROUND, parseBackground, patternLayer, planBackgrounds, POPULAR, resolveBackground, type CardBackground } from "@/lib/card-patterns";
import { cardFromRow, DEFAULT_CARD } from "@/lib/thank-you-card";

const W = 812, H = 1218;

describe("card background patterns", () => {
  it("every category has patterns and ids are unique", () => {
    for (const c of BG_CATEGORIES) expect(BG_PATTERNS.filter((p) => p.category === c.id).length).toBeGreaterThanOrEqual(3);
    expect(new Set(BG_PATTERNS.map((p) => p.id)).size).toBe(BG_PATTERNS.length);
  });

  it("stays light enough for a thermal printer (Light ≤ 10%, any 100x100 spot ≤ 18%)", () => {
    for (const p of BG_PATTERNS) {
      const light = inkCoverage(patternLayer(p.id, "light", W, H), W, H);
      const medium = inkCoverage(patternLayer(p.id, "medium", W, H), W, H);
      expect(light.overall, p.id).toBeLessThanOrEqual(0.1);
      expect(light.worst, p.id).toBeLessThanOrEqual(0.14);
      expect(medium.worst, p.id).toBeLessThanOrEqual(0.18);
      expect(light.overall, p.id).toBeGreaterThan(0.01);
    }
  });

  it("reads old saves and bad values as off", () => {
    expect(parseBackground(undefined)).toEqual(NO_BACKGROUND);
    expect(parseBackground({ pattern: "nope", placement: "x", strength: "dark" })).toEqual(NO_BACKGROUND);
    expect(parseBackground({ pattern: "stars", placement: "full", strength: "medium" })).toEqual({ pattern: "stars", placement: "full", strength: "medium", frame: "line", mode: "one", picks: [], kinds: [] });
    // A dropped pattern keeps printing as its replacement.
    expect(parseBackground({ pattern: "twill", placement: "border", strength: "light" }).pattern).toBe("diagonal");
    expect(cardFromRow({}).background).toEqual(NO_BACKGROUND);
    expect(DEFAULT_CARD.background.pattern).toBe("none");
  });

  it("only the border takes room from the words", () => {
    expect(contentPad(NO_BACKGROUND, 40)).toBe(40);
    expect(contentPad({ pattern: "dots", placement: "full", strength: "light" }, 40)).toBe(40);
    expect(contentPad({ pattern: "dots", placement: "border", strength: "light" }, 40)).toBeGreaterThan(EDGE + 56);
  });

  it("keeps the label edge and the words' clear spaces white", () => {
    const black = new Uint8Array(W * H);
    const box = { x: 200, y: 400, w: 400, h: 200 };
    applyBackground(black, W, H, { pattern: "grid", placement: "full", strength: "medium" }, [box]);
    let inBox = 0, edge = 0, rest = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = black[y * W + x];
      if (x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h) inBox += v;
      else if (x < EDGE || y < EDGE || x >= W - EDGE || y >= H - EDGE) edge += v;
      else rest += v;
    }
    expect(inBox).toBe(0);
    expect(edge).toBe(0);
    expect(rest).toBeGreaterThan(1000);
  });

  it("border and corners leave the middle plain; none draws nothing", () => {
    for (const placement of ["border", "corners"] as const) {
      const black = new Uint8Array(W * H);
      applyBackground(black, W, H, { pattern: "grid", placement, strength: "light" }, []);
      expect(black[(H / 2) * W + W / 2]).toBe(0);
      expect(black.reduce((a, b) => a + b, 0)).toBeGreaterThan(500);
    }
    const none = new Uint8Array(W * H);
    applyBackground(none, W, H, NO_BACKGROUND, []);
    expect(none.reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("draws every pattern in every placement and edge line without touching the label edge", () => {
    for (const p of BG_PATTERNS)
      for (const placement of ["border", "corners", "full"] as const) {
        const black = new Uint8Array(W * H);
        applyBackground(black, W, H, { pattern: p.id, placement, strength: "medium", frame: "dashed" }, [{ x: 150, y: 300, w: 500, h: 500 }]);
        let edge = 0, ink = 0;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const v = black[y * W + x];
          ink += v;
          if (x < EDGE || y < EDGE || x >= W - EDGE || y >= H - EDGE) edge += v;
        }
        expect(edge, `${p.id} ${placement}`).toBe(0);
        expect(ink, `${p.id} ${placement}`).toBeGreaterThan(300);
      }
  });

  it("edge line styles: none draws no line, others close the band", () => {
    const at = (frame: CardBackground["frame"]) => {
      const black = new Uint8Array(W * H);
      applyBackground(black, W, H, { pattern: "stars", placement: "border", strength: "light", frame }, []);
      let n = 0;
      // A short run along the middle of the left side, just inside the band.
      for (let y = 500; y < 700; y++) for (let x = EDGE + 56; x < EDGE + 64; x++) n += black[y * W + x];
      return n;
    };
    expect(at("none")).toBe(0);
    expect(at("line")).toBeGreaterThan(500);
    expect(at("double")).toBeGreaterThan(at("dashed"));
  });

  it("reads Mix it up / Take turns safely", () => {
    const r = parseBackground({ mode: "rotate", picks: ["stars", "stars", "nope", 5, "twill", ...BG_PATTERNS.map((p) => p.id)], placement: "border", strength: "light" });
    expect(r.mode).toBe("rotate");
    expect(r.picks!.length).toBe(MAX_PICKS);
    expect(r.picks!.slice(0, 2)).toEqual(["stars", "diagonal"]);
    expect(new Set(r.picks).size).toBe(r.picks!.length);
    // Older screens only know `pattern`: it stays a real one.
    expect(r.pattern).toBe("stars");
    expect(parseBackground({ mode: "weird" }).mode).toBe("one");
    expect(parseBackground({ mode: "random", kinds: ["retro", "retro", "nope"] }).kinds).toEqual(["retro"]);
    const twice = parseBackground(r);
    expect(parseBackground(twice)).toEqual(twice);
  });

  it("Take turns goes on from the last card and never repeats in a row", () => {
    const bg: CardBackground = { ...NO_BACKGROUND, mode: "rotate", picks: ["stars", "waves", "hearts"] };
    expect(planBackgrounds(bg, 5, null).ids).toEqual(["stars", "waves", "hearts", "stars", "waves"]);
    expect(planBackgrounds(bg, 2, "waves")).toEqual({ ids: ["hearts", "stars"], last: "stars" });
    expect(planBackgrounds(bg, 1, "removed-one").ids).toEqual(["stars"]);
    expect(planBackgrounds({ ...bg, picks: [] }, 3, null).ids).toEqual(["none", "none", "none"]);
    expect(planBackgrounds(bg, 0, "waves")).toEqual({ ids: [], last: "waves" });
    expect(planBackgrounds({ ...bg, picks: ["stars"] }, 3, "stars").ids).toEqual(["stars", "stars", "stars"]);
  });

  it("Mix it up uses every pattern once before repeats, never twice in a row", () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const summer = new Date(2026, 6, 4);
    for (const kinds of [[], ["retro"], ["western", "deco"]] as CardBackground["kinds"][]) {
      const bg: CardBackground = { ...NO_BACKGROUND, mode: "random", kinds };
      const pool = backgroundPool(bg, summer);
      for (const n of [1, 2, pool.length, pool.length * 3 + 1]) {
        for (const last of [null, pool[0]]) {
          const { ids, last: end } = planBackgrounds(bg, n, last, rng, summer);
          expect(ids.length).toBe(n);
          expect(end).toBe(ids[n - 1]);
          if (last) expect(ids[0]).not.toBe(last);
          for (let k = 1; k < n; k++) expect(ids[k]).not.toBe(ids[k - 1]);
          for (let b = 0; b + pool.length <= n; b += pool.length) expect(new Set(ids.slice(b, b + pool.length)).size).toBe(pool.length);
          for (const id of ids) expect(pool).toContain(id);
        }
      }
    }
  });

  it("Mix it up leaves out Christmas patterns off-season and weak ones for the placement", () => {
    const bg: CardBackground = { ...NO_BACKGROUND, mode: "random" };
    const july = backgroundPool(bg, new Date(2026, 6, 1)), dec = backgroundPool(bg, new Date(2026, 11, 10));
    expect(july).not.toContain("snowflakes");
    expect(dec).toContain("snowflakes");
    expect(july).not.toContain("dotgrid"); // weak in the border
    expect(backgroundPool({ ...bg, placement: "full" }, new Date(2026, 6, 1))).toContain("dotgrid");
    expect(inHolidaySeason(new Date(2027, 0, 5))).toBe(true);
    expect(inHolidaySeason(new Date(2027, 0, 6))).toBe(false);
    expect(inHolidaySeason(new Date(2026, 10, 14))).toBe(false);
  });

  it("every card in a run has the same room for words (shared placement)", () => {
    const bg: CardBackground = { ...NO_BACKGROUND, mode: "rotate", picks: ["stars", "waves"], pattern: "none" };
    expect(isBackgroundOn(bg)).toBe(true);
    const pad = contentPad(bg, 40);
    for (const id of bg.picks!) expect(contentPad(resolveBackground(bg, id), 40)).toBe(pad);
    expect(contentPad({ ...bg, picks: [] }, 40)).toBe(40);
    expect(contentPad(resolveBackground(bg, "none"), 40)).toBe(40);
  });

  it("starter picks and every kind exist", () => {
    for (const id of POPULAR) expect(BG_PATTERNS.some((p) => p.id === id)).toBe(true);
    expect(BG_PATTERNS.length).toBeGreaterThanOrEqual(55);
  });
});
