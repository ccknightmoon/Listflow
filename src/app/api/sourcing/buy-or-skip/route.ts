import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { loadOwnSales } from "@/lib/own-sales-server";
import { selectAllRows } from "@/lib/db-pages";
import { checkAndConsumeAiUsage } from "@/lib/ai-usage";
import { openAIPost } from "@/lib/openai-request";
import { visionModel } from "@/lib/ai-models";
import { buyOrSkip, parseBuyQuery, parsePhotoRead, BUY_PHOTO_PROMPT, type BuyQuery } from "@/lib/buy-or-skip";

export const runtime = "nodejs";
export const maxDuration = 60;

// POST { brand?, kind?, words? } or { photo: "data:image/jpeg;base64,..." }.
// Read-only: answers from the seller's own sales + own live listings. A
// photo costs one AI call (counted against the monthly AI limit) and is
// not stored anywhere.
const MAX_PHOTO_CHARS = 2_000_000;

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  let q: BuyQuery | null = parseBuyQuery(body);
  let read: BuyQuery | null = null;

  const photo = typeof body?.photo === "string" ? body.photo : null;
  if (photo) {
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo) || photo.length > MAX_PHOTO_CHARS) return NextResponse.json({ error: "That photo didn't work. Try a smaller one." }, { status: 400 });
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) return NextResponse.json({ error: "AI isn't set up. Type the brand and kind instead." }, { status: 503 });
    const usage = await checkAndConsumeAiUsage(userId, 1);
    if (!usage.allowed) return NextResponse.json({ error: usage.message }, { status: 429 });
    try {
      const res = (await openAIPost(apiKey, {
        model: visionModel(),
        max_tokens: 200,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content: [{ type: "text", text: BUY_PHOTO_PROMPT }, { type: "image_url", image_url: { url: photo, detail: "low" } }] }],
      })) as { choices?: { message?: { content?: string } }[] };
      read = parsePhotoRead(JSON.parse(res.choices?.[0]?.message?.content ?? "{}"));
    } catch {
      read = null;
    }
    if (!read) return NextResponse.json({ error: "Couldn't read the photo. Type the brand and kind instead." }, { status: 422 });
    // Anything the seller typed wins over the photo read.
    q = { brand: q?.brand || read.brand, kind: q?.kind || read.kind, words: q?.words || read.words };
  }
  if (!q) return NextResponse.json({ error: "Type a brand or kind, or add a photo." }, { status: 400 });

  const connection = await requireEbayConnection(auth);
  const [own, live] = await Promise.all([
    connection ? loadOwnSales(auth.supabase, userId, connection, { includeOlder: true }).catch(() => ({ sales: [] })) : Promise.resolve({ sales: [] }),
    selectAllRows<Record<string, unknown>>(() => auth.supabase.from("drafts").select("title, brand, item_type, suggested_price, ebay_listed_at").eq("user_id", userId).not("ebay_listing_id", "is", null).is("sold_at", null).is("lot_parent_id", null), { maxRows: 20_000 }),
  ]);
  const liveItems = live.data.map((d) => ({ title: String(d.title ?? ""), brand: (d.brand as string) ?? null, itemType: (d.item_type as string) ?? null, price: Number(d.suggested_price) || 0, listedAt: (d.ebay_listed_at as string) ?? null }));
  const answer = buyOrSkip(q, own.sales, liveItems);
  return NextResponse.json({ query: q, fromPhoto: !!read, ...answer }, { headers: { "Cache-Control": "no-store" } });
}
