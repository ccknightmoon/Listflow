import { describe, expect, it } from "vitest";
import { weightReport } from "./shipping-weights";
import { PRESETS_DEFAULT } from "./shipping-presets";

const tee = (orderId: string, paid: number) => ({ orderId, title: "Vintage Tee Size L", itemType: "T-Shirts", shippingPaid: paid });
const label = (orderId: string, dollars: number) => ({ type: "SHIPPING_LABEL", orderId, amountCents: -Math.round(dollars * 100) });

describe("weightReport", () => {
  it("flags a too-low weight and suggests more", () => {
    const sales = [tee("a", 5), tee("b", 5), tee("c", 5)];
    const ledger = [label("A", 7), label("b", 7), label("c", 7)];
    const r = weightReport(sales, ledger, PRESETS_DEFAULT);
    expect(r.matched).toBe(3);
    const row = r.rows[0];
    expect(row.key).toBe("tee");
    expect(row.verdict).toBe("low");
    expect(row.gapEach).toBe(2);
    expect(row.suggestedOz).toBe(Math.ceil(8 * 1.4));
  });
  it("flags too-high and caps the change", () => {
    const sales = [tee("a", 12), tee("b", 12), tee("c", 12)];
    const ledger = [label("a", 5), label("b", 5), label("c", 5)];
    const row = weightReport(sales, ledger, PRESETS_DEFAULT).rows[0];
    expect(row.verdict).toBe("high");
    expect(row.suggestedOz).toBe(Math.ceil(8 * 0.67));
  });
  it("ok when close, few under 3 sales", () => {
    expect(weightReport([tee("a", 5), tee("b", 5), tee("c", 5)], [label("a", 5.3), label("b", 5.3), label("c", 5.3)], PRESETS_DEFAULT).rows[0].verdict).toBe("ok");
    expect(weightReport([tee("a", 5)], [label("a", 9)], PRESETS_DEFAULT).rows[0].verdict).toBe("few");
  });
  it("skips multi-item orders, orders without a label, and nets voided labels", () => {
    const sales = [tee("a", 5), tee("a", 5), tee("b", 5), tee("c", 5)];
    const ledger = [label("a", 7), label("c", 7), { type: "SHIPPING_LABEL", orderId: "c", amountCents: 700 }, { type: "SHIPPING_LABEL", orderId: null, refOrderId: "x", amountCents: -500 }];
    const r = weightReport(sales, ledger, PRESETS_DEFAULT);
    expect(r.multiItem).toBe(1);
    expect(r.noLabel).toBe(2);
    expect(r.rows).toHaveLength(0);
  });
});
