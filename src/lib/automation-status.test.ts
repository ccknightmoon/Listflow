import { describe, expect, it } from "vitest";
import { automationSwitches } from "./automation-status";
import { autoOffersLive } from "./auto-offers";
import { envOn } from "./aging-server";
import { escalationModel } from "./ai-models";
import { legacyOwner } from "./photo-cleanup";
import { pushConfigured } from "./push";

// The "never act on eBay without Sel turning it on" rule, as a test: with
// an empty environment every switch is off, and "true"/"yes" don't count.
describe("every new automation is OFF by default", () => {
  it("empty env -> all off", () => {
    expect(automationSwitches({}).filter((s) => s.on)).toEqual([]);
    expect(autoOffersLive({})).toBe(false);
    expect(envOn("PRICE_DROPS_ENABLED", {})).toBe(false);
    expect(envOn("MARKDOWN_SALES_ENABLED", {})).toBe(false);
    expect(envOn("PROMOTED_LISTINGS_ENABLED", {})).toBe(false);
    expect(escalationModel({})).toBeNull();
    expect(legacyOwner({})).toBeNull();
    expect(pushConfigured({})).toBe(false);
  });
  it("only an exact 1 turns an eBay-writing switch on", () => {
    for (const v of ["true", "yes", "on", "0", " 1"]) {
      expect(autoOffersLive({ AUTO_OFFERS_ENABLED: v })).toBe(false);
      expect(envOn("PRICE_DROPS_ENABLED", { PRICE_DROPS_ENABLED: v })).toBe(false);
    }
    expect(automationSwitches({ AUTO_OFFERS_ENABLED: "1" }).find((s) => s.env === "AUTO_OFFERS_ENABLED")?.on).toBe(true);
  });
});
