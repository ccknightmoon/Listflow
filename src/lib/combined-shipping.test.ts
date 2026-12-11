import { describe, expect, it } from "vitest";
import { checkCombinedShipping } from "./combined-shipping";

describe("checkCombinedShipping", () => {
  it("good with combined weights + payments", () => {
    const r = checkCombinedShipping({ combinedDuration: "DAYS_7", calculatedShippingRule: { combinedShippingRuleType: "COMBINED_ITEM_WEIGHT", combinedShippingRules: [] } });
    expect(r.status).toBe("good");
    expect(r.steps).toEqual([]);
    expect(r.message).toContain("7 days");
  });
  it("off when payments can't be combined", () => {
    expect(checkCombinedShipping({ combinedDuration: "INELIGIBLE" }).status).toBe("off");
    expect(checkCombinedShipping({}).status).toBe("off");
  });
  it("off for individual weights or no rule, partial for weight off", () => {
    expect(checkCombinedShipping({ combinedDuration: "DAYS_3", calculatedShippingRule: { combinedShippingRuleType: "INDIVIDUAL_ITEM_WEIGHT" } }).status).toBe("off");
    expect(checkCombinedShipping({ combinedDuration: "DAYS_3" }).status).toBe("off");
    expect(checkCombinedShipping({ combinedDuration: "DAYS_3", calculatedShippingRule: { combinedShippingRuleType: "WEIGHT_OFF" } }).status).toBe("partial");
  });
  it("unknown when eBay didn't answer", () => {
    expect(checkCombinedShipping(null).status).toBe("unknown");
  });
});
