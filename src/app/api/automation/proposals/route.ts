import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readApprovalModes } from "@/lib/approvals-server";
import { sentPrice, undoCandidates, undoDaysLeft, undoable, UNDO_NOTES, type UndoItemRow } from "@/lib/approvals-undo";
import { offersFirst, type ProposalKind } from "@/lib/approvals";
import { parseSteps } from "@/lib/aging";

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
  const offerPlans = new Set(live.filter((p) => p.kind === "watcher_offers").map((p) => String(p.id)));
  const offersWaiting = (items ?? []).filter((i) => i.decision === "pending" && offerPlans.has(String(i.proposal_id))).length;
  if (countOnly) return NextResponse.json({ available: true, waiting, offers: offersWaiting, kinds: live.map((p) => p.kind) }, { headers: { "Cache-Control": "no-store" } });
  const { data: recent } = await db.from("automation_proposals").select("id, kind, status, summary, created_at, decided_at").eq("user_id", userId).in("status", ["done", "auto_done"]).gte("created_at", new Date(now - 7 * 86_400_000).toISOString()).order("created_at", { ascending: false }).limit(20);
  const modes = await readApprovalModes(db, userId);
  // Undo (7 days) for price drops Listflow carried out; a note for kinds that can't be undone.
  const dropIds = (recent ?? []).filter((r) => undoable(r.kind as ProposalKind)).map((r) => String(r.id));
  const { data: doneItems } = dropIds.length ? await db.from("automation_proposal_items").select("id, proposal_id, ebay_listing_id, draft_id, title, action, exec_status, executed_at").eq("user_id", userId).in("proposal_id", dropIds).eq("exec_status", "done").limit(3000) : { data: [] };
  const recentOut = (recent ?? []).map((r) => {
    const kind = r.kind as ProposalKind;
    if (!undoable(kind)) return { ...r, undoNote: UNDO_NOTES[kind] ?? null };
    const its = ((doneItems ?? []) as Array<UndoItemRow & { proposal_id: string }>).filter((i) => i.proposal_id === r.id);
    const cands = undoCandidates(its, now, kind);
    const undone = its.filter((i) => i.action?.undoneAt && !i.action?.undoSkipped).length;
    const lastAt = its.map((i) => i.executed_at).filter((x): x is string => !!x).sort().pop() ?? null;
    return {
      ...r,
      undo: cands.length ? { count: cands.length, daysLeft: undoDaysLeft(cands.map((c) => c.executed_at).filter((x): x is string => !!x).sort()[0] ?? lastAt, now), items: cands.map((c) => ({ id: c.id, title: c.title, from: kind === "price_drops" ? Number(c.action.from) : null, to: kind === "price_drops" ? sentPrice(c.action) : null })) } : null,
      undone,
      undoneAt: undone ? its.map((i) => (typeof i.action?.undoneAt === "string" ? i.action.undoneAt : "")).filter(Boolean).sort().pop() : null,
    };
  });
  // A small picture per offer, so the list can be checked at a glance.
  const offerDrafts = [...new Set((items ?? []).filter((i) => offerPlans.has(String(i.proposal_id)) && i.draft_id).map((i) => String(i.draft_id)))].slice(0, 200);
  const { data: pics } = offerDrafts.length ? await db.from("drafts").select("id, thumbnail_url").eq("user_id", userId).in("id", offerDrafts) : { data: [] };
  const picOf = new Map((pics ?? []).map((d) => [String(d.id), (d.thumbnail_url as string | null) ?? null]));
  const { data: st } = await db.from("app_settings").select("price_drop_steps, auto_offers_percent").eq("user_id", userId).maybeSingle();
  const row = (st ?? null) as { price_drop_steps?: unknown; auto_offers_percent?: unknown } | null;
  return NextResponse.json({
    available: true,
    waiting,
    modes,
    settings: { ladder: parseSteps(row?.price_drop_steps) ?? null, offerPercent: typeof row?.auto_offers_percent === "number" ? row.auto_offers_percent : null },
    open: offersFirst(live.map((p) => ({ ...p, kind: p.kind as ProposalKind, items: (items ?? []).filter((i) => i.proposal_id === p.id).map((i) => (i.draft_id && picOf.has(String(i.draft_id)) ? { ...i, thumbnail: picOf.get(String(i.draft_id)) } : i)) }))),
    recent: recentOut,
  }, { headers: { "Cache-Control": "no-store" } });
}
