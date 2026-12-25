"use client";

// "List it or lot it" (Dec 2026): ask-first lot ideas. Nothing changes
// until the seller taps "Make lot"; "Keep separate" hides that idea on
// this device. Used on Drafts (ideas from the server) and on the batch
// results screen (ideas from the batch's own items).
import { useState } from "react";
import { Layers, Loader2, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { lotPrice } from "@/lib/lots";

export interface LotIdeaItem { id: string; title: string | null; price: number | null; thumbnail: string | null; sku?: string | null }
export interface LotIdeaView { key: string; label: string; items: LotIdeaItem[] }

const DISMISSED_KEY = "listflow.lotIdeas.dismissed";

function readDismissed(): Set<string> {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(DISMISSED_KEY) : null;
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(-200) : []);
  } catch {
    return new Set();
  }
}
function saveDismissed(s: Set<string>) {
  try { window.localStorage.setItem(DISMISSED_KEY, JSON.stringify([...s].slice(-200))); } catch { /* private mode */ }
}

/** True when the seller tapped "Keep separate" on this idea (this device). */
export function isLotIdeaDismissed(key: string): boolean {
  return readDismissed().has(key);
}

export async function makeLotRequest(draftIds: string[]): Promise<{ id: string; title: string; pieces: number }> {
  return apiFetch<{ id: string; title: string; pieces: number }>("/api/lots", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ draftIds }),
  });
}

export default function LotIdeasCard({ ideas, under, onMade, onDismiss, compact }: {
  ideas: LotIdeaView[];
  under: number;
  /** Called after a lot is made (lot draft id + the piece ids it took). */
  onMade: (lot: { id: string; title: string }, pieceIds: string[]) => void;
  /** Called after "Keep separate" (so a screen holding these items can let them go). */
  onDismiss?: (key: string) => void;
  compact?: boolean;
}) {
  const [dismissed, setDismissed] = useState<Set<string>>(() => readDismissed());
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const shown = ideas.filter((i) => !dismissed.has(i.key));
  if (!shown.length || under <= 0) return null;

  async function make(idea: LotIdeaView) {
    setBusy(idea.key);
    setErr(null);
    try {
      const ids = idea.items.map((x) => x.id);
      const r = await makeLotRequest(ids);
      onMade({ id: r.id, title: r.title }, ids);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  function keepSeparate(key: string) {
    const next = new Set(dismissed);
    next.add(key);
    setDismissed(next);
    saveDismissed(next);
    onDismiss?.(key);
  }

  return (
    <section className={`card p-3 ${compact ? "" : "mb-4"}`} data-testid="lot-ideas">
      <div className="flex items-center gap-2">
        <Layers className="w-4 h-4" style={{ color: "var(--accent-text)" }} />
        <p className="text-sm font-semibold">Lot ideas</p>
      </div>
      <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
        These items are each priced under {formatMoney(under)}. Cheap items often sell faster, and cost you less to ship, as one lot. Every piece keeps its own SKU (private, never in the title or description). Nothing changes until you tap Make lot.
      </p>
      {err && <p className="text-xs mt-2" style={{ color: "var(--danger)" }} role="alert">{err}</p>}
      <ul className="mt-2 flex flex-col gap-2">
        {shown.map((idea) => {
          const sum = idea.items.reduce((a, x) => a + (x.price ?? 0), 0);
          const est = lotPrice(idea.items.map((x) => ({ id: x.id, suggested_price: x.price }))).price;
          return (
            <li key={idea.key} className="rounded-xl p-2" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} data-testid="lot-idea">
              <div className="flex items-center gap-1 overflow-x-auto">
                {idea.items.slice(0, 8).map((x) =>
                  x.thumbnail ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={x.id} src={x.thumbnail} alt={x.title ?? "Item"} className="w-10 h-10 rounded-md object-cover flex-none" loading="lazy" />
                  ) : (
                    <div key={x.id} className="w-10 h-10 rounded-md flex-none" style={{ background: "var(--bg-page)" }} />
                  ),
                )}
                {idea.items.length > 8 && <span className="text-xs px-1" style={{ color: "var(--text-secondary)" }}>+{idea.items.length - 8}</span>}
              </div>
              <p className="text-sm mt-1.5 font-medium">{idea.label}</p>
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Alone: {formatMoney(sum)} total{est ? ` · As a lot: about ${formatMoney(est)} (one sale, one label)` : ""}
                {idea.items.some((x) => x.sku) ? ` · SKUs ${idea.items.map((x) => x.sku).filter(Boolean).join(", ")}` : ""}
              </p>
              <div className="flex gap-2 mt-2">
                <button type="button" className="btn btn-primary flex-1 min-h-[44px]" disabled={!!busy} onClick={() => void make(idea)}>
                  {busy === idea.key ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />} Make lot
                </button>
                <button type="button" className="btn flex-1 min-h-[44px]" disabled={!!busy} onClick={() => keepSeparate(idea.key)}>
                  <X className="w-4 h-4" /> Keep separate
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
