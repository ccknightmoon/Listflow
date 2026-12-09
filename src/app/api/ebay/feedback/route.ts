import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { EBAY_FEEDBACK_SCOPE, hasScope } from "@/lib/ebay-oauth";
import { fetchAwaitingFeedback, fetchReceivedFeedback, needsReply, replyDraft } from "@/lib/ebay-feedback";

export const runtime = "nodejs";

// Plan item 28: Buyers -> Feedback. Neutral/negative feedback (last 90 days)
// that still needs a reply, with a reply draft, plus how many buyers are
// still waiting for feedback from you. 200 with flags for every problem
// (apiFetch throws on non-2xx and loses the body).
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const connection = await requireEbayConnection(auth);
  if (!connection) return NextResponse.json({ error: "eBay not connected.", connect: true });
  if (!hasScope(connection.grantedScopes, EBAY_FEEDBACK_SCOPE)) return NextResponse.json({ needsPermission: true });
  if (!connection.ebayUserId) return NextResponse.json({ error: "Listflow doesn't know your eBay username yet. Reconnect eBay in Settings." });
  return ebayContext.run(connection, async () => {
    try {
      const [received, awaiting] = await Promise.all([fetchReceivedFeedback(connection.ebayUserId as string), fetchAwaitingFeedback().catch(() => null)]);
      const open = needsReply(received).map((f) => ({ ...f, draft: replyDraft(f) }));
      const counts = { positive: 0, neutral: 0, negative: 0 };
      for (const f of received) counts[f.commentType.toLowerCase() as keyof typeof counts]++;
      return NextResponse.json({ open, counts, awaiting: awaiting?.length ?? null });
    } catch (e) {
      const msg = (e as Error).message;
      if (msg === "NEEDS_PERMISSION") return NextResponse.json({ needsPermission: true });
      console.error("GET /api/ebay/feedback:", msg);
      return NextResponse.json({ error: "Couldn't load feedback from eBay right now. Try again in a moment." });
    }
  });
}
