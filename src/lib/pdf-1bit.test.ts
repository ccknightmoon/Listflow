import { describe, expect, it } from "vitest";
import { buildBitPdf, layoutSheets, packRows } from "./pdf-1bit";

const page = (w: number, h: number, blackAt: number[] = []) => {
  const black = new Uint8Array(w * h);
  for (const i of blackAt) black[i] = 1;
  return { black, width: w, height: h };
};

describe("packRows", () => {
  it("bit 0 = black, rows padded to a byte", () => {
    const out = packRows(page(10, 2, [0, 9, 10]));
    expect(out.length).toBe(4);
    expect(out[0]).toBe(0x7f);
    expect(out[1]).toBe(0xbf);
    expect(out[2]).toBe(0x7f);
    expect(out[3]).toBe(0xff);
  });
});

describe("layoutSheets", () => {
  it("4x6: one per page", () => {
    expect(layoutSheets([page(1, 1), page(1, 1), page(1, 1)], "4x6").map((s) => s.items.length)).toEqual([1, 1, 1]);
  });
  it("letter: two real-size cards a sheet, inside the page", () => {
    const sh = layoutSheets([page(1, 1), page(1, 1), page(1, 1)], "letter");
    expect(sh.map((s) => s.items.length)).toEqual([2, 1]);
    for (const it of sh[0].items) {
      expect([it.w, it.h]).toEqual([288, 432]);
      expect(it.x + it.w).toBeLessThanOrEqual(612);
      expect(it.y + it.h).toBeLessThanOrEqual(792);
    }
  });
});

describe("buildBitPdf", () => {
  const text = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
  it("writes a valid-looking PDF with a correct xref", () => {
    const pdf = buildBitPdf([page(16, 8, [0]), page(16, 8)], "4x6");
    const s = text(pdf);
    expect(s.startsWith("%PDF-1.4")).toBe(true);
    expect(s).toContain("/Count 2");
    expect(s).toContain("/MediaBox [0 0 288 432]");
    expect(s.trimEnd().endsWith("%%EOF")).toBe(true);
    // Every xref offset points at "n 0 obj".
    const start = Number(s.match(/startxref\n(\d+)/)![1]);
    expect(s.slice(start, start + 4)).toBe("xref");
    const offs = [...s.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offs.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });
  it("letter sheets have cut lines", () => {
    const s = text(buildBitPdf([page(8, 8), page(8, 8)], "letter"));
    expect(s).toContain("/MediaBox [0 0 612 792]");
    expect(s).toContain("re S");
  });
});
