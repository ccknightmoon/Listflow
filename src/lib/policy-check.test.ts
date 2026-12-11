import { describe, it, expect } from "vitest";
import { internationalCheck, pickPolicy, topRatedPlusCheck } from "@/lib/policy-check";

const ship = (handling: number, cost = "CALCULATED") => ({ name: "Calc", handlingTime: { value: handling, unit: "DAY" }, shippingOptions: [{ optionType: "DOMESTIC", costType: cost }] });
const ret = (ok: boolean, days: number, payer: string) => ({ name: "Ret", returnsAccepted: ok, returnPeriod: { value: days, unit: "DAY" }, returnShippingCostPayer: payer });

describe("topRatedPlusCheck", () => {
  it("meets every listing rule", () => {
    expect(topRatedPlusCheck(ship(1), ret(true, 30, "SELLER")).meets).toBe(true);
  });
  it("names what's missing", () => {
    const c = topRatedPlusCheck(ship(3), ret(true, 30, "BUYER"), { sales: 20, returns: 1, avgShipping: 6 });
    expect(c.meets).toBe(false);
    expect(c.lines.filter((l) => !l.ok).map((l) => l.text).join(" ")).toMatch(/3 days.*free returns/);
    expect(c.costNote).toContain("$0.30 per sale");
  });
  it("no returns / short window", () => {
    expect(topRatedPlusCheck(ship(1), ret(false, 0, "BUYER")).lines[1].ok).toBe(false);
    expect(topRatedPlusCheck(ship(1), { ...ret(true, 1, "SELLER"), returnPeriod: { value: 1, unit: "MONTH" } }).lines[1].ok).toBe(true);
  });
  it("handles missing policies", () => {
    expect(topRatedPlusCheck(null, null).meets).toBe(false);
  });
});

describe("internationalCheck", () => {
  it("calculated = buyer always pays", () => {
    expect(internationalCheck(ship(1)).buyerPaysShipping).toBe(true);
    expect(internationalCheck(ship(1, "FLAT_RATE")).buyerPaysShipping).toBe(false);
  });
});

describe("pickPolicy", () => {
  const list = [{ id: "a" }, { id: "b", categoryTypes: [{ default: true }] }];
  it("saved, then default, then first", () => {
    expect(pickPolicy(list, (p) => p.id, "a")?.id).toBe("a");
    expect(pickPolicy(list, (p) => p.id, "zzz")?.id).toBe("b");
    expect(pickPolicy([{ id: "x" }] as Array<{ id: string; categoryTypes?: Array<{ default?: boolean }> }>, (p) => p.id)?.id).toBe("x");
    expect(pickPolicy([], (p: { id: string }) => p.id)).toBeNull();
  });
});
