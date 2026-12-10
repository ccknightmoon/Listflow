import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { leaveFeedbackForAwaiting } from "@/lib/feedback-server";
import { cleanFeedbackText, DEFAULT_BUYER_FEEDBACK } from "@/lib/ebay-feedback";
import { buyerTextError } from "@/lib/listing-policy";

export const runtime = "nodejs";

// POST {text?}: leave positive feedback for every buyer still waiting (up to 40 a tap).
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { text?: unknown } | null;
  const text = b?.text === undefined ? DEFAULT_BUYER_FEEDBACK : cleanFeedbackText(b.text);
  if (!text) return NextResponse.json({ error: "Feedback text must be 1-500 characters." }, { status: 400 });
  const contactErr = buyerTextError(text);
  if (contactErr) return NextResponse.json({ error: contactErr }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 400 });
  const r = await ebayContext.run(connection, () => leaveFeedbackForAwaiting(text));
  if (r.error) return NextResponse.json({ error: r.error }, { status: 502 });
  return NextResponse.json(r);
}
