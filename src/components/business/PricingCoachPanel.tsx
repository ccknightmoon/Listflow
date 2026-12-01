"use client";

// Business → Pricing coach (release/v3): items priced well above what you've
// sold similar ones for. Nothing changes until you tap Adjust (the same price
// update as editing it by hand); Dismiss hides it on this device.
import { useEffect, useState } from "react";
import type { CoachFlag } from "@/lib/pricing-coach";
import { confirmAction } from "@/lib/confirm";

export function CoachList({ flags, onAdjust, onDismiss, busyId }: { flags: CoachFlag[]; onAdjust: (f: CoachFlag) => void; onDismiss: (f: CoachFlag) => void; busyId: string | null }) {
  if (!flags.length) return <p className="text-sm" style={{ color: "var(--text-secondary)" }}>Nothing stands out: your prices are in line with what you&apos;ve sold.</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="coach-list">
      {flags.map((f) => (
        <li key={f.listingId} className="card p-3 text-sm">
          <p className="font-medium truncate">{f.title}</p>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{f.reason}</p>
          <div className="flex items-center gap-2 mt-2">
            <span>${f.price.toFixed(2)} → <strong>${f.suggested.toFixed(2)}</strong></span>
            <button type="button" className="btn btn-primary text-xs px-3 py-1" disabled={busyId === f.listingId} onClick={() => onAdjust(f)}>Adjust</button>
            <button type="button" className="btn text-xs px-3 py-1" onClick={() => onDismiss(f)}>Dismiss</button>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function PricingCoachPanel() {
  const [flags, setFlags] = useState<CoachFlag[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/pricing/coach")
      .then((r) => r.json())
      .then((j) => {
        let hidden: string[] = [];
        try { hidden = JSON.parse(localStorage.getItem("lf-coach-dismissed") ?? "[]"); } catch { /* none */ }
        setFlags((j.flags ?? []).filter((f: CoachFlag) => !hidden.includes(`${f.listingId}:${f.price}`)));
        if (j.reason || j.warning) setNote(j.reason ?? j.warning);
      })
      .catch(() => setNote("Couldn't load the pricing coach."));
  }, []);
  const dismiss = (f: CoachFlag) => {
    try {
      const hidden = JSON.parse(localStorage.getItem("lf-coach-dismissed") ?? "[]") as string[];
      localStorage.setItem("lf-coach-dismissed", JSON.stringify([...hidden, `${f.listingId}:${f.price}`].slice(-500)));
    } catch { /* private mode */ }
    setFlags((x) => (x ?? []).filter((y) => y.listingId !== f.listingId));
  };
  const adjust = async (f: CoachFlag) => {
    if (!(await confirmAction({ title: `Change the price to $${f.suggested.toFixed(2)} on eBay?`, message: `${f.title} — now $${f.price.toFixed(2)}.`, confirmLabel: "Change price" }))) return;
    setBusyId(f.listingId);
    try {
      const res = await fetch("/api/ebay/update-price", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingId: f.listingId, price: f.suggested.toFixed(2), draftId: f.draftId }) });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok || data.error) setNote(data.error ?? "eBay didn't accept the price.");
      else {
        setNote(`Done: ${f.title} is now $${f.suggested.toFixed(2)}.`);
        setFlags((x) => (x ?? []).filter((y) => y.listingId !== f.listingId));
      }
    } finally {
      setBusyId(null);
    }
  };
  return (
    <section className="flex flex-col gap-3">
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Live items priced well above what you&apos;ve sold similar ones for (same brand and type). Nothing changes unless you tap Adjust; suggestions never go under an item&apos;s offer floor or cost.</p>
      {note && <p className="text-xs">{note}</p>}
      {flags === null ? <p className="text-sm">Checking your prices…</p> : <CoachList flags={flags} onAdjust={adjust} onDismiss={dismiss} busyId={busyId} />}
    </section>
  );
}
