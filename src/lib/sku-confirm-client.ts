// Browser side of "this SKU is already on a live eBay listing" (Sel).
// Asks the server, and when another live listing has the SKU, shows the
// app's confirm sheet: "Use it anyway" or "Change the SKU".
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import { normSku } from "@/lib/sku-live-core";

export type SkuAnswer = "ok" | "accepted" | "change";

interface CheckReply { status?: string; title?: string; message?: string; holder?: { draftId?: string; ebaySku?: string } }

/** Remembered "use it anyway" answers on this page: draftId|sku. */
const accepted = new Set<string>();
const key = (draftId: string | null | undefined, sku: string) => `${draftId ?? "-"}|${normSku(sku)}`;

export function markSkuAccepted(draftId: string | null | undefined, sku: string) {
  accepted.add(key(draftId, sku));
}

/**
 * "ok" = nothing else live has it (or the check couldn't run: listing
 * checks again on the server); "accepted" = the seller chose to use it
 * anyway; "change" = the seller wants to type another number.
 */
export async function confirmSkuIfLive(sku: string | null | undefined, draftId?: string | null): Promise<SkuAnswer> {
  const s = (sku ?? "").trim();
  if (!s) return "ok";
  if (accepted.has(key(draftId, s))) return "accepted";
  let r: CheckReply;
  try {
    const q = new URLSearchParams({ sku: s, ...(draftId ? { draftId } : {}) });
    r = await apiFetch<CheckReply>(`/api/sku/check?${q}`, { timeoutMs: 6000 });
  } catch {
    return "ok";
  }
  if (r.status !== "live") return "ok";
  const yes = await confirmAction({
    title: r.title ?? `SKU ${s} is already on a live eBay listing`,
    message: r.message,
    confirmLabel: r.holder?.ebaySku ? `Use ${s} here` : `Use ${s} anyway`,
    cancelLabel: "Change the SKU",
  });
  if (!yes) return "change";
  markSkuAccepted(draftId, s);
  if (r.holder?.ebaySku && r.holder.draftId) {
    // Best effort: the seller's yes stands even if this doesn't get through.
    await apiFetch("/api/sku/check", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sku: s, holderDraftId: r.holder.draftId }), timeoutMs: 15_000,
    }).catch(() => {});
  }
  return "accepted";
}
