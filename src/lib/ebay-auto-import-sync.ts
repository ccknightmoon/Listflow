// Glue between the background sync pass (ebay-auto-sync.ts) and the
// automatic import (ebay-auto-import.ts). Server only; inside an eBay
// request context. Never throws: an import problem never breaks a sync.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SyncState } from "@/lib/ebay-auto-sync";
import { runImportStep, type ImportStatus } from "@/lib/ebay-auto-import";
import { logAppEvent } from "@/lib/app-events";

export interface AfterSync {
  syncState: SyncState;
  /** null = auto-import unavailable (migration 049 missing) -> the old "not in Listflow" alert. */
  status: ImportStatus | null;
  imported: number;
}

export async function importAfterSync(db: SupabaseClient, userId: string, syncState: SyncState, persisted: boolean, opts: { budgetMs?: number; now?: () => number } = {}): Promise<AfterSync> {
  try {
    const step = await runImportStep(db, userId, {
      budgetMs: opts.budgetMs,
      now: opts.now,
      // What the sync pass saw go live without a Listflow item.
      candidates: syncState.unlinked.map((u) => ({ listingId: u.listingId, title: u.title, seenAt: u.seenAt })),
    });
    if (!step.status.available) return { syncState, status: null, imported: 0 };
    if (!step.importedIds.length) return { syncState, status: step.status, imported: 0 };
    const done = new Set(step.importedIds);
    const next: SyncState = { ...syncState, unlinked: syncState.unlinked.filter((u) => !done.has(u.listingId)) };
    if (persisted) await db.from("app_settings").update({ ebay_sync_state: next }).eq("user_id", userId);
    return { syncState: next, status: step.status, imported: step.created + step.linked };
  } catch (e) {
    // Used to vanish silently (looked like "import unavailable"). Now it's
    // in Settings -> App health and the server log.
    await logAppEvent(db, userId, { source: "server", level: "error", code: "import.crashed", message: `Importing eBay listings stopped with an error: ${(e as Error)?.message ?? e}` });
    return { syncState, status: null, imported: 0 };
  }
}
