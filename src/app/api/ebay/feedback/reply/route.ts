import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { cleanFeedbackText, replyToFeedback } from "@/lib/ebay-feedback";
import { buyerTextError } from "@/lib/listing-policy";

export const runtime = "nodejs";

// POST {feedbackId, buyer, text}: public reply to a feedback comment (eBay allows one).
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { feedbackId?: unknown; buyer?: unknown; text?: unknown } | null;
  const text = cleanFeedbackText(b?.text);
  if (typeof b?.feedbackId !== "string" || !/^[\w-]{1,64}$/.test(b.feedbackId) || typeof b.buyer !== "string" || !b.buyer.trim() || b.buyer.length > 64) {
    return NextResponse.json({ error: "Missing feedback or buyer." }, { status: 400 });
  }
  if (!text) return NextResponse.json({ error: "Write a reply of 1-500 characters (no links or HTML)." }, { status: 400 });
  const contactErr = buyerTextError(text);
  if (contactErr) return NextResponse.json({ error: contactErr }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 400 });
  const r = await ebayContext.run(connection, () => replyToFeedback(b.feedbackId as string, (b.buyer as string).trim(), text));
  return r.success ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 502 });
}
