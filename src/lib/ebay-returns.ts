// Plan item 18: open returns, read-only (Post-Order API return/search).
// eBay's Making-a-Call page: OAuth user token with an "IAF " prefix. If
// eBay refuses (scope/permission), the page says so and links to eBay's own
// returns page -- nothing here writes anything.
import https from "node:https";
import { getAccessToken } from "@/lib/ebay-oauth";

export interface OpenReturn {
  returnId: string;
  buyer: string;
  itemId: string | null;
  transactionId: string | null;
  reason: string;
  comments: string;
  openedAt: string | null;
  /** What eBay is waiting on the seller for, e.g. SELLER_APPROVE_REQUEST; null = waiting on the buyer/eBay. */
  sellerAction: string | null;
  respondBy: string | null;
  refund: number | null;
  state: string;
  url: string;
}

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

export const RETURNS_PATH = "/post-order/v2/return/search?role=SELLER&return_state=ALL_OPEN&limit=200&sort=-FILING_DATE";

export function parseReturns(data: unknown): OpenReturn[] {
  const members = Array.isArray(o(data).members) ? (o(data).members as unknown[]) : [];
  return members.map((m) => {
    const r = o(m);
    const ci = o(r.creationInfo);
    const item = o(ci.item);
    const due = o(r.sellerResponseDue);
    const refund = Number(o(o(r.sellerTotalRefund).estimatedRefundAmount).value);
    const id = str(r.returnId);
    return {
      returnId: id,
      buyer: str(r.buyerLoginName),
      itemId: str(item.itemId) || null,
      transactionId: str(item.transactionId) || null,
      reason: str(ci.reason).replace(/_/g, " ").toLowerCase(),
      comments: str(o(ci.comments).content),
      openedAt: str(o(ci.creationDate).value) || null,
      sellerAction: str(due.activityDue) || null,
      respondBy: str(o(due.respondByDate).value) || null,
      refund: Number.isFinite(refund) ? refund : null,
      state: str(r.state),
      url: `https://www.ebay.com/rt/ReturnDetails?returnId=${encodeURIComponent(id)}`,
    };
  }).filter((r) => r.returnId)
    // Waiting on you first, earliest deadline first.
    .sort((a, b) => Number(!!b.sellerAction) - Number(!!a.sellerAction) || (Date.parse(a.respondBy ?? "") || Infinity) - (Date.parse(b.respondBy ?? "") || Infinity));
}

/** Every return filed in the last `days` (max ~540: eBay's 18-month limit), open or closed. */
export function returnHistoryPath(days: number, now = new Date()): string {
  const from = new Date(now.getTime() - Math.min(540, Math.max(1, days)) * 86_400_000).toISOString();
  return `/post-order/v2/return/search?role=SELLER&limit=200&sort=-FILING_DATE&creation_date_range_from=${encodeURIComponent(from)}&creation_date_range_to=${encodeURIComponent(now.toISOString())}`;
}

export async function fetchOpenReturns(path = RETURNS_PATH): Promise<{ returns: OpenReturn[]; error?: string; unavailable?: boolean }> {
  const token = await getAccessToken();
  const { status, raw } = await new Promise<{ status: number; raw: string }>((resolve, reject) => {
    const req = https.request(
      { hostname: "api.ebay.com", path, method: "GET", headers: { Authorization: `IAF ${token}`, Accept: "application/json", "Content-Type": "application/json", "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" } },
      (res) => { let b = ""; res.on("data", (c: Buffer) => { b += c.toString(); }); res.on("end", () => resolve({ status: res.statusCode ?? 0, raw: b })); },
    );
    req.on("error", reject);
    req.setTimeout(20_000, () => req.destroy(new Error("eBay took too long")));
    req.end();
  });
  if (status === 401 || status === 403) return { returns: [], unavailable: true, error: "eBay hasn't given Listflow access to returns yet. Open them on eBay for now." };
  let data: unknown = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { return { returns: [], error: `eBay sent an unreadable answer (HTTP ${status}).` }; }
  if (status >= 400) {
    const e = (o(data).error ?? o(data).errors) as unknown;
    const first = Array.isArray(e) ? o(e[0]) : o(e);
    return { returns: [], error: str(first.message) || `eBay returns error (HTTP ${status}).` };
  }
  return { returns: parseReturns(data) };
}
