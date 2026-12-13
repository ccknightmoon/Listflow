import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { planGate } from "@/lib/billing/entitlements";
import { computePriceSuggestion, type PriceInput } from "@/lib/pricing-suggest";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { cachedOwnSales } from "@/lib/own-sales-cache";
import { ownSalesSummary, type OwnSummary } from "@/lib/own-sales-pricing";
import { decidePrice } from "@/lib/price-autopilot";
import { houseInput } from "@/lib/house-prices-server";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const gated = await planGate(auth.user.id, "ai");
  if (gated) return gated;
  let input: PriceInput;
  try {
    input = (await req.json()) as PriceInput;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  if (!input || typeof input !== "object" || Array.isArray(input) || JSON.stringify(input).length > 15_000_000) {
    return NextResponse.json({ error: "Invalid pricing request." }, { status: 400 });
  }
  // Speed plan P1-6: {ownHistory: true} (Batch upload) = the seller's own
  // sold prices first, then eBay comps. Looked up side by side.
  const wantOwn = (input as { ownHistory?: unknown }).ownHistory === true;
  const ownLookup = async (): Promise<OwnSummary | null> => {
    if (!wantOwn) return null;
    try {
      const connection = await requireEbayConnection(auth);
      if (!connection) return null;
      const sales = await cachedOwnSales(auth.supabase, auth.user!.id, connection);
      const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
      return ownSalesSummary({ title: str(input.title, 200), brand: str(input.brand, 80), itemType: str(input.itemType, 80), size: str(input.size, 40) }, sales);
    } catch {
      return null;
    }
  };
  try {
    if (!wantOwn) return NextResponse.json(await computePriceSuggestion(input));
    const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
    const houseLookup = () => houseInput(auth.supabase, auth.user!.id, { title: str(input.title, 200), brand: str(input.brand, 80), itemType: str(input.itemType, 80), size: str(input.size, 40), condition: str(input.condition, 40) }).catch(() => null);
    const [comps, own, house] = await Promise.all([computePriceSuggestion(input).catch(() => null), ownLookup(), houseLookup()]);
    if (!comps && !own && !house?.similar && !house?.kind) throw new Error("No price data right now.");
    return NextResponse.json(decidePrice(comps, own, house));
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
