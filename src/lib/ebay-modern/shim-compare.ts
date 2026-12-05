// Shadow comparisons for the small Trading calls answered by trading-shim.ts.
// Both sides are Trading-shaped XML bodies, so each comparator parses them
// with the SAME parser the app uses and compares the parsed records.
import { compareRecords, type ParitySection } from "./compare";
import { parseTransactions } from "@/lib/sales-parse";
import { parseSellerEventIds } from "@/lib/ebay-sync";
import { parseGetUser } from "@/lib/ebay-identity";
import { reqTag } from "./trading-shim";

type Body = { status: number; body: string };
const ok = (b: Body) => b.status < 400 && /<Ack>(Success|Warning)<\/Ack>/.test(b.body);
const txBlocks = (body: string) => [...body.matchAll(/<Transaction>([\s\S]*?)<\/Transaction>/g)].map((m) => m[1]);

/** null = not comparable for this request (later page, multi-page answer, failed legacy call). */
export function shimComparator(call: string, requestXml: string, compatLevel: string): ((l: Body, m: Body) => ParitySection | null) | undefined {
  switch (call) {
    case "GetSellerTransactions":
      return (l, m) => {
        if (!ok(l) || !ok(m)) return null;
        // The new API answers everything on page 1; only compare single-page answers.
        const page = parseInt(reqTag(requestXml, "PageNumber") || "1", 10) || 1;
        const pages = parseInt(reqTag(l.body, "TotalNumberOfPages") || "1", 10) || 1;
        if (page !== 1 || pages > 1) return null;
        // OrderID only uses the new order-id format at compat level 1225+.
        const gaps = Number(compatLevel) >= 1225 ? [] : ["orderId"];
        const legacyTx = parseTransactions(txBlocks(l.body));
        const modernTx = parseTransactions(txBlocks(m.body));
        // The old call often leaves eBay-collected sales tax out (0); the new
        // one reports it. Not a disagreement, so only real conflicts count.
        const modernTax = new Map(modernTx.map((t) => [String(t.key), t.taxPaid]));
        for (const t of legacyTx) if (!t.taxPaid && modernTax.get(String(t.key))) t.taxPaid = modernTax.get(String(t.key))!;
        return compareRecords("Sales", legacyTx as never, modernTx as never, (r: Record<string, unknown>) => String(r.key), ["listingId", "orderId", "title", "sku", "price", "qty", "shippingPaid", "taxPaid", "soldAt", "paidAt", "status"], gaps);
      };
    case "GetSellerEvents":
      return (l, m) => {
        const a = parseSellerEventIds(l.body), b = parseSellerEventIds(m.body);
        if (!a || !b) return null;
        return compareRecords("Changed listings", a.map((id) => ({ id })), b.map((id) => ({ id })), (r) => r.id, []);
      };
    case "GetUser":
      return (l, m) => {
        if (!ok(l) || !ok(m)) return null;
        return compareRecords("eBay user", [{ id: "user", ...parseGetUser(l.body) }], [{ id: "user", ...parseGetUser(m.body) }], (r) => r.id, ["username"]);
      };
    case "GetStore":
      return (l, m) => {
        if (!ok(l) || !ok(m)) return null;
        const cats = (body: string) => [...body.matchAll(/<CategoryID>(\d+)<\/CategoryID>\s*<Name>([\s\S]*?)<\/Name>/g)].map((x) => ({ id: x[1], name: x[2].trim() }));
        return compareRecords("Store categories", cats(l.body), cats(m.body), (r) => r.id, ["name"]);
      };
    default:
      return undefined;
  }
}
