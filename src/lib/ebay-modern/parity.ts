// READ-ONLY parity check for the 2027 migration: runs the legacy (Trading)
// read and the modern read for the SAME data of the signed-in seller and
// reports every field that differs. Never writes to eBay or Listflow. Both
// sides are called directly, whatever EBAY_API_MODE says, so it can run
// against production before anything is switched.
//
// Sections: active listings (GetMyeBaySelling vs sellerListingSearch), a
// sample of full listings (GetItem vs sellerListings), sales for the last
// 30 days (GetSellerTransactions vs Fulfillment), the to-ship list, listings
// changed in the last 24 h (GetSellerEvents vs modifiedAtRange), the eBay
// user id (GetUser vs Identity) and store categories (GetStore vs Stores).
import { legacyTradingRequest } from "@/lib/ebay-inventory";
import { fetchAllOfListTypeLegacy, toListing, isListTypeError } from "@/lib/ebay-listings";
import { fetchAllOfListTypeModern, getLiveItemModern } from "./listings";
import { getLiveItemLegacy, type LiveItem } from "@/lib/ebay-item";
import { fetchUnshippedOrdersLegacy } from "@/lib/ebay-ship-orders";
import { fetchUnshippedOrdersModern } from "./orders";
import { modernTradingCall } from "./trading-shim";
import { parseTransactions, type ParsedSale } from "@/lib/sales-parse";
import { parseSellerEventIds } from "@/lib/ebay-sync";
import { parseGetUser } from "@/lib/ebay-identity";

/** Admin = user id listed in ADMIN_USER_IDS (comma-separated). Unset = nobody. */
export function isAdmin(userId: string, env: Record<string, string | undefined> = process.env): boolean {
  return (env.ADMIN_USER_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(userId);
}

export interface Mismatch { id: string; field: string; legacy: unknown; modern: unknown }
export interface ParitySection {
  name: string;
  legacyCount: number | null;
  modernCount: number | null;
  onlyLegacy: string[];
  onlyModern: string[];
  mismatches: Mismatch[];
  /** Fields known to differ by design (e.g. watchers aren't in the new listing search). */
  expectedGaps?: string[];
  legacyError?: string;
  modernError?: string;
}

const MAX_LIST = 25; // ids/mismatches kept per section (the counts stay exact)

/** Values that mean the same thing compare equal: numbers by cents, times by the second, text trimmed. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a == null || a === "") return b == null || b === "";
  if (b == null || b === "") return false;
  if (typeof a === "number" || typeof b === "number") return Math.round(Number(a) * 100) === Math.round(Number(b) * 100);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a as object).sort(), kb = Object.keys(b as object).sort();
    return sameValue(ka, kb) && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  const ta = Date.parse(String(a)), tb = Date.parse(String(b));
  if (/^\d{4}-\d\d-\d\dT/.test(String(a)) && Number.isFinite(ta) && Number.isFinite(tb)) return Math.floor(ta / 1000) === Math.floor(tb / 1000);
  return String(a).trim() === String(b).trim();
}

/** Compare two id-keyed lists field by field. */
export function compareRecords<T extends Record<string, unknown>>(name: string, legacy: T[], modern: T[], key: (r: T) => string, fields: Array<keyof T & string>, expectedGaps: string[] = []): ParitySection {
  const L = new Map(legacy.map((r) => [key(r), r]));
  const M = new Map(modern.map((r) => [key(r), r]));
  const onlyLegacy = [...L.keys()].filter((k) => !M.has(k));
  const onlyModern = [...M.keys()].filter((k) => !L.has(k));
  const mismatches: Mismatch[] = [];
  for (const [id, l] of L) {
    const m = M.get(id);
    if (!m) continue;
    for (const f of fields) {
      if (expectedGaps.includes(f)) continue;
      if (!sameValue(l[f], m[f])) mismatches.push({ id, field: f, legacy: l[f], modern: m[f] });
    }
  }
  return {
    name,
    legacyCount: legacy.length,
    modernCount: modern.length,
    onlyLegacy: onlyLegacy.slice(0, MAX_LIST),
    onlyModern: onlyModern.slice(0, MAX_LIST),
    mismatches: mismatches.slice(0, MAX_LIST * 4),
    ...(expectedGaps.length ? { expectedGaps } : {}),
  };
}

const errText = (e: unknown) => ((e as Error)?.message ?? String(e)).slice(0, 300);

async function both<T>(legacy: () => Promise<T>, modern: () => Promise<T>): Promise<{ l: T | null; m: T | null; le?: string; me?: string }> {
  const [l, m] = await Promise.allSettled([legacy(), modern()]);
  return {
    l: l.status === "fulfilled" ? l.value : null,
    m: m.status === "fulfilled" ? m.value : null,
    ...(l.status === "rejected" ? { le: errText(l.reason) } : {}),
    ...(m.status === "rejected" ? { me: errText(m.reason) } : {}),
  };
}

function failed(name: string, r: { le?: string; me?: string }): ParitySection {
  return { name, legacyCount: null, modernCount: null, onlyLegacy: [], onlyModern: [], mismatches: [], ...(r.le ? { legacyError: r.le } : {}), ...(r.me ? { modernError: r.me } : {}) };
}

const ITEM_FIELDS: Array<keyof LiveItem & string> = ["title", "price", "quantity", "quantitySold", "sku", "conditionId", "conditionDescription", "categoryId", "specifics", "pictures", "storeCategoryId", "status", "startTime", "bestOfferEnabled", "minimumBestOfferPrice", "descriptionHtml"];

export async function runParityCheck(opts: { sampleItems?: number; now?: Date } = {}): Promise<{ ranAt: string; sections: ParitySection[]; summary: { sections: number; clean: number; withDifferences: number; errors: number } }> {
  const now = opts.now ?? new Date();
  const sections: ParitySection[] = [];
  const iso = (ms: number) => new Date(ms).toISOString();

  // 1. Active listings
  const act = await both(
    async () => {
      const r = await fetchAllOfListTypeLegacy("ActiveList");
      if (isListTypeError(r)) throw new Error(r.error);
      return r.items.map((x) => toListing(x, "active"));
    },
    async () => (await fetchAllOfListTypeModern("ActiveList")).items.map((x) => toListing(x, "active")),
  );
  sections.push(act.l && act.m ? compareRecords("Active listings", act.l, act.m, (r) => r.listingId, ["title", "price", "sku", "startTime", "thumbnail", "watchCount"], ["watchCount", "thumbnail"]) : failed("Active listings", act));

  // 2. Full listing detail for a sample (newest first)
  const ids = (act.l ?? act.m ?? []).sort((a, b) => Date.parse(b.startTime ?? "") - Date.parse(a.startTime ?? "")).slice(0, opts.sampleItems ?? 5).map((x) => x.listingId);
  const legacyItems: LiveItem[] = [], modernItems: LiveItem[] = [];
  const itemErrors: string[] = [];
  for (const id of ids) {
    const r = await both(() => getLiveItemLegacy(id), () => getLiveItemModern(id));
    if (r.l && !("error" in r.l)) legacyItems.push(r.l); else itemErrors.push(`legacy ${id}: ${r.le ?? (r.l as { error?: string } | null)?.error ?? "?"}`);
    if (r.m && !("error" in r.m)) modernItems.push(r.m); else itemErrors.push(`modern ${id}: ${r.me ?? (r.m as { error?: string } | null)?.error ?? "?"}`);
  }
  const det = compareRecords("Listing detail (sample)", legacyItems as unknown as Record<string, unknown>[], modernItems as unknown as Record<string, unknown>[], (r) => String(r.itemId), ITEM_FIELDS, ["watchCount"]);
  const legacyErr = itemErrors.filter((e) => e.startsWith("legacy")), modernErr = itemErrors.filter((e) => e.startsWith("modern"));
  sections.push({ ...det, ...(legacyErr.length ? { legacyError: legacyErr.join(" · ") } : {}), ...(modernErr.length ? { modernError: modernErr.join(" · ") } : {}) });

  // 3. Sales, last 30 days (same request XML both ways)
  const salesXml = `<?xml version="1.0" encoding="utf-8"?><GetSellerTransactionsRequest xmlns="urn:ebay:apis:eBLBaseComponents"><DetailLevel>ReturnAll</DetailLevel><IncludeContainingOrder>true</IncludeContainingOrder><ModTimeFrom>${iso(now.getTime() - 30 * 86_400_000)}</ModTimeFrom><ModTimeTo>${now.toISOString()}</ModTimeTo><Pagination><EntriesPerPage>200</EntriesPerPage><PageNumber>1</PageNumber></Pagination></GetSellerTransactionsRequest>`;
  const blocks = (body: string) => [...body.matchAll(/<Transaction>([\s\S]*?)<\/Transaction>/g)].map((m) => m[1]);
  const sales = await both(
    async () => {
      const r = await legacyTradingRequest("GetSellerTransactions", salesXml, "1225");
      if (!/<Ack>(Success|Warning)<\/Ack>/.test(r.body)) throw new Error(r.body.match(/<LongMessage>([\s\S]*?)<\/LongMessage>/)?.[1] ?? `HTTP ${r.status}`);
      return parseTransactions(blocks(r.body));
    },
    async () => parseTransactions(blocks((await modernTradingCall("GetSellerTransactions", salesXml)).body)),
  );
  sections.push(sales.l && sales.m
    ? compareRecords<ParsedSale & Record<string, unknown>>("Sales (30 days)", sales.l as never, sales.m as never, (r) => r.key, ["listingId", "orderId", "title", "sku", "price", "qty", "shippingPaid", "taxPaid", "soldAt", "paidAt", "status"])
    : failed("Sales (30 days)", sales));

  // 4. To ship
  const ship = await both(async () => (await fetchUnshippedOrdersLegacy()).items, async () => (await fetchUnshippedOrdersModern()).items);
  sections.push(ship.l && ship.m
    ? compareRecords("To ship", ship.l as never, ship.m as never, (r: Record<string, unknown>) => `${r.listingId}-${r.transactionId}`, ["title", "price", "qty", "total", "paidAt", "address", "buyerUserId"])
    : failed("To ship", ship));

  // 5. Listings changed in the last 24 h
  const evXml = `<?xml version="1.0" encoding="utf-8"?><GetSellerEventsRequest xmlns="urn:ebay:apis:eBLBaseComponents"><ModTimeFrom>${iso(now.getTime() - 24 * 3600_000)}</ModTimeFrom><ModTimeTo>${now.toISOString()}</ModTimeTo><DetailLevel>ReturnSummary</DetailLevel></GetSellerEventsRequest>`;
  const ev = await both(
    async () => parseSellerEventIds((await legacyTradingRequest("GetSellerEvents", evXml, "1489")).body) ?? Promise.reject(new Error("GetSellerEvents failed")),
    async () => parseSellerEventIds((await modernTradingCall("GetSellerEvents", evXml)).body) ?? [],
  );
  sections.push(ev.l && ev.m ? compareRecords("Changed in 24 h", ev.l.map((id) => ({ id })), ev.m.map((id) => ({ id })), (r) => r.id, []) : failed("Changed in 24 h", ev));

  // 6. eBay user id
  const userXml = `<?xml version="1.0" encoding="utf-8"?><GetUserRequest xmlns="urn:ebay:apis:eBLBaseComponents"><DetailLevel>ReturnSummary</DetailLevel></GetUserRequest>`;
  const user = await both(
    async () => [{ id: "user", ...parseGetUser((await legacyTradingRequest("GetUser", userXml)).body) }],
    async () => [{ id: "user", ...parseGetUser((await modernTradingCall("GetUser", userXml)).body) }],
  );
  sections.push(user.l && user.m ? compareRecords("eBay user", user.l, user.m, (r) => r.id, ["username", "eiasToken"], ["eiasToken"]) : failed("eBay user", user));

  // 7. Store categories (ids + names)
  const storeXml = `<?xml version="1.0" encoding="utf-8"?><GetStoreRequest xmlns="urn:ebay:apis:eBLBaseComponents"><CategoryStructureOnly>true</CategoryStructureOnly></GetStoreRequest>`;
  const cats = (body: string) => [...body.matchAll(/<CategoryID>(\d+)<\/CategoryID>\s*<Name>([\s\S]*?)<\/Name>/g)].map((m) => ({ id: m[1], name: m[2].trim() }));
  const store = await both(async () => cats((await legacyTradingRequest("GetStore", storeXml)).body), async () => cats((await modernTradingCall("GetStore", storeXml)).body));
  sections.push(store.l && store.m ? compareRecords("Store categories", store.l, store.m, (r) => r.id, ["name"]) : failed("Store categories", store));

  const bad = (s: ParitySection) => s.mismatches.length || s.onlyLegacy.length || s.onlyModern.length;
  const errors = sections.filter((s) => s.legacyError || s.modernError).length;
  return {
    ranAt: now.toISOString(),
    sections,
    summary: { sections: sections.length, clean: sections.filter((s) => !bad(s) && !s.legacyError && !s.modernError).length, withDifferences: sections.filter(bad).length, errors },
  };
}
