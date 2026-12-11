import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { inventoryRequest } from "@/lib/ebay-inventory";
import { EBAY_EXTRA_SCOPES, hasScope } from "@/lib/ebay-oauth";
import { parseStandardsProfile, sellerStandardsPath, summarizeStandards, type StandardsProfile, type StandardsSummary } from "@/lib/seller-standards";

export const runtime = "nodejs";

// Seller level (Top Rated / Above / Below Standard), now and projected for
// the next evaluation, read-only from eBay's Analytics API. eBay updates it
// about daily; cached per seller for 6 hours.
type Answer = { available: true; summary: StandardsSummary; current: StandardsProfile | null; projected: StandardsProfile | null };
const cache = new Map<string, { at: number; body: Answer }>();
const TTL = 6 * 60 * 60_000;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const fresh = new URL(req.url).searchParams.get("refresh") === "1";
  const hit = cache.get(auth.user.id);
  if (!fresh && hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body);
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ available: false, reason: "Connect eBay first." });
  if (!hasScope(connection.grantedScopes, EBAY_EXTRA_SCOPES.analytics)) {
    return NextResponse.json({ available: false, reconnect: true, reason: "Your seller level needs one more eBay permission — tap “Reconnect eBay to unlock” in Settings." });
  }
  const read = (cycle: "CURRENT" | "PROJECTED") =>
    ebayContext.run(connection, () => inventoryRequest("GET", sellerStandardsPath(cycle), undefined, { "X-EBAY-C-MARKETPLACE-ID": "EBAY_US" }))
      .then(({ status, data }) => (status < 400 ? parseStandardsProfile(data, cycle) : status === 404 ? null : Promise.reject(new Error(`HTTP ${status}`))))
      .catch((e: Error) => ({ error: e.message }));
  const [cur, proj] = await Promise.all([read("CURRENT"), read("PROJECTED")]);
  if (cur && "error" in cur) return NextResponse.json({ available: false, reason: `eBay's seller level report is unavailable right now (${cur.error}).` });
  const current = cur as StandardsProfile | null;
  const projected = proj && !("error" in proj) ? proj : null;
  const body: Answer = { available: true, summary: summarizeStandards(current, projected), current, projected };
  cache.set(auth.user.id, { at: Date.now(), body });
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
