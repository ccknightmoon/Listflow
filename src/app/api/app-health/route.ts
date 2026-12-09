import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { readSyncState } from "@/lib/ebay-auto-sync";
import { importStatusView, readImportSettings } from "@/lib/ebay-import-state";
import { recentEvents } from "@/lib/app-events";
import { lastSession, timingStats } from "@/lib/step-timing";
import { runSelfCheck, type IssueCode } from "@/lib/self-check";
import { plainEventMessage } from "@/lib/friendly-errors";

export const runtime = "nodejs";
export const maxDuration = 30;

// Settings -> App health.
//   GET                 last sync, import progress, a fresh read-only check,
//                       recent problems in plain English. No eBay call.
//   POST {fix: code}    apply the safe repair for one issue ("all" = every
//                       safe repair). Listflow's own data only; never eBay.
const noStore = { "Cache-Control": "no-store" };

export async function GET(req?: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  // Home's small alert: just "any problem?" -- last self-check + errors today. Cheap.
  if (req && new URL(req.url).searchParams.get("summary") === "1") {
    const [st, ev] = await Promise.all([
      auth.supabase.from("app_settings").select("self_check_state").eq("user_id", userId).maybeSingle(),
      recentEvents(auth.supabase, userId, 30),
    ]);
    const check = (st.data as { self_check_state?: { checkedAt?: string; issues?: Array<{ level?: string }> } } | null)?.self_check_state ?? null;
    const dayAgo = Date.now() - 86_400_000;
    const errorsToday = ev.events.filter((e) => e.level === "error" && Date.parse(e.created_at) > dayAgo);
    return NextResponse.json(
      { problems: (check?.issues ?? []).filter((i) => i.level === "error").length + errorsToday.length, latest: errorsToday[0]?.created_at ?? check?.checkedAt ?? null },
      { headers: noStore },
    );
  }
  const today = new Date().toISOString().slice(0, 10);
  const [sync, imp, check, events, timings, session, calls] = await Promise.all([
    readSyncState(auth.supabase, userId),
    readImportSettings(auth.supabase, userId),
    runSelfCheck(auth.supabase, userId, { repair: false, record: false, source: "server" }),
    recentEvents(auth.supabase, userId, 20),
    timingStats(auth.supabase, userId, 7),
    lastSession(auth.supabase, userId, 30),
    // Item 38: eBay calls today (UTC day; null = not set up yet).
    Promise.resolve(auth.supabase.from("ebay_call_counts").select("calls").eq("user_id", userId).eq("day", today))
      .then(({ data, error }) => (error ? null : (data ?? []).reduce((n, r) => n + ((r as { calls: number }).calls ?? 0), 0)))
      .catch(() => null),
  ]);
  return NextResponse.json(
    {
      sync: { lastRunAt: sync.state.lastRunAt, lastChangeAt: sync.state.lastChangeAt, lastError: sync.state.lastError, notInListflow: sync.state.unlinked.length, pendingEdits: sync.state.pendingEdits?.length ?? 0 },
      import: imp.available ? { ...importStatusView(imp.state, imp.enabled), importedTotal: imp.state.importedTotal, lastRunAt: imp.state.lastRunAt, lastError: imp.state.lastError } : null,
      check,
      timings,
      lastSession: session,
      ebayCallsToday: calls,
      events: { available: events.available, items: events.events.map((e) => ({ at: e.created_at, level: e.level, source: e.source, text: plainEventMessage(e.code, e.message) })) },
    },
    { headers: noStore },
  );
}

const FIXABLE: IssueCode[] = ["no_settings_row", "stale_unlinked", "listed_still_draft", "import_lease_stuck"];

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = (await req.json().catch(() => ({}))) as { fix?: unknown };
  const fix = typeof body.fix === "string" ? body.fix : "";
  if (fix !== "all" && !FIXABLE.includes(fix as IssueCode)) return NextResponse.json({ error: "Nothing to fix for that." }, { status: 400 });
  const r = await runSelfCheck(auth.supabase, auth.user.id, { repair: true, only: fix === "all" ? undefined : [fix as IssueCode], source: "server" });
  return NextResponse.json(r, { headers: noStore });
}
