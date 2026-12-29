import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { EBAY_FEEDBACK_SCOPE, hasScope } from "@/lib/ebay-oauth";
import { fetchAwaitingFeedback } from "@/lib/ebay-feedback";
import { reviewCounts } from "@/lib/review-replies";
import { loadReviews, markReviewDone, reviewCards } from "@/lib/reviews-server";
import { invalidateDashboardSummary } from "@/lib/dashboard-summary";

export const runtime = "nodejs";

// Buyers -> Reviews: the newest reviews (up to 200) with a suggested reply
// for each. ?refresh=1 reads eBay again. canLeave = eBay's feedback
// permission is on, which only leaving feedback FOR buyers needs. 200 with
// flags for every problem (apiFetch throws on non-2xx and loses the body).
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true });
  const fresh = new URL(req.url).searchParams.get("refresh") === "1";
  const canLeave = hasScope(connection.grantedScopes, EBAY_FEEDBACK_SCOPE);
  return ebayContext.run(connection, async () => {
    try {
      const [list, awaiting] = await Promise.all([loadReviews(connection, { fresh }), canLeave ? fetchAwaitingFeedback().catch(() => null) : null]);
      return NextResponse.json({ reviews: await reviewCards(auth.supabase, auth.user.id, list), counts: reviewCounts(list), awaiting: awaiting?.length ?? null, canLeave });
    } catch (e) {
      const msg = (e as Error).message;
      console.error("GET /api/ebay/feedback:", msg);
      if (/auth|token|expired|scope/i.test(msg)) return NextResponse.json({ error: "Your eBay connection needs to be refreshed.", reconnect: true });
      return NextResponse.json({ error: "Couldn't load reviews from eBay right now. Try again in a moment." });
    }
  });
}

// PATCH {feedbackId, done}: "No reply needed" (or its Undo). Listflow only; nothing on eBay changes.
export async function PATCH(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const b = (await req.json().catch(() => null)) as { feedbackId?: unknown; done?: unknown } | null;
  if (typeof b?.feedbackId !== "string" || !/^[\w-]{1,64}$/.test(b.feedbackId) || typeof b.done !== "boolean") return NextResponse.json({ error: "Missing review." }, { status: 400 });
  if (!(await markReviewDone(auth.supabase, auth.user.id, b.feedbackId, b.done))) return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
  invalidateDashboardSummary(auth.user.id);
  return NextResponse.json({ ok: true });
}
