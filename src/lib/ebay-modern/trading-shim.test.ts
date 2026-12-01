/* eslint-disable @typescript-eslint/no-explicit-any -- loose test doubles for GraphQL answers */
import { describe, it, expect } from "vitest";
import { modernTradingCall, compatTransactionsFromOrder, parseSimpleRevise, ordersByModTimePath, shimHandles, type RestDeps } from "./trading-shim";
import { parseTransactions } from "@/lib/sales-parse";
import { parseSellerEvents } from "@/lib/ebay-auto-sync";
import { parseSellerEventIds } from "@/lib/ebay-sync";
import { parseGetUser } from "@/lib/ebay-identity";

const ORDER = {
  orderId: "12-34567-89012",
  legacyOrderId: "168888305919-2938475610",
  creationDate: "2026-11-30T15:00:00.000Z",
  lastModifiedDate: "2026-11-30T18:00:00.000Z",
  orderPaymentStatus: "PAID",
  cancelStatus: { cancelState: "NONE_REQUESTED" },
  paymentSummary: { payments: [{ paymentDate: "2026-11-30T15:01:00.000Z" }] },
  lineItems: [{ lineItemId: "10077", legacyItemId: "168888305919", title: "Vtg Lacoste Polo 4XL", sku: "1747", quantity: 1, lineItemCost: { value: "39.99" }, deliveryCost: { shippingCost: { value: "8.50" } }, ebayCollectAndRemitTaxes: [{ amount: { value: "2.80" } }], lineItemFulfillmentStatus: "NOT_STARTED" }],
};

function deps(over: Partial<RestDeps> = {}): RestDeps & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    rest: async (method, host, path, body) => {
      log.push(`${method} ${host}${path}${body ? ` ${JSON.stringify(body)}` : ""}`);
      if (path.startsWith("/sell/fulfillment")) return { status: 200, data: { total: 1, orders: [ORDER] } };
      if (path.startsWith("/commerce/identity")) return { status: 200, data: { username: "sel_vintage", userId: "abc" } };
      if (path.startsWith("/sell/stores")) return { status: 200, data: { storeCategories: [{ categoryId: "1", categoryName: "Tops", childrenCategories: [{ categoryId: "11", categoryName: "Tees" }] }, { categoryId: "2", categoryName: "Jackets" }] } };
      if (path.startsWith("/commerce/message")) return { status: 204, data: {} };
      return { status: 404, data: {} };
    },
    gql: (async () => ({
      sellerListingSearch: {
        activeListings: [{ listingId: "111111111111", sellerProduct: { title: "New Tee" }, items: [{ itemTerms: { availability: { quantityAvailable: 1, quantitySold: 0 } } }], listingTerms: { lifecycleTerms: { startAt: "2026-11-30T10:00:00Z" } } }],
        endedListings: [
          { listingId: "222222222222", sellerProduct: { title: "Sold Jacket" }, items: [{ itemTerms: { availability: { quantityAvailable: 0, quantitySold: 1 } } }] },
          { listingId: "333333333333", sellerProduct: { title: "Ended Hat" }, items: [{ itemTerms: { availability: { quantityAvailable: 1, quantitySold: 0 } } }] },
        ],
      },
    })) as any,
    ...over,
  };
}

describe("Trading-shaped answers from modern APIs (existing parsers unchanged)", () => {
  it("GetSellerTransactions -> Fulfillment orders read by the Sales parser", async () => {
    const d = deps();
    const r = await modernTradingCall("GetSellerTransactions", "<GetSellerTransactionsRequest><ModTimeFrom>2026-11-01T00:00:00.000Z</ModTimeFrom><ModTimeTo>2026-12-01T00:00:00.000Z</ModTimeTo><Pagination><PageNumber>1</PageNumber></Pagination></GetSellerTransactionsRequest>", d);
    expect(r.body).toContain("<Ack>Success</Ack>");
    expect(d.log[0]).toContain(encodeURIComponent("lastmodifieddate:[2026-11-01T00:00:00.000Z..2026-12-01T00:00:00.000Z]"));
    const blocks = [...r.body.matchAll(/<Transaction>([\s\S]*?)<\/Transaction>/g)].map((m) => m[1]);
    const [sale] = parseTransactions(blocks);
    expect(sale).toMatchObject({ key: "168888305919-2938475610", listingId: "168888305919", orderId: "12-34567-89012", title: "Vtg Lacoste Polo 4XL", sku: "1747", price: 39.99, qty: 1, shippingPaid: 8.5, taxPaid: 2.8, status: "paid", soldAt: "2026-11-30T15:00:00.000Z" });
    // page 2+ is empty (everything comes back on page 1)
    const p2 = await modernTradingCall("GetSellerTransactions", "<x><ModTimeFrom>a</ModTimeFrom><ModTimeTo>b</ModTimeTo><PageNumber>2</PageNumber></x>", d);
    expect(p2.body).not.toContain("<Transaction>");
  });
  it("cancelled and unpaid orders map to the Trading statuses", () => {
    const [c] = parseTransactions(compatTransactionsFromOrder({ ...ORDER, cancelStatus: { cancelState: "CANCELED" } }));
    expect(c.status).toBe("cancelled");
    const [u] = parseTransactions(compatTransactionsFromOrder({ ...ORDER, orderPaymentStatus: "PENDING", paymentSummary: {} }));
    expect(u.status).toBe("awaiting_payment");
  });
  it("GetSellerEvents -> listing search by modified time, read by both sync parsers", async () => {
    const r = await modernTradingCall("GetSellerEvents", "<x><ModTimeFrom>2026-11-30T00:00:00Z</ModTimeFrom><ModTimeTo>2026-12-01T00:00:00Z</ModTimeTo></x>", deps());
    const ev = parseSellerEvents(r.body)!;
    expect(ev.map((e) => [e.itemId, e.status, e.quantitySold])).toEqual([["111111111111", "active", 0], ["222222222222", "completed", 1], ["333333333333", "ended", 0]]);
    expect(parseSellerEventIds(r.body)).toEqual(["111111111111", "222222222222", "333333333333"]);
  });
  it("GetUser -> Identity (username only, no EIAS token)", async () => {
    const r = await modernTradingCall("GetUser", "<x/>", deps());
    expect(parseGetUser(r.body)).toEqual({ username: "sel_vintage", eiasToken: null });
  });
  it("GetStore -> Stores categories as nested CustomCategory blocks", async () => {
    const r = await modernTradingCall("GetStore", "<x/>", deps());
    expect(r.body).toContain("<CustomCategory><CategoryID>1</CategoryID><Name>Tops</Name><CustomCategory><CategoryID>11</CategoryID><Name>Tees</Name></CustomCategory></CustomCategory>");
  });
  it("reads throw on an eBay error (so tradingRequest falls back to Trading)", async () => {
    const d = deps({ rest: async () => ({ status: 403, data: {} }) });
    await expect(modernTradingCall("GetUser", "<x/>", d)).rejects.toMatchObject({ kind: "scope" });
  });
});

describe("writes through the shim", () => {
  it("price / store-shelf revises only; anything else is refused, never half-sent", () => {
    expect(parseSimpleRevise("<R><Item><ItemID>168888305919</ItemID><StartPrice>19.50</StartPrice></Item></R>")).toEqual({ itemId: "168888305919", price: 19.5 });
    expect(parseSimpleRevise("<R><Item><ItemID>168888305919</ItemID><Storefront><StoreCategoryID>99</StoreCategoryID></Storefront></Item></R>")).toEqual({ itemId: "168888305919", storeCategoryId: "99" });
    expect(() => parseSimpleRevise("<R><Item><ItemID>168888305919</ItemID><Title>x</Title></Item></R>")).toThrow(/can't send/);
    expect(() => parseSimpleRevise("<R><Item><ItemID>abc</ItemID></Item></R>")).toThrow();
  });
  it("EndItem / Relist / reply answer in Trading shape", async () => {
    const gql = (async (q: string) => (q.includes("endListing") ? { endListing: { __typename: "EndListingSuccess" } } : { relistListing: { __typename: "RelistListingSuccess", listingId: "999999999999" } })) as any;
    const d = deps({ gql });
    expect((await modernTradingCall("EndItem", "<EndItemRequest><EndingReason>NotAvailable</EndingReason><ItemID>123456789</ItemID></EndItemRequest>", d)).body).toContain("<Ack>Success</Ack>");
    expect((await modernTradingCall("RelistFixedPriceItem", "<R><Item><ItemID>123456789</ItemID></Item></R>", d)).body).toContain("<ItemID>999999999999</ItemID>");
    const reply = await modernTradingCall("AddMemberMessageRTQ", "<R><ItemID>123456789</ItemID><MemberMessage><Body>Yes, 22&quot; pit to pit &amp; no stains</Body><ParentMessageID>conv-1</ParentMessageID><RecipientID>buyer1</RecipientID></MemberMessage></R>", d);
    expect(reply.body).toContain("<Ack>Success</Ack>");
    expect(d.log.at(-1)).toBe(`POST api.ebay.com/commerce/message/v1/send_message ${JSON.stringify({ conversationId: "conv-1", messageText: 'Yes, 22" pit to pit & no stains', reference: { referenceId: "123456789", referenceType: "LISTING" } })}`);
  });
  it("only the listed calls are shimmed; offers are not", () => {
    for (const c of ["GetSellerTransactions", "GetSellerEvents", "GetUser", "GetStore", "ReviseFixedPriceItem", "EndItem", "RelistFixedPriceItem", "AddMemberMessageRTQ"]) expect(shimHandles(c), c).toBe(true);
    for (const c of ["GetBestOffers", "RespondToBestOffer", "GetItem", "AddFixedPriceItem"]) expect(shimHandles(c), c).toBe(false);
    expect(ordersByModTimePath("a", "b", 200)).toContain("offset=200");
  });
});
