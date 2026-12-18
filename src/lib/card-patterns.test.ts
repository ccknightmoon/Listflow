import { describe, expect, it } from "vitest";
import { applyBackground, BG_CATEGORIES, BG_PATTERNS, contentPad, EDGE, inkCoverage, NO_BACKGROUND, parseBackground, patternLayer } from "@/lib/card-patterns";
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
    expect(parseBackground({ pattern: "stars", placement: "full", strength: "medium" })).toEqual({ pattern: "stars", placement: "full", strength: "medium" });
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
});
