"use client";

// Business → Aging & prices → "Listing fees" (advisor idea 1).
// Shows whether live listings go past the Store plan's free listings, and
// the oldest items nobody looks at. Nothing changes on eBay until the seller
// taps End on an item (confirmed first). Lotting is suggested, not done here.
import { useEffect, useState } from "react";
import Link from "next/link";
import { confirmAction } from "@/lib/confirm";
import { STORE_PLANS, type StorePlan } from "@/lib/listing-fees";
import type { ListingFeesBody } from "@/app/api/business/listing-fees/route";

const usd = (x: number) => `$${x.toFixed(2)}`;
const PLAN_ORDER: StorePlan[] = ["none", "starter", "basic", "premium", "anchor", "enterprise"];

export function FeesView({ d, onPickPlan, onEnd, ending, ended }: {
  d: ListingFeesBody;
  onPickPlan: (p: StorePlan | null) => void;
  onEnd: (c: ListingFeesBody["candidates"][number]) => void;
  ending: string | null;
  ended: Set<string>;
}) {
  const [all, setAll] = useState(false);
  const e = d.estimate;
  const left = d.candidates.filter((c) => !ended.has(c.listingId));
  const list = all ? left : left.slice(0, 10);
  const trimSave = e && e.over > 0 ? Math.min(left.length, e.over) * e.feeEach : 0;
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="listing-fees">
      {e ? (
        <p className={e.verdict === "over" ? "font-medium" : ""} style={e.verdict === "over" ? { color: "var(--warning-text)" } : undefined}>{e.message}</p>
      ) : (
        <p>eBay didn&apos;t say which Store plan you have. Pick it below and Listflow will work out your listing fees.</p>
      )}
      {e && e.paidLast30 !== null && (
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>eBay charged {usd(e.paidLast30)} in listing fees in the last 30 days.</p>
      )}
      <label className="flex items-center gap-2 text-xs" style={{ color: "var(--text-secondary)" }}>
        Store plan
        <select className="input text-base py-1" value={d.planSource === "seller" && e ? e.plan : ""} onChange={(ev) => onPickPlan(ev.target.value ? (ev.target.value as StorePlan) : null)}>
          <option value="">{d.detectedPlan ? `From eBay (${STORE_PLANS[d.detectedPlan].label})` : "Not known yet"}</option>
          {PLAN_ORDER.map((p) => <option key={p} value={p}>{STORE_PLANS[p].label} ({STORE_PLANS[p].freePerMonth.toLocaleString("en-US")} free)</option>)}
        </select>
      </label>
      {left.length > 0 && (
        <div className="flex flex-col gap-2">
          <p>
            {left.length} listing{left.length === 1 ? "" : "s"} {left.length === 1 ? "has" : "have"} been up 6+ months with no watchers{d.views ? " and almost no views" : ""}.
            {trimSave > 0 ? ` Ending them would save about ${usd(trimSave)} a month.` : ""} You can also put cheap ones into a lot from <Link href="/drafts" className="underline">Drafts</Link> after ending them.
          </p>
          <ul className="flex flex-col gap-1">
            {list.map((c) => (
              <li key={c.listingId} className="card p-2 flex items-center gap-2">
                <span className="flex-1 min-w-0">
                  <span className="block truncate">{c.title}</span>
                  <span className="block text-xs" style={{ color: "var(--text-secondary)" }}>{usd(c.price)} · {c.reason}</span>
                </span>
                <button type="button" className="btn text-xs px-3 py-2" disabled={ending === c.listingId} onClick={() => onEnd(c)}>{ending === c.listingId ? "Ending…" : "End"}</button>
              </li>
            ))}
          </ul>
          {left.length > 10 && <button type="button" className="btn text-xs self-start px-3 py-1" onClick={() => setAll((x) => !x)}>{all ? "Show fewer" : `Show all ${left.length}`}</button>}
        </div>
      )}
      {d.note && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{d.note}</p>}
    </div>
  );
}

export default function ListingFeesPanel() {
  const [d, setD] = useState<ListingFeesBody | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const [ended, setEnded] = useState<Set<string>>(new Set());

  const load = () =>
    fetch("/api/business/listing-fees")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!r.ok || !j || !Array.isArray(j.candidates)) { setErr((j && typeof j.error === "string" && j.error) || "Couldn't check listing fees."); return; }
        setErr(null);
        setD(j);
      })
      .catch(() => setErr("Couldn't check listing fees. Check your connection."));

  useEffect(() => {
    let live = true;
    fetch("/api/business/listing-fees")
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!live) return;
        if (!r.ok || !j || !Array.isArray(j.candidates)) { setErr((j && typeof j.error === "string" && j.error) || "Couldn't check listing fees."); return; }
        setD(j);
      })
      .catch(() => { if (live) setErr("Couldn't check listing fees. Check your connection."); });
    return () => { live = false; };
  }, []);

  async function pickPlan(p: StorePlan | null) {
    const r = await fetch("/api/settings/speed", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ storePlan: p }) }).catch(() => null);
    if (!r || !r.ok) { setErr("Couldn't save the plan. Try again."); return; }
    await load();
  }

  async function end(c: ListingFeesBody["candidates"][number]) {
    if (!(await confirmAction({ title: "End this listing?", message: `"${c.title}" will be removed from eBay. You can relist it later from Inventory → Ended.`, confirmLabel: "End listing", destructive: true }))) return;
    setEnding(c.listingId);
    try {
      const r = await fetch("/api/ebay/delist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c.draftId ? { draftId: c.draftId } : { listingId: c.listingId }) });
      const j = await r.json().catch(() => null);
      if (!r.ok || (j && j.error)) { setErr((j && j.error) || "Couldn't end the listing."); return; }
      setEnded((s) => new Set(s).add(c.listingId));
      window.dispatchEvent(new Event("listflow:counts-changed"));
    } catch {
      setErr("Couldn't end the listing. Check your connection.");
    } finally {
      setEnding(null);
    }
  }

  if (!d) return <p className="text-sm" role={err ? "alert" : undefined}>{err ?? "Checking listing fees…"}</p>;
  return (
    <div className="flex flex-col gap-2">
      {err && <p className="text-sm" role="alert">{err}</p>}
      <FeesView d={d} onPickPlan={pickPlan} onEnd={end} ending={ending} ended={ended} />
    </div>
  );
}
