import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { EBAY_FEEDBACK_SCOPE, hasScope } from "@/lib/ebay-oauth";
import { cleanFeedbackText, replyToFeedback } from "@/lib/ebay-feedback";
import { publicReplyProblem } from "@/lib/review-replies";
import { forgetReviews, loadReviews } from "@/lib/reviews-server";
import { invalidateDashboardSummary } from "@/lib/dashboard-summary";

export const runtime = "nodejs";

// POST {feedbackId, text}: the seller's public reply to one review. eBay
// takes one per review and it can't be changed, so eBay is read again first:
// the review must be there and unanswered. The buyer's name comes from eBay,
// never from the page.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { feedbackId?: unknown; text?: unknown } | null;
  const feedbackId = b?.feedbackId;
  if (typeof feedbackId !== "string" || !/^[\w-]{1,64}$/.test(feedbackId)) return NextResponse.json({ error: "Missing review." }, { status: 400 });
  const text = cleanFeedbackText(b?.text);
  if (!text) return NextResponse.json({ error: "Write a reply of 1 to 500 characters." }, { status: 400 });
  const problem = publicReplyProblem(text);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true }, { status: 400 });
  return ebayContext.run(connection, async () => {
    let review;
    try {
      review = (await loadReviews(connection, { fresh: true })).find((f) => f.feedbackId === feedbackId);
    } catch {
      return NextResponse.json({ error: "Couldn't reach eBay, so nothing was posted. Try again in a moment." }, { status: 502 });
    }
    if (!review) return NextResponse.json({ error: "eBay doesn't list this review any more. Refresh the page." }, { status: 404 });
    if (review.replied) return NextResponse.json({ error: "You already replied to this review. eBay allows one reply. Refresh to see it." }, { status: 409 });
    if (review.automated) return NextResponse.json({ error: "eBay wrote this review by itself, so it can't be answered." }, { status: 409 });
    try {
      const r = await replyToFeedback(feedbackId, review.buyer, text, hasScope(connection.grantedScopes, EBAY_FEEDBACK_SCOPE));
      if (!r.success) {
        console.error("POST /api/ebay/feedback/reply: eBay said no:", r.error);
        return NextResponse.json({ error: r.error ?? "eBay didn't take the reply." }, { status: 502 });
      }
      return NextResponse.json({ ok: true, reply: text });
    } catch (e) {
      console.error("POST /api/ebay/feedback/reply:", (e as Error).message);
      return NextResponse.json({ error: "eBay didn't answer, so the reply may or may not be up. Refresh before you try again." }, { status: 502 });
    } finally {
      forgetReviews(auth.user.id);
      invalidateDashboardSummary(auth.user.id);
    }
  });
}
