import { describe, it, expect } from "vitest";
import { ozFromBoxes, splitOz, weightLooksOff, presetFor, PRESETS_DEFAULT } from "./shipping-presets";

describe("weight boxes (Dec 12: tee showed 5 lb 12 oz)", () => {
  it("splits and joins without carrying ounces into pounds", () => {
    expect(splitOz(8)).toEqual({ lb: "", oz: "8" });
    expect(splitOz(24)).toEqual({ lb: "1", oz: "8" });
    expect(ozFromBoxes("", "12")).toBe(12);
    expect(ozFromBoxes("1", "8")).toBe(24);
    // the old bug: "8" then typing 1, 2 became 81 then 92 oz; now ounces stop at 15
    expect(ozFromBoxes("", "81")).toBe(15);
    expect(ozFromBoxes("", "")).toBeNull();
  });
  it("flags a weight far above the type's preset", () => {
    const tee = presetFor("Long Sleeve T-Shirt", null, PRESETS_DEFAULT);
    expect(weightLooksOff(92, tee)).toMatch(/heavy/);
    expect(weightLooksOff(15, tee)).toBeNull();
    expect(weightLooksOff(12, tee)).toBeNull();
    const coat = presetFor("Coat", null, PRESETS_DEFAULT);
    expect(weightLooksOff(92, coat)).toBeNull();
    expect(weightLooksOff(92, null)).toBeNull();
  });
});
