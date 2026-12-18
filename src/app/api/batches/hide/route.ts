import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { hideKeysFor } from "@/lib/batch-rows";
import { loadBatchRows } from "@/lib/batch-rows-server";
import { trashDrafts } from "@/lib/draft-trash";
import { serviceDb } from "@/lib/jobs/supabase-store";

export const runtime = "nodejs";

// Take batches off the Batches list (POST) or put them back (DELETE).
// Body: { keys: string[] (row keys), trashDrafts?: boolean }.
// Removing never touches eBay or listed items. With trashDrafts the batch's
// drafts that aren't on eBay yet go to the trash (restorable for 7 days),
// re-read on the server: a draft listed since the screen loaded is kept.
const MAX = 50;

function readKeys(body: unknown): string[] | null {
  const keys = (body as { keys?: unknown })?.keys;
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > MAX) return null;
  const ok = keys.filter((k): k is string => typeof k === "string" && /^[bsr]:[\w-]{1,76}$/.test(k));
  return ok.length === keys.length ? [...new Set(ok)] : null;
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const body = await req.json().catch(() => null);
  const keys = readKeys(body);
  if (!keys) return NextResponse.json({ error: "Pick the batches to remove." }, { status: 400 });
  const userId = auth.user.id;
  let rows;
  try {
    rows = await loadBatchRows(auth.supabase as never, userId);
  } catch {
    return NextResponse.json({ error: "Couldn't load your batches right now. Nothing was removed." }, { status: 500 });
  }
  const picked = rows.filter((r) => keys.includes(r.key));
  if (picked.length === 0) return NextResponse.json({ error: "Those batches aren't on the list any more." }, { status: 404 });
  const busy = picked.filter((r) => r.running || r.listing > 0);
  if (busy.length) return NextResponse.json({ error: "A batch you picked is still working. Wait for it to finish, then remove it." }, { status: 409 });

  // Drafts first: if the trash step fails, nothing is hidden.
  let trashed: string[] = [];
  if ((body as { trashDrafts?: unknown }).trashDrafts === true) {
    const ids = [...new Set(picked.flatMap((r) => r.openDraftIds))];
    if (ids.length) {
      try {
        const r = await trashDrafts(auth.supabase as never, process.env.SUPABASE_SERVICE_ROLE_KEY ? serviceDb() : (auth.supabase as never), userId, ids, process.env.NEXT_PUBLIC_SUPABASE_URL!);
        trashed = r.trashed;
      } catch {
        return NextResponse.json({ error: "Couldn't move the drafts to the trash. Nothing was removed." }, { status: 500 });
      }
    }
  }

  const save = [...new Set(picked.flatMap((r) => hideKeysFor(r)))].map((key) => ({ user_id: userId, key }));
  const { error } = await auth.supabase.from("batch_hidden").upsert(save, { onConflict: "user_id,key", ignoreDuplicates: true });
  if (error) return NextResponse.json({ error: "Couldn't remove the batches right now.", trashed }, { status: 500 });
  return NextResponse.json({ removed: picked.map((r) => r.key), trashed });
}

export async function DELETE(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const keys = readKeys(await req.json().catch(() => null));
  if (!keys) return NextResponse.json({ error: "Pick the batches to put back." }, { status: 400 });
  const userId = auth.user.id;
  // Every key the row was saved under (rebuilt from the current list).
  let all = new Set(keys);
  try {
    const rows = await loadBatchRows(auth.supabase as never, userId);
    for (const r of rows) if (keys.includes(r.key)) all = new Set([...all, ...hideKeysFor(r)]);
  } catch { /* fall back to the keys given */ }
  const { error } = await auth.supabase.from("batch_hidden").delete().eq("user_id", userId).in("key", [...all]);
  if (error) return NextResponse.json({ error: "Couldn't put the batches back right now." }, { status: 500 });
  return NextResponse.json({ restored: keys });
}
