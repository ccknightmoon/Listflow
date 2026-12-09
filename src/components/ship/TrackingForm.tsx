"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { CARRIERS, guessCarrier, normalizeTracking, validTracking, type Carrier } from "@/lib/ship-tracking";

export interface TrackingTarget { listingId: string; transactionId: string; orderId?: string | null; title: string }

/** Paste or scan a tracking number; marks the order shipped on eBay (CompleteSale). */
export function TrackingForm({ order, onDone, onCancel }: { order: TrackingTarget; onDone: () => void; onCancel: () => void }) {
  const [tracking, setTracking] = useState("");
  const [carrier, setCarrier] = useState<Carrier | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const guessed = guessCarrier(tracking);
  const chosen = carrier || guessed || "";
  const ok = validTracking(tracking) && !!chosen;

  async function save() {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/ebay/ship/tracking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: order.listingId, transactionId: order.transactionId, orderId: order.orderId ?? null, tracking: normalizeTracking(tracking), carrier: chosen }),
      });
      onDone();
    } catch (e) {
      const data = (e as { data?: { error?: string } }).data;
      setError(data?.error || (e as Error).message || "eBay didn't take it. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const id = `trk-${order.listingId}-${order.transactionId}`;
  return (
    <div className="mt-2 flex flex-col gap-2" data-testid="tracking-form">
      <label htmlFor={id} className="text-[11px] font-semibold" style={{ color: "var(--text-secondary)" }}>Tracking number</label>
      <input
        id={id}
        className="input text-base"
        autoFocus
        autoComplete="off"
        autoCapitalize="characters"
        placeholder="Paste or scan"
        value={tracking}
        onChange={(e) => setTracking(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void save(); } }}
      />
      <div className="flex gap-1.5 flex-wrap" role="radiogroup" aria-label="Carrier">
        {CARRIERS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={chosen === c}
            onClick={() => setCarrier(c)}
            className="min-h-[40px] px-3 rounded-lg text-xs font-semibold"
            style={{ background: chosen === c ? "var(--accent)" : "var(--glass)", color: chosen === c ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}
          >
            {c}
          </button>
        ))}
      </div>
      {error && <p className="text-xs" style={{ color: "var(--danger)" }} role="alert">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary flex-1 min-h-[44px] text-sm" disabled={!ok || busy} onClick={() => void save()}>
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} Mark shipped on eBay
        </button>
        <button type="button" className="btn min-h-[44px] text-sm px-4" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </div>
  );
}
