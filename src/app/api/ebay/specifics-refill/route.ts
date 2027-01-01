import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { chooseCategory } from "@/lib/ebay-category";
import { refillForCategory } from "@/lib/listing-enrich";
import { sanitizeStoredSpecifics } from "@/lib/item-specifics";

export const runtime = "nodejs";
export const maxDuration = 30;

// "Change category": re-run the specifics for the newly chosen category.
export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 200 });
  let body: { categoryId?: unknown; categoryPath?: unknown; title?: unknown; itemType?: unknown; aspects?: unknown; brand?: unknown; kids?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const kids = body.kids === "Boys" || body.kids === "Girls" ? body.kids : null;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  if (kids) {
    // One tap on "Make it Youth M": eBay's children's category for this item,
    // and the fields it already has checked against that category. No AI call.
    const title = text(body.title, 120);
    const itemType = text(body.itemType, 60) || null;
    const aspects = { ...(sanitizeStoredSpecifics({ aspects: body.aspects })?.aspects ?? {}), Department: [kids] };
    return ebayContext.run(connection, async () => {
      const pick = await chooseCategory({ title, itemType, brand: text(body.brand, 65) || null, department: kids });
      if (pick.needsReview || !pick.categoryId) return NextResponse.json({ error: "Couldn't find eBay's kids' category for this. Open all details and change the category." });
      return NextResponse.json(await refillForCategory(null, { categoryId: pick.categoryId, categoryPath: pick.categoryPath, title, itemType, aspects }));
    });
  }
  const categoryId = typeof body.categoryId === "string" && /^\d{1,12}$/.test(body.categoryId) ? body.categoryId : null;
  if (!categoryId) return NextResponse.json({ error: "categoryId required" }, { status: 400 });
  const aspects = sanitizeStoredSpecifics({ aspects: body.aspects })?.aspects ?? {};
  return ebayContext.run(connection, async () => {
    const r = await refillForCategory(process.env.OPENAI_API_KEY ?? null, {
      categoryId,
      categoryPath: typeof body.categoryPath === "string" ? body.categoryPath.slice(0, 300) : null,
      title: typeof body.title === "string" ? body.title.slice(0, 120) : "",
      itemType: typeof body.itemType === "string" ? body.itemType.slice(0, 60) : null,
      aspects,
    });
    return NextResponse.json(r);
  });
}
