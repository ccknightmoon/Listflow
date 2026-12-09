"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import Sheet from "@/components/Sheet";
import { apiFetch } from "@/lib/api";
import { SOLD_ELSEWHERE_LABEL, SOLD_ELSEWHERE_PLACES, type SoldElsewherePlace } from "@/lib/sold-elsewhere";

export interface SoldElsewhereTarget { listingId: string; draftId?: string | null; title: string; price: number | null }

/**
 * Plan item 24: "It sold on another site". Ends the eBay listing at once so
 * it can't sell twice, and records where and for how much.
 */
export default function SoldElsewhereSheet({ item, onClose, onDone }: { item: SoldElsewhereTarget | null; onClose: () => void; onDone: (listingId: string) => void }) {
  const [place, setPlace] = useState<SoldElsewherePlace | null>(null);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (item) { setPlace(null); setPrice(""); setError(null); }
  }, [item]);

  async function save() {
    if (!item || !place || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/listings/sold-elsewhere", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ listingId: item.listingId, draftId: item.draftId ?? null, place, price: price.trim() === "" ? null : Number(price) }),
      });
      onDone(item.listingId);
    } catch (e) {
      setError((e as { data?: { error?: string } }).data?.error || (e as Error).message || "Couldn't reach eBay. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet
      open={!!item}
      onClose={() => { if (!busy) onClose(); }}
      title="Sold on another site"
      footer={
        <button type="button" className="btn btn-primary w-full min-h-[48px]" disabled={!place || busy} onClick={() => void save()}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} End on eBay and mark sold
        </button>
      }
    >
      {item && (
        <div className="flex flex-col gap-3" data-testid="sold-elsewhere">
          <p className="text-sm font-medium truncate">{item.title}</p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>The eBay listing ends right away so nobody can buy it twice.</p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Where did it sell?">
            {SOLD_ELSEWHERE_PLACES.map((p) => (
              <button
                key={p}
                type="button"
                role="radio"
                aria-checked={place === p}
                onClick={() => setPlace(p)}
                className="min-h-[44px] rounded-xl text-sm font-semibold"
                style={{ background: place === p ? "var(--accent)" : "var(--glass)", color: place === p ? "#fff" : "var(--text-primary)", border: "1px solid var(--glass-line)" }}
              >
                {SOLD_ELSEWHERE_LABEL[p]}
              </button>
            ))}
          </div>
          <label htmlFor="sold-elsewhere-price" className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>Sold for (optional, for your books)</label>
          <input
            id="sold-elsewhere-price"
            className="input text-base"
            inputMode="decimal"
            placeholder={item.price != null ? item.price.toFixed(2) : "0.00"}
            value={price}
            onChange={(e) => setPrice(e.target.value.replace(/[^0-9.]/g, ""))}
          />
          {error && <p className="text-xs" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
        </div>
      )}
    </Sheet>
  );
}
