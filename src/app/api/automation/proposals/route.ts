import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readApprovalModes } from "@/lib/approvals-server";

export const runtime = "nodejs";

// GET -> open requests waiting for the seller's OK (with their items), what
// Listflow did by itself or was approved in the last 7 days, and the modes.
// ?count=1 -> just how many items are waiting (Home card).
export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const db = auth.supabase;
  const userId = auth.user.id;
  const countOnly = new URL(req.url).searchParams.get("count") === "1";
  const { data: open, error } = await db.from("automation_proposals").select("id, kind, status, summary, created_at, expires_at").eq("user_id", userId).eq("status", "open").order("created_at", { ascending: false }).limit(20);
  if (error) return NextResponse.json({ available: false, open: [], recent: [], waiting: 0 });
  const now = Date.now();
  const live = (open ?? []).filter((p) => !p.expires_at || Date.parse(String(p.expires_at)) > now);
  const ids = live.map((p) => String(p.id));
  const { data: items } = ids.length ? await db.from("automation_proposal_items").select("id, proposal_id, ebay_listing_id, draft_id, title, action, reason, decision, exec_status, error").eq("user_id", userId).in("proposal_id", ids).limit(2000) : { data: [] };
  const waiting = (items ?? []).filter((i) => i.decision === "pending").length;
  if (countOnly) return NextResponse.json({ available: true, waiting, kinds: live.map((p) => p.kind) }, { headers: { "Cache-Control": "no-store" } });
  const { data: recent } = await db.from("automation_proposals").select("id, kind, status, summary, created_at, decided_at").eq("user_id", userId).in("status", ["done", "auto_done"]).gte("created_at", new Date(now - 7 * 86_400_000).toISOString()).order("created_at", { ascending: false }).limit(20);
  const modes = await readApprovalModes(db, userId);
  return NextResponse.json({
    available: true,
    waiting,
    modes,
    open: live.map((p) => ({ ...p, items: (items ?? []).filter((i) => i.proposal_id === p.id) })),
    recent: recent ?? [],
  }, { headers: { "Cache-Control": "no-store" } });
}
