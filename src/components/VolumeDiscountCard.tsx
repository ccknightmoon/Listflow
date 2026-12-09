"use client";

// Settings → Automation → "Multi-buy discount" (review item 21): eBay's own
// store-wide "Buy 2, save 10% · Buy 3, save 15%". Created only when the
// seller taps the button; runs 90 days, then can be made again.
import { useEffect, useState } from "react";
import { confirmAction } from "@/lib/confirm";

interface Status { recommended: number[]; canMarketing: boolean; active: { tiers: number[]; endDate: string } | null }

export default function VolumeDiscountCard() {
  const [s, setS] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const load = () => fetch("/api/automation/volume-discount").then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => setS(null));
  useEffect(() => { void load(); }, []);
  if (!s) return null;
  const tiers = s.active?.tiers.length ? s.active.tiers : s.recommended;
  const label = tiers.map((p, i) => `Buy ${i + 2}, save ${p}%`).join(" · ");
  const create = async () => {
    if (!(await confirmAction({ title: "Turn on the multi-buy discount on eBay?", message: `${label}, on every listing in your store, for 90 days. Buyers see it on each listing. You can end it any time in Seller Hub → Marketing → Discounts.`, confirmLabel: "Turn it on" }))) return;
    setBusy(true);
    setNote(null);
    try {
      const r = await fetch("/api/automation/volume-discount", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tiers: s.recommended }) });
      const j = await r.json().catch(() => ({}));
      setNote(r.ok ? "Done. eBay starts showing it within a few minutes." : j.error ?? "That didn't go through. Try again in a minute.");
      await load();
    } catch {
      setNote("Couldn't reach Listflow. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid="volume-discount">
      <p className="text-sm font-medium">Multi-buy discount (Recommended)</p>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        eBay&apos;s own &ldquo;{label}&rdquo; on every listing. It works like bundle offers but buyers see it right on the listing, and it follows eBay&apos;s rules (messaging past buyers with sales offers can be reported as spam).
      </p>
      {s.active ? (
        <p className="text-xs mt-1 font-medium" style={{ color: "var(--success)" }}>On until {new Date(s.active.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric" })}.</p>
      ) : !s.canMarketing ? (
        <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>Needs eBay&apos;s marketing permission: tap &ldquo;Reconnect eBay&rdquo; in Settings → eBay first.</p>
      ) : (
        <button type="button" className="btn btn-primary text-xs px-3 py-1.5 mt-2" disabled={busy} onClick={() => void create()}>Turn on {label}</button>
      )}
      {note && <p className="text-xs mt-1" role="status" style={{ color: "var(--text-secondary)" }}>{note}</p>}
    </div>
  );
}
