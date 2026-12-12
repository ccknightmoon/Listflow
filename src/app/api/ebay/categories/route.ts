import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { suggestCategories } from "@/lib/ebay-category";
import { categoryFits, categoryQueries, classifyGarment } from "@/lib/garment";
import { rankCategoryOptions } from "@/lib/category-choice";

export const runtime = "nodejs";

// Category search for the review screen's "Change category" picker.
// ?q=dallas cowboys jersey&itemType=Jersey&title=… → [{ id, path, fits }]
// With no q (the picker just opened) it searches by the kind of item
// ("men's sweatshirt") as well as the title, so the right categories show
// at once; categories that fit the item come first (Sel, Dec 12: the
// picker only showed the title and the wrong categories).
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true, categories: [] }, { status: 200 });
  const sp = new URL(req.url).searchParams;
  const q = (sp.get("q") ?? "").trim().slice(0, 120);
  const itemType = sp.get("itemType");
  const title = sp.get("title");
  const department = sp.get("department");
  const kind = classifyGarment(itemType, title);
  const queries = q.length >= 2 ? [q] : categoryQueries({ kind, itemType, title, department }).slice(0, 3);
  if (!queries.length) return NextResponse.json({ categories: [] });
  return ebayContext.run(connection, async () => {
    const lists = await Promise.all(queries.map((x) => suggestCategories(x)));
    const itemText = `${itemType ?? ""} ${title ?? ""}`;
    const merged = rankCategoryOptions(lists.flat().map((c) => ({ ...c, fits: categoryFits(kind, c.path, { itemText }).ok })));
    return NextResponse.json({ categories: merged.slice(0, 12) });
  });
}
