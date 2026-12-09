"use client";

// Speed plan P1-6: one-time "add a Best Offer floor (80% of price) to live
// listings that don't have one". Preview first (nothing sent); applying
// needs Sel's confirm AND the server switch BULK_FLOOR_ENABLED=1.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { confirmAction } from "@/lib/confirm";
import { BULK_FLOOR_MAX_PER_CALL, type FloorPlanItem } from "@/lib/bulk-floor";

interface Preview { pct: number; live: boolean; count: number; skipped: number; items: FloorPlanItem[] }

export function BulkFloorPreview({ p }: { p: Preview }) {
  const sec = { color: "var(--text-secondary)" };
  if (!p.count) return <p className="text-xs" style={sec}>Every live listing already has a floor{p.skipped ? ` (${p.skipped} have no price a floor fits under)` : ""}.</p>;
  return (
    <div className="flex flex-col gap-1 text-xs" data-testid="bulk-floor-preview">
      <p><strong>{p.count}</strong> live listing{p.count === 1 ? "" : "s"} without a floor would get one at {p.pct}% of the price{p.skipped ? ` (${p.skipped} skipped: price too low)` : ""}. Title, price and photos aren&apos;t touched.</p>
      <ul className="flex flex-col gap-0.5 max-h-40 overflow-auto">
        {p.items.slice(0, 30).map((it) => (
          <li key={it.id} className="flex gap-2"><span className="flex-1 truncate">{it.sku ? `#${it.sku} ` : ""}{it.title}</span><span className="tabular-nums">${it.price.toFixed(2)} → floor ${it.floor.toFixed(2)}</span></li>
        ))}
      </ul>
      {p.count > 30 && <p style={sec}>…and {p.count - 30} more.</p>}
      {!p.live && <p style={sec}>Preview only: this is switched off for the whole app right now, so nothing changes on eBay.</p>}
    </div>
  );
}

export default function BulkFloorCard() {
  const [p, setP] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function preview() {
    setBusy(true); setMsg(null);
    try {
      const r = await fetch("/api/listings/bulk-floor");
      setP(await r.json());
    } catch { setMsg("Couldn't load the preview."); }
    setBusy(false);
  }
  async function apply() {
    if (!p) return;
    const ok = await confirmAction({ title: `Add floors to ${p.count} live listings?`, message: `Each gets a Best Offer floor at ${p.pct}% of its price (never under what you paid). Offers below it are declined by eBay. Nothing else on the listing changes.`, confirmLabel: "Add floors" });
    if (!ok) return;
    setBusy(true);
    let done = 0, failed = 0;
    const ids = p.items.map((i) => i.id);
    const queue = [...ids];
    while (queue.length) {
      const chunk = queue.splice(0, BULK_FLOOR_MAX_PER_CALL);
      const r = await fetch("/api/listings/bulk-floor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: chunk, confirm: true }) }).catch(() => null);
      const j = r ? await r.json().catch(() => null) : null;
      if (!r || !j) { setMsg("Connection lost — run it again to finish the rest."); break; }
      // Not reached before the server's time budget: send those again first.
      if (Array.isArray(j.rest) && j.rest.length) queue.unshift(...j.rest.filter((x: unknown): x is string => typeof x === "string" && chunk.includes(x)));
      done += j.done?.length ?? 0; failed += j.failed?.length ?? 0;
      setMsg(`Added ${done} of ${ids.length}${failed ? ` · ${failed} skipped` : ""}…`);
      if (j.locked || j.rateLimited || j.error) { setMsg(j.error ?? (j.rateLimited ? "eBay asked us to slow down — run it again in a minute to finish." : "Stopped.")); break; }
    }
    setBusy(false);
    setMsg((m) => (m && !m.endsWith("…") ? m : `Done: ${done} floor${done === 1 ? "" : "s"} added${failed ? `, ${failed} skipped` : ""}.`));
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="font-medium text-sm">Live listings without a floor</p>
      <div className="flex gap-2">
        <button type="button" className="btn text-xs py-1 px-2" disabled={busy} onClick={() => void preview()}>{busy && !p ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Preview</button>
        {p && p.count > 0 && p.live && <button type="button" className="btn btn-primary text-xs py-1 px-2" disabled={busy} onClick={() => void apply()}>Add floors to {p.count}</button>}
      </div>
      {p && <BulkFloorPreview p={p} />}
      {msg && <p className="text-xs">{msg}</p>}
    </div>
  );
}
