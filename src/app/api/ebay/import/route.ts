import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { requireEbayConnection } from "@/lib/ebay-connection";
import { ebayContext } from "@/lib/ebay-request-context";
import { importStatusView, markImportsSeen, readImportSettings, runImportStep, setAutoImport, DISABLED_STATUS } from "@/lib/ebay-auto-import";

export const runtime = "nodejs";
export const maxDuration = 60;

// Automatic import of listings made in the eBay app (src/lib/ebay-auto-import.ts).
// Read-only on eBay; writes only Listflow's own rows.
//   GET                         status (no eBay call)
//   POST {action:"step"}        import the next batch (the first big import loops on this)
//   POST {action:"retry"}       try the failed ones again
//   POST {action:"seen"}        close the "N new listings imported" note
//   POST {action:"set", enabled} Settings switch
const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const s = await readImportSettings(auth.supabase, auth.user.id);
  return NextResponse.json({ status: s.available ? importStatusView(s.state, s.enabled) : { ...DISABLED_STATUS, available: false } }, { headers: noStore });
}

export async function POST(req: NextRequest) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const userId = auth.user.id;
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; enabled?: unknown };
  const action = typeof body.action === "string" ? body.action : "step";

  if (action === "set") {
    if (typeof body.enabled !== "boolean") return NextResponse.json({ error: "enabled must be true or false" }, { status: 400 });
    const r = await setAutoImport(auth.supabase, userId, body.enabled);
    if (!r.ok) return NextResponse.json({ error: "Couldn't save (database update pending?)." }, { status: 500 });
    const s = await readImportSettings(auth.supabase, userId);
    return NextResponse.json({ status: importStatusView(s.state, s.enabled, s.available) }, { headers: noStore });
  }
  if (action === "seen") {
    const st = await markImportsSeen(auth.supabase, userId);
    const s = await readImportSettings(auth.supabase, userId);
    return NextResponse.json({ status: st ? importStatusView(st, s.enabled) : { ...DISABLED_STATUS, available: false } }, { headers: noStore });
  }
  if (action !== "step" && action !== "retry") return NextResponse.json({ error: "Unknown action" }, { status: 400 });

  const connection = await requireEbayConnection(auth).catch(() => null);
  if (!connection) return NextResponse.json({ connected: false }, { headers: noStore });
  try {
    const r = await ebayContext.run(connection, () => runImportStep(auth.supabase, userId, { retry: action === "retry", full: action === "retry" }));
    return NextResponse.json({ connected: true, ...r }, { headers: noStore });
  } catch (err) {
    return NextResponse.json({ connected: true, error: (err as Error).message }, { status: 200, headers: noStore });
  }
}
