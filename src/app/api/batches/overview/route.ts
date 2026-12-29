import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { loadBatchRows, sessionsSince } from "@/lib/batch-rows-server";
import { settleFinishedBatches } from "@/lib/finished-batches-server";

export const runtime = "nodejs";

// GET /api/batches/overview -> the Batches list, every number from what the
// drafts are now (src/lib/batch-rows.ts). One request for the whole list.
// Rows the seller removed come back with hidden: true (shown under "Removed").
export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  // Batches whose items are all on eBay by now are closed first (PR 82).
  await settleFinishedBatches(auth.supabase, auth.user.id, sessionsSince());
  try {
    const rows = await loadBatchRows(auth.supabase as never, auth.user.id);
    return NextResponse.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Never guess: a failed read would count every listed item as deleted.
    return NextResponse.json({ error: "Couldn't load your batches right now." }, { status: 500 });
  }
}
