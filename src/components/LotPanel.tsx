"use client";

// Draft editor: a lot shows its pieces (SKU + bin, private) and can be
// split back into single drafts before it's listed; a piece of a lot
// points to its lot.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Layers, Loader2, Scissors } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";

interface Piece { id: string; title: string | null; sku: string | null; bin: string | null; thumbnail: string | null; price: number | null }

export default function LotPanel({ draftId, lotCount, lotParentId, listed }: {
  draftId: string;
  /** Pieces in this draft when it's a lot (0 = not a lot). */
  lotCount: number;
  lotParentId: string | null;
  listed: boolean;
}) {
  const router = useRouter();
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [justMade, setJustMade] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setJustMade(new URLSearchParams(window.location.search).get("lot") === "new"), 0);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!lotCount) return;
    let alive = true;
    apiFetch<{ pieces: Piece[] }>(`/api/lots/${draftId}`)
      .then((r) => { if (alive) setPieces(r.pieces ?? []); })
      .catch(() => { if (alive) setPieces([]); });
    return () => { alive = false; };
  }, [draftId, lotCount]);

  if (lotParentId) {
    return (
      <div className="card p-3 mb-3 text-sm" data-testid="in-lot-note" style={{ background: "var(--accent-tint)" }}>
        <p className="font-semibold flex items-center gap-1.5"><Layers className="w-4 h-4" /> This item is part of a lot</p>
        <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>It sells with the lot, not on its own.</p>
        <Link href={`/drafts/${lotParentId}`} className="btn mt-2 min-h-[44px] w-full">Open the lot</Link>
      </div>
    );
  }
  if (!lotCount) return null;

  async function split() {
    if (!(await confirmAction({ title: "Split this lot?", message: "Every piece goes back to Drafts as its own item, with its own photos and SKU. The lot draft is removed.", confirmLabel: "Split lot" }))) return;
    setBusy(true);
    setErr(null);
    try {
      await apiFetch(`/api/lots/${draftId}/split`, { method: "POST" });
      router.push("/inventory?status=draft");
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card p-3 mb-3" data-testid="lot-panel">
      <p className="text-sm font-semibold flex items-center gap-1.5"><Layers className="w-4 h-4" style={{ color: "var(--accent-text)" }} /> Lot of {lotCount}</p>
      {justMade && (
        <p className="text-xs mt-1" style={{ color: "var(--success)" }} role="status">Lot made. Check the title, price and photos, then list it like any draft.</p>
      )}
      <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
        The SKUs below go in eBay&apos;s private SKU field only. Buyers see each piece in the photos and a &quot;What&apos;s included&quot; list in the description. Tip: one photo of all pieces together helps buyers.
      </p>
      {pieces === null ? (
        <p className="text-xs mt-2 flex items-center gap-1" style={{ color: "var(--text-secondary)" }}><Loader2 className="w-3 h-3 animate-spin" /> Loading pieces…</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-1.5">
          {pieces.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-xs" data-testid="lot-piece">
              {p.thumbnail ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.thumbnail} alt="" className="w-9 h-9 rounded object-cover flex-none" loading="lazy" />
              ) : <div className="w-9 h-9 rounded flex-none" style={{ background: "var(--bg-page)" }} />}
              <span className="flex-1 min-w-0 truncate">{p.title ?? "Item"}</span>
              <span className="font-mono flex-none">{p.sku ? `SKU ${p.sku}` : "No SKU"}{p.bin ? ` → ${p.bin}` : ""}</span>
              {p.price != null && <span className="flex-none" style={{ color: "var(--text-secondary)" }}>{formatMoney(p.price)}</span>}
            </li>
          ))}
        </ul>
      )}
      {err && <p className="text-xs mt-2" style={{ color: "var(--danger)" }} role="alert">{err}</p>}
      {!listed && (
        <button type="button" className="btn mt-3 w-full min-h-[44px]" onClick={() => void split()} disabled={busy} data-testid="split-lot">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Scissors className="w-4 h-4" />} Split back into single items
        </button>
      )}
    </div>
  );
}
