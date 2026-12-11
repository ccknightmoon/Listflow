"use client";
// Round 5 #9: old cheap items still live on eBay, same kind + size, offered
// as a lot. Ask-first: nothing happens until the seller taps. The tap ends
// each piece's listing on eBay (confirmed), then makes one lot draft the
// seller reviews and lists. Hidden when there are no ideas.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Layers, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { confirmAction } from "@/lib/confirm";
import { formatMoney } from "@/lib/format";
import { LIVE_LOT_MIN_DAYS } from "@/lib/lots";

interface Idea { key: string; label: string; items: Array<{ id: string; title: string | null; price: number | null }> }

export default function LiveLotIdeas() {
  const router = useRouter();
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [under, setUnder] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    apiFetch<{ under: number; ideas: Idea[] }>("/api/lots/ideas?live=1")
      .then((r) => { if (alive) { setIdeas(r.ideas ?? []); setUnder(r.under ?? 0); } })
      .catch(() => { /* optional */ });
    return () => { alive = false; };
  }, []);

  if (!ideas.length) return null;

  async function makeLot(idea: Idea) {
    const total = idea.items.reduce((s, x) => s + (x.price ?? 0), 0);
    const ok = await confirmAction({
      title: `End ${idea.items.length} listings and make a lot?`,
      message: `These ${idea.items.length} items (${formatMoney(total)} asking in all) have sat ${LIVE_LOT_MIN_DAYS}+ days. Their eBay listings end now, then one lot draft is made for you to check and list. Nothing else changes.`,
      confirmLabel: "End and make lot",
    });
    if (!ok) return;
    setBusy(idea.key);
    setNote(null);
    const ended: string[] = [];
    for (const it of idea.items) {
      try {
        await apiFetch("/api/ebay/delist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draftId: it.id }) });
        ended.push(it.id);
      } catch { /* left live; told below */ }
    }
    if (ended.length < 2) {
      setBusy(null);
      setNote(ended.length ? "Only 1 listing ended, so no lot was made. It's back in Drafts." : "eBay didn't end these listings. Nothing changed.");
      return;
    }
    try {
      const r = await apiFetch<{ id: string }>("/api/lots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ draftIds: ended }) });
      router.push(`/drafts/${r.id}`);
    } catch (e) {
      setBusy(null);
      setNote(`The listings ended, but the lot wasn't made (${(e as Error).message}). They're in Drafts.`);
    }
  }

  return (
    <div className="card p-4 mb-4" data-testid="live-lot-ideas">
      <p className="font-semibold flex items-center gap-2"><Layers className="w-4 h-4" /> Sell these together?</p>
      <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
        Items under {formatMoney(under)} that have sat {LIVE_LOT_MIN_DAYS}+ days. One lot often sells when singles don&apos;t, and you ship once.
      </p>
      {ideas.slice(0, 3).map((idea) => (
        <div key={idea.key} className="mt-3">
          <p className="text-sm font-medium">{idea.label}</p>
          <p className="text-xs truncate" style={{ color: "var(--text-tertiary)" }}>{idea.items.map((x) => x.title ?? "Item").join(" · ")}</p>
          <button type="button" className="btn w-full min-h-[44px] mt-2" disabled={!!busy} onClick={() => makeLot(idea)}>
            {busy === idea.key ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />} End {idea.items.length} and make a lot
          </button>
        </div>
      ))}
      {note && <p className="text-xs mt-2" role="status" style={{ color: "var(--warning, #b45309)" }}>{note}</p>}
    </div>
  );
}
