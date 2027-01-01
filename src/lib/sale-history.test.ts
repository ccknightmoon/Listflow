import { beforeEach, describe, expect, it, vi } from "vitest";
import { historyRow, parseHistoryState, sizeFromTitle, soldLinesFromOrder, type HistoryRow } from "./sale-history";
import { saveSaleHistory, soldLinesFromFeed } from "./sale-history-server";
import { EBAY_EXTENDED_SCOPES, EBAY_SCOPES } from "./ebay-oauth";

const NOW = Date.parse("2027-01-01T05:30:00Z");
const money = (v: number) => ({ value: v.toFixed(2), currency: "USD" });
const line = (id: string, cost: number, x: Record<string, unknown> = {}) => ({ legacyItemId: id, title: `Item ${id}`, quantity: 1, lineItemCost: money(cost), soldFormat: "FIXED_PRICE", ...x });
const order = (id: string, lines: unknown[], x: Record<string, unknown> = {}) => ({ orderId: id, creationDate: "2026-12-30T10:00:00.000Z", orderPaymentStatus: "PAID", cancelStatus: { cancelState: "NONE_REQUESTED" }, buyer: { username: "secret_buyer" }, lineItems: lines, ...x });

describe("soldLinesFromOrder", () => {
  it("keeps what the buyer paid after discounts, per item, and nothing about the buyer", () => {
    const [s] = soldLinesFromOrder(order("01-1-1", [line("111111111", 40, { quantity: 2, discountedLineItemCost: money(36) })]));
    expect(s).toMatchObject({ key: "01-1-1|111111111", price: 18, qty: 2, refunded: false });
    expect(JSON.stringify(s)).not.toContain("secret_buyer");
  });
  it("skips unpaid orders", () => {
    expect(soldLinesFromOrder(order("1", [line("111111111", 20)], { orderPaymentStatus: "PENDING" }))).toEqual([]);
  });
  it("marks cancelled and returned sales, but not a small refund", () => {
    const one = (x: Record<string, unknown>, l = {}) => soldLinesFromOrder(order("1", [line("111111111", 20, l)], x))[0].refunded;
    expect(one({ cancelStatus: { cancelState: "CANCELED" } })).toBe(true);
    expect(one({ orderPaymentStatus: "FULLY_REFUNDED" })).toBe(true);
    expect(one({ paymentSummary: { refunds: [{ amount: money(20) }] } })).toBe(true);
    expect(one({ paymentSummary: { refunds: [{ amount: money(3) }] } })).toBe(false);
    expect(one({}, { refunds: [{ amount: money(20) }] })).toBe(true);
  });
  it("one returned item doesn't take the rest of the order with it", () => {
    const r = soldLinesFromOrder(order("1", [line("111111111", 50, { refunds: [{ amount: money(50) }] }), line("222222222", 20)], { orderPaymentStatus: "PARTIALLY_REFUNDED", paymentSummary: { refunds: [{ amount: money(50) }] } }));
    expect(r.map((x) => x.refunded)).toEqual([true, false]);
  });
  it("joins the same listing bought twice in one order", () => {
    expect(soldLinesFromOrder(order("1", [line("111111111", 10), line("111111111", 20)]))).toMatchObject([{ qty: 2, price: 15 }]);
  });
});

describe("sizeFromTitle", () => {
  it.each([
    ["Harley Davidson T Shirt Mens Large Black Waterford Ireland", "L"],
    ["Carhartt Relaxed Fit Canvas Carpenter Pants Mens 33x32 Tan", "33x32"],
    ["Vintage Slayer Thrash Metal Band Tee Sz 2XL Faded", "2XL"],
    ["Abercrombie & Fitch Men's Blue Hooded Puffer Vest Size S", "S"],
    ["Carhartt Rain Defender Hoodie XL Black Full Zip", "XL"],
    ["Columbia Bearmouth Springs Men L Flannel", "L"],
    ["Vintage 1994 Mardi Gras Krewe Shirt", null],
    ["Levi's 501 Jeans Men's Blue", null],
  ])("%s", (t, want) => expect(sizeFromTitle(t)).toBe(want));
});

describe("historyRow", () => {
  const s = soldLinesFromOrder(order("1", [line("111111111", 20)]))[0];
  const draft = { brand: "Nike", item_type: "T-Shirt", size: "L", condition: "Good", lot_items: null, thumbnail_url: null, ebay_listed_at: "2026-12-01T00:00:00Z", suggested_price: "25.00", sold_at: null };
  it("saves the item's facts and the price asked when it sold", () => {
    expect(historyRow("u", s, draft, undefined, NOW)).toMatchObject({ brand: "Nike", size: "L", asking_price: 25, listed_at: "2026-12-01T00:00:00Z", price: 20 });
  });
  it("keeps what was known once the draft is gone, but follows a later refund", () => {
    const before = historyRow("u", s, draft, undefined, NOW);
    expect(historyRow("u", { ...s, refunded: true }, undefined, before, NOW + 9e9)).toMatchObject({ brand: "Nike", asking_price: 25, refunded: true });
  });
  it("never takes an old sale's asking price from an item still for sale", () => {
    expect(historyRow("u", s, draft, undefined, NOW + 30 * 86_400_000).asking_price).toBeNull();
  });
});

/** Just enough of Supabase for the saver. */
function fakeDb(failWrites = { on: false }) {
  const history = new Map<string, HistoryRow>();
  const settings: { sale_history_state: unknown } = { sale_history_state: null };
  const events: Array<{ code: string }> = [];
  const from = (table: string) => {
    let op = "read", payload: unknown, opts: { head?: boolean } | undefined;
    const q: Record<string, unknown> = {};
    for (const m of ["eq", "in", "order", "limit"]) q[m] = () => q;
    q.select = (_: string, o?: { head?: boolean }) => { opts = o; return q; };
    q.update = (v: unknown) => { op = "update"; payload = v; return q; };
    q.upsert = (v: unknown) => { op = "upsert"; payload = v; return q; };
    q.insert = (v: unknown) => { op = "insert"; payload = v; return q; };
    const run = () => {
      if (table === "app_settings") {
        if (op === "update") { Object.assign(settings, JSON.parse(JSON.stringify(payload))); return { error: null }; }
        return { data: settings, error: null };
      }
      if (table === "app_events") { events.push(...(payload as Array<{ code: string }>)); return { error: null }; }
      if (table === "own_sale_history") {
        if (op === "upsert") {
          if (failWrites.on) return { error: { message: "write refused" } };
          for (const r of payload as HistoryRow[]) history.set(r.sale_key, r);
          return { error: null };
        }
        return { data: opts?.head ? null : [...history.values()], count: history.size, error: null };
      }
      return { data: [], error: null };
    };
    q.maybeSingle = async () => run();
    q.then = (ok: (v: unknown) => unknown) => Promise.resolve(run()).then(ok);
    return q;
  };
  return { db: { from } as never, history, settings, events, state: () => parseHistoryState(settings.sale_history_state) };
}

/** eBay with `n` old orders; `changed` = what lastmodifieddate returns. */
function fakeEbay(n: number, changed: unknown[] = []) {
  const old = Array.from({ length: n }, (_, i) => order(`O-${i}`, [line(String(100000000 + i), 20)]));
  return vi.fn(async (_m: string, path: string) => {
    const u = new URL(path, "https://x");
    const list = u.searchParams.get("filter")!.startsWith("lastmodified") ? changed : old;
    const at = Number(u.searchParams.get("offset"));
    return { status: 200, data: { total: list.length, orders: list.slice(at, at + 200) } };
  });
}

describe("saveSaleHistory", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

  it("reads two years once, then only what changed", async () => {
    const f = fakeDb();
    expect(await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW, request: fakeEbay(450) })).toEqual({ saved: 450, backfilled: true });
    expect(f.history.size).toBe(450);
    expect(f.events.map((e) => e.code)).toEqual(["sales.history_ready"]);
    const next = fakeEbay(450, [order("O-3", [line("100000003", 20)], { orderPaymentStatus: "FULLY_REFUNDED" }), order("N-1", [line("999999999", 35)])]);
    await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW + 3_600_000, request: next });
    expect(next).toHaveBeenCalledTimes(1);
    expect(f.history.size).toBe(451);
    expect(f.history.get("O-3|100000003")!.refunded).toBe(true);
  });

  it("carries on where a short run stopped", async () => {
    const f = fakeDb();
    let t = 0;
    const clock = () => (t += 1000);
    for (let i = 0; i < 10 && !f.state().backfill?.done; i++) await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW + i * 3_600_000, request: fakeEbay(1000), budgetMs: 2_500, clock });
    expect(f.history.size).toBe(1000);
    expect(f.state().backfill?.done).toBe(true);
  });

  it("a failed save is said once a day and read again, never skipped", async () => {
    const fail = { on: false }, f = fakeDb(fail);
    await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW, request: fakeEbay(0) });
    const savedTo = f.state().savedTo;
    fail.on = true;
    const sale = fakeEbay(0, [order("N-1", [line("999999999", 35)])]);
    for (const h of [1, 2]) expect((await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW + h * 3_600_000, request: sale })).error).toBe("write refused");
    expect(f.state().savedTo).toBe(savedTo);
    expect(f.events.filter((e) => e.code === "sales.history_failed")).toHaveLength(1);
    fail.on = false;
    await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW + 3 * 3_600_000, request: sale });
    expect(f.history.has("N-1|999999999")).toBe(true);
  });

  it("eBay refusing leaves everything as it was", async () => {
    const f = fakeDb();
    const r = await saveSaleHistory(f.db, "u", EBAY_EXTENDED_SCOPES, { now: NOW, request: async () => ({ status: 500, data: {} }) });
    expect(r).toMatchObject({ saved: 0, error: "eBay orders answered 500" });
    expect(f.state().backfill?.done).toBeUndefined();
  });

  it("without the orders permission: the Sales page's 90 days, once a day, same keys", async () => {
    const f = fakeDb();
    const sale = { key: "1-2", listingId: "111111111", orderId: "o-1", title: "Nike Tee Size L", qty: 1, itemTotal: 20, soldAt: "2026-12-30T10:00:00Z" };
    const feed = vi.fn(async () => ({ sales: [sale], ledger: [{ type: "REFUND", orderId: "O-1", amountCents: -2000 }] }) as never);
    await saveSaleHistory(f.db, "u", EBAY_SCOPES, { now: NOW, feed });
    await saveSaleHistory(f.db, "u", EBAY_SCOPES, { now: NOW + 3_600_000, feed });
    expect(feed).toHaveBeenCalledTimes(1);
    expect(f.history.get("O-1|111111111")).toMatchObject({ price: 20, refunded: true, size: "L" });
    expect(soldLinesFromFeed({ sales: [], ledger: [] })).toEqual([]);
  });
});
