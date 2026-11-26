import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { openAIPost } from "@/lib/openai-request";
import { textModel } from "@/lib/ai-models";
import { checkAndConsumeAiUsage } from "@/lib/ai-usage";
import { buildReplyPrompt, cleanReply } from "@/lib/reply-draft";

export const runtime = "nodejs";
export const maxDuration = 30;

// POST { question, itemId?, buyer? } -> { draft } -- a suggested reply for
// the seller to edit. This route NEVER sends anything to eBay.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { question?: unknown; itemId?: unknown; buyer?: unknown } | null;
  const question = typeof b?.question === "string" ? b.question.trim().slice(0, 2000) : "";
  if (!question) return NextResponse.json({ error: "No message to answer." }, { status: 400 });
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI isn't configured on the server." }, { status: 503 });
  const usage = await checkAndConsumeAiUsage(auth.user.id, 1);
  if (!usage.allowed) return NextResponse.json({ error: usage.message }, { status: 429 });

  const itemId = typeof b?.itemId === "string" && /^\d{6,20}$/.test(b.itemId) ? b.itemId : null;
  let facts: Record<string, unknown> = {};
  if (itemId) {
    const { data } = await auth.supabase.from("drafts").select("title, suggested_price, size, condition, flaws, description, best_offer_floor").eq("user_id", auth.user.id).eq("ebay_listing_id", itemId).maybeSingle();
    if (data) facts = data;
  }
  const { data: settings } = await auth.supabase.from("app_settings").select("store_description_footer").eq("user_id", auth.user.id).maybeSingle();
  const desc = typeof facts.description === "string" ? facts.description.replace(/<[^>]+>/g, " ") : "";
  const measurements = desc.match(/(pit to pit|length|sleeve|waist|inseam|shoulder)[^.\n]{0,200}/gi)?.join("; ") ?? null;
  const prompt = buildReplyPrompt({
    question,
    title: (facts.title as string) ?? null,
    price: facts.suggested_price != null ? Number(facts.suggested_price) : null,
    size: (facts.size as string) ?? null,
    condition: (facts.condition as string) ?? null,
    flaws: (facts.flaws as string) ?? null,
    measurements,
    shippingNotes: (settings?.store_description_footer as string | null) ?? null,
  });
  try {
    const data = (await openAIPost(apiKey, { model: textModel(), max_tokens: 250, temperature: 0.4, messages: [{ role: "user", content: prompt }] })) as { choices?: Array<{ message?: { content?: string } }> };
    const draft = cleanReply(data.choices?.[0]?.message?.content ?? "");
    if (!draft) return NextResponse.json({ error: "The AI didn't return a reply. Try again." }, { status: 502 });
    return NextResponse.json({ draft });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "AI request failed." }, { status: 502 });
  }
}
