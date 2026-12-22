import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { openAIPost } from "@/lib/openai-request";
import { textModel } from "@/lib/ai-models";
import { checkAndConsumeAiUsage } from "@/lib/ai-usage";
import { buildReplyPrompt, buildReviewReplyPrompt, cleanReply } from "@/lib/reply-draft";
import { factAnswer, factsFromDraft, missingFact, type ItemRow } from "@/lib/review-replies";

export const runtime = "nodejs";
export const maxDuration = 30;

// POST { question, itemId?, buyer?, price?, review? } -> { draft, missing } --
// a suggested reply for the seller to edit. `review` ("POSITIVE" | "NEUTRAL" |
// "NEGATIVE") makes it a public reply to a review instead of a message.
// `missing` = a fact the seller should look up first. When the AI can't
// answer (no credit, monthly limit, error) and the question is about a saved
// fact ("what size is it?"), the answer is written from the listing alone.
// This route NEVER sends anything to eBay.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { question?: unknown; itemId?: unknown; buyer?: unknown; price?: unknown; review?: unknown } | null;
  const question = typeof b?.question === "string" ? b.question.trim().slice(0, 2000) : "";
  if (!question) return NextResponse.json({ error: "No message to answer." }, { status: 400 });
  const rating = b?.review === "POSITIVE" || b?.review === "NEUTRAL" || b?.review === "NEGATIVE" ? b.review : null;
  const buyer = typeof b?.buyer === "string" ? b.buyer.slice(0, 64) : null;

  const itemId = typeof b?.itemId === "string" && /^\d{6,20}$/.test(b.itemId) ? b.itemId : null;
  let row: (ItemRow & { suggested_price?: unknown; condition?: string | null; flaws?: string | null; brand?: string | null; color?: string | null }) | null = null;
  if (itemId) {
    const { data } = await auth.supabase.from("drafts").select("title, suggested_price, size, condition, flaws, material, brand, color, item_type, item_specifics").eq("user_id", auth.user.id).eq("ebay_listing_id", itemId).limit(1).maybeSingle();
    if (data) row = data;
  }
  const facts = factsFromDraft(row);
  const missing = missingFact(question, facts);
  const known = factAnswer(question, facts);
  const withoutAi = (error: string, status: number) => (known
    ? NextResponse.json({ draft: `${rating ? "Thank you!" : "Hi! Thanks for asking."} ${known}`, missing: null, fromListing: true })
    : NextResponse.json({ error }, { status }));

  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return withoutAi("AI isn't configured on the server.", 503);
  const usage = await checkAndConsumeAiUsage(auth.user.id, 1);
  if (!usage.allowed) return withoutAi(usage.message ?? "You've reached this month's AI limit.", 429);

  const shared = { question, buyer, title: facts.title, size: facts.size, measurements: facts.measurements?.join("; ") || null, fabric: facts.fabric };
  let prompt: string;
  if (rating) {
    prompt = buildReviewReplyPrompt({ ...shared, rating });
  } else {
    const { data: settings } = await auth.supabase.from("app_settings").select("store_description_footer").eq("user_id", auth.user.id).maybeSingle();
    // The live eBay price the page already has beats the draft's own.
    const live = typeof b?.price === "number" && Number.isFinite(b.price) && b.price > 0 ? b.price : null;
    prompt = buildReplyPrompt({
      ...shared,
      price: live ?? (row?.suggested_price != null ? Number(row.suggested_price) : null),
      condition: row?.condition ?? null,
      flaws: row?.flaws ?? null,
      brand: row?.brand ?? null,
      color: row?.color ?? null,
      shopNote: (settings?.store_description_footer as string | null) ?? null,
    });
  }
  try {
    const data = (await openAIPost(apiKey, { model: textModel(), max_tokens: 250, temperature: 0.4, messages: [{ role: "user", content: prompt }] })) as { choices?: Array<{ message?: { content?: string } }> };
    const draft = cleanReply(data.choices?.[0]?.message?.content ?? "").slice(0, rating ? 500 : 2000);
    if (!draft) return withoutAi("The AI didn't return a reply. Try again.", 502);
    return NextResponse.json({ draft, missing });
  } catch (e) {
    return withoutAi((e as Error).message || "AI request failed.", 502);
  }
}
