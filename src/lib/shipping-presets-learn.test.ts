import { describe, it, expect } from "vitest";
import { learnPresetWeights, PRESETS_DEFAULT, presetFor } from "@/lib/shipping-presets";

const tee = (w: number) => ({ itemType: "T-Shirt", title: "Graphic T-Shirt", weightOz: w });
const jacket = (w: number) => ({ itemType: "Jacket", title: "Carhartt Jacket", weightOz: w });

describe("learnPresetWeights", () => {
  it("moves a preset to what the seller keeps typing", () => {
    const { settings, learned } = learnPresetWeights(PRESETS_DEFAULT, [tee(10), tee(12), tee(10), tee(8)]);
    expect(presetFor("T-Shirt", null, settings)?.weightOz).toBe(10);
    expect(learned.tee).toEqual({ weightOz: 10, fromOz: 8, n: 4 });
  });
  it("needs 3 items and 60% of them on the same side", () => {
    expect(learnPresetWeights(PRESETS_DEFAULT, [tee(10), tee(12)]).learned.tee).toBeUndefined();
    // Sel's jackets (Dec 12): 48, 40, 40 -> only one differs, preset stays 40.
    const r = learnPresetWeights(PRESETS_DEFAULT, [jacket(48), jacket(40), jacket(40)]);
    expect(r.learned.jacket).toBeUndefined();
    expect(presetFor("Jacket", null, r.settings)?.weightOz).toBe(40);
  });
  it("looks at the newest 5 only", () => {
    const old = Array.from({ length: 10 }, () => tee(8));
    expect(learnPresetWeights(PRESETS_DEFAULT, [...old, tee(14), tee(14), tee(14)]).learned.tee).toBeUndefined();
    expect(learnPresetWeights(PRESETS_DEFAULT, [tee(14), tee(14), tee(14), ...old]).learned.tee?.weightOz).toBe(14);
  });
  it("learns lighter too, and does nothing when presets are off", () => {
    expect(learnPresetWeights(PRESETS_DEFAULT, [jacket(32), jacket(30), jacket(32)]).learned.jacket?.weightOz).toBe(32);
    expect(learnPresetWeights({ ...PRESETS_DEFAULT, enabled: false }, [tee(14), tee(14), tee(14)]).learned).toEqual({});
  });
});
