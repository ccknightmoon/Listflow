"use client";
// A batch's items on the Batches screen, lowest SKU first (Dec 16): SKU,
// title, picture, and Listed (with the eBay link) / Scheduled / Sold / Ended /
// Draft. Listed items come back as they are on eBay right now.
import { useEffect, useLayoutEffect, useState } from "react";
import { loadSnapshot, saveSnapshot } from "@/lib/persisted-snapshot";
import Link from "next/link";
import { ExternalLink, Loader2 } from "lucide-react";
import type { BatchItem } from "@/lib/batch-items";

const STATUS_TEXT: Record<BatchItem["status"], string> = { listed: "Listed", scheduled: "Scheduled", sold: "Sold", ended: "Ended, not sold", draft: "Draft, not listed" };

// The last few opened batches' items, kept on the device for an instant paint.
const SNAP = "batch-items";
type Snap = Record<string, { items: BatchItem[]; gone: number; at: number }>;

export default function BatchItemsList({ batchId, sessionId, from }: { batchId?: string; sessionId?: string; from: string }) {
  const [items, setItems] = useState<BatchItem[] | null>(null);
  const [gone, setGone] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const q = batchId ? `batch=${batchId}` : `session=${sessionId}`;
  useLayoutEffect(() => {
    const hit = loadSnapshot<Snap>(SNAP)?.value?.[q];
    if (!hit || !Array.isArray(hit.items)) return;
    /* eslint-disable react-hooks/set-state-in-effect -- the device's saved copy before first paint */
    setItems(hit.items);
    setGone(hit.gone ?? 0);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [q]);
  useEffect(() => {
    let stop = false;
    fetch(`/api/batch-items?${q}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { items?: BatchItem[]; gone?: number; error?: string };
        if (stop) return;
        if (!r.ok) throw new Error(j.error || "Couldn't load this batch's items.");
        setItems(j.items ?? []);
        setGone(j.gone ?? 0);
        const prev = loadSnapshot<Snap>(SNAP)?.value ?? {};
        const keep = Object.entries(prev).filter(([k]) => k !== q).sort((a, b) => b[1].at - a[1].at).slice(0, 5);
        saveSnapshot<Snap>(SNAP, { ...Object.fromEntries(keep), [q]: { items: j.items ?? [], gone: j.gone ?? 0, at: Date.now() } }, null);
      })
      .catch((e) => { if (!stop) setError((e as Error).message || "Couldn't load this batch's items."); });
    return () => { stop = true; };
  }, [q]);
  if (error) return <div className="card p-4 text-sm" style={{ color: "var(--danger)" }}>{error}</div>;
  if (!items) return <Loader2 className="w-5 h-5 animate-spin" />;
  if (items.length === 0) return <div className="card p-4 text-sm">No items from this batch are left in Listflow.</div>;
  return (
    <div className="flex flex-col gap-2" data-testid="batch-items">
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>In SKU order{gone ? ` · ${gone} deleted` : ""}</p>
      <ul className="flex flex-col gap-2">
        {items.map((it) => (
          <li key={it.draftId} className="card p-3 flex gap-3 items-center">
            {it.thumbnail ? (
              // eslint-disable-next-line @next/next/no-img-element -- the seller's own picture, small
              <img src={it.thumbnail} alt="" loading="lazy" decoding="async" className="w-14 h-14 rounded-lg object-cover shrink-0" />
            ) : (
              <div className="w-14 h-14 rounded-lg shrink-0" style={{ background: "var(--glass)" }} />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold line-clamp-2">{it.title}</p>
              <p className="text-xs" style={{ color: it.status === "draft" ? "var(--warning-text)" : it.status === "ended" ? "var(--text-secondary)" : "var(--success)" }}>
                <span style={{ color: "var(--text-secondary)" }}>{it.sku ? `SKU ${it.sku}` : "No SKU"} · </span>
                {STATUS_TEXT[it.status] ?? "Draft, not listed"}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {it.url && <a href={it.url} target="_blank" rel="noreferrer" className="btn text-sm" aria-label="View on eBay"><ExternalLink className="w-3.5 h-3.5" /></a>}
              <Link href={`/drafts/${it.draftId}?from=${encodeURIComponent(from)}`} className="btn text-sm">Open</Link>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
