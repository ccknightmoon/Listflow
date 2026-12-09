"use client";

// release/v3 settings cards (migration 053), all backed by /api/settings/v3.
import { useEffect, useState, useCallback } from "react";
import Switch from "@/components/Switch";
import { v3FromRow, type V3Settings, type V3Key } from "@/lib/v3-settings";
import { confirmAction } from "@/lib/confirm";

export function useV3Settings() {
  const [s, setS] = useState<V3Settings>(v3FromRow(null));
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/settings/v3")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.settings && setS(j.settings))
      .catch(() => {});
  }, []);
  const save = useCallback(async <K extends V3Key>(key: K, value: V3Settings[K]) => {
    const prev = s;
    setS((x) => ({ ...x, [key]: value }));
    setMsg(null);
    const r = await fetch("/api/settings/v3", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ [key]: value }) }).catch(() => null);
    const j = r ? await r.json().catch(() => null) : null;
    if (!r?.ok) {
      setS(prev);
      setMsg(j?.error ?? "Couldn't save.");
    } else if (j?.settings) setS(j.settings);
  }, [s]);
  return { s, save, msg };
}

export function Row({ title, sub, checked, onChange }: { title: string; sub: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{sub}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

export function PhotoFixSettingsView({ enabled, onChange }: { enabled: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row
      title="Auto-fix new photos"
      sub="Straightens, trims plain background and brightens dark shots, and puts the best front shot first. Only new uploads; the untouched original is kept (“Use original” on the photo)."
      checked={enabled}
      onChange={onChange}
    />
  );
}

export function PhotoFixSettings() {
  const { s, save, msg } = useV3Settings();
  return (
    <div>
      <PhotoFixSettingsView enabled={s.photoEnhance.enabled} onChange={(v) => save("photoEnhance", { enabled: v })} />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}

export function AiHistorySettings() {
  const { s, save, msg } = useV3Settings();
  return (
    <div>
      <Row
        title="Learn from my past listings"
        sub="The AI fill sees up to 5 of your own listed or sold items of the same brand/type (titles, prices, your usual Department/Fit…) so new items match how you list. Facts still come only from the photos. Off by default."
        checked={s.aiHistory}
        onChange={(v) => save("aiHistory", v)}
      />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}

type RelistPreview = {
  available?: boolean;
  live?: boolean;
  reason?: string;
  plan?: { relist: Array<{ listingId: string; title: string; price: number | null; ageDays: number }>; skipped: Array<{ listingId: string; title: string; reason: string }> };
  labels?: Record<string, string>;
};

export function SmartRelistView({ enabled, minDays, onEnabled, onMinDays, preview, onPreview, onRelist, busy, note }: {
  enabled: boolean; minDays: number; onEnabled: (v: boolean) => void; onMinDays: (d: number) => void;
  preview: RelistPreview | null; onPreview: () => void; onRelist: (ids: string[]) => void; busy: boolean; note: string | null;
}) {
  const rows = preview?.plan?.relist ?? [];
  return (
    <div>
      <Row
        title="Smart relisting"
        sub="Listings with no sale after the days below are ended and relisted as fresh listings (same title, photos, price and offer floor; new item number). Skips items with watchers or offers, and anything priced under its floor or cost. At most 10 a day, with the morning jobs (see “When automations run”). Off by default."
        checked={enabled}
        onChange={onEnabled}
      />
      <label className="text-xs flex items-center gap-2 py-1">
        After
        <select className="input py-1 w-20" value={minDays} onChange={(e) => onMinDays(Number(e.target.value))} aria-label="Relist after days">
          {[60, 75, 90, 120, 180].map((d) => <option key={d} value={d}>{d} days</option>)}
        </select>
        with no sale
      </label>
      <button type="button" className="btn text-xs px-3 py-1.5 mt-1" onClick={onPreview} disabled={busy}>Preview what would be relisted</button>
      {preview?.reason && <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>{preview.reason}</p>}
      {preview?.plan && (
        <div className="mt-2 text-xs" data-testid="relist-preview">
          <p className="font-medium">{rows.length} would be relisted now{preview.plan.skipped.length ? `, ${preview.plan.skipped.filter((x) => x.reason !== "too_new").length} skipped` : ""}.</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {rows.slice(0, 25).map((r) => <li key={r.listingId} className="truncate">{r.title} — ${r.price?.toFixed(2)} · {r.ageDays} days</li>)}
          </ul>
          {preview.plan.skipped.filter((x) => x.reason !== "too_new").slice(0, 10).map((x) => (
            <p key={x.listingId} className="truncate" style={{ color: "var(--text-secondary)" }}>Skipped: {x.title} — {preview.labels?.[x.reason] ?? x.reason}</p>
          ))}
          {rows.length > 0 && (
            <button type="button" className="btn btn-primary text-xs px-3 py-1.5 mt-2" disabled={busy || !enabled || !preview.live} onClick={() => onRelist(rows.map((r) => r.listingId))}>
              Relist these {rows.length} now
            </button>
          )}
          {rows.length > 0 && (!enabled || !preview.live) && (
            <p className="mt-1" style={{ color: "var(--text-secondary)" }}>{!enabled ? "Turn the switch on to relist." : "This automation is switched off for the whole app right now, so nothing will be relisted."}</p>
          )}
        </div>
      )}
      {note && <p className="text-xs mt-1">{note}</p>}
    </div>
  );
}

export function SmartRelistSettings() {
  const { s, save, msg } = useV3Settings();
  const [preview, setPreview] = useState<RelistPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const load = async (keepNote = false) => {
    setBusy(true);
    if (!keepNote) setNote(null);
    try {
      const r = await fetch("/api/automation/smart-relist");
      if (!r.ok) throw new Error();
      setPreview(await r.json());
    } catch {
      setNote("Couldn't load the preview.");
    } finally {
      setBusy(false);
    }
  };
  const relist = async (ids: string[]) => {
    if (!(await confirmAction({ title: `End and relist ${ids.length} listing(s) on eBay now?`, message: "Prices and offer floors stay the same; each gets a new item number. Watchers are not carried over.", confirmLabel: "Relist" }))) return;
    setBusy(true);
    try {
      const r = await fetch("/api/automation/smart-relist", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ listingIds: ids }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setNote(j.error ?? j.reason ?? "Relisting didn't go through. Nothing was changed; try again in a minute.");
      else setNote(j.reason ?? `Relisted ${j.done ?? 0}${j.failed ? `, ${j.failed} failed` : ""}.`);
      await load(true);
    } catch {
      setNote("Couldn't reach Listflow. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SmartRelistView
        enabled={s.smartRelist.enabled}
        minDays={s.smartRelist.minDays}
        onEnabled={(v) => save("smartRelist", { ...s.smartRelist, enabled: v })}
        onMinDays={(d) => save("smartRelist", { ...s.smartRelist, minDays: d })}
        preview={preview}
        onPreview={() => load()}
        onRelist={relist}
        busy={busy}
        note={note}
      />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </>
  );
}

type BundlePreview = {
  live?: boolean;
  reason?: string;
  plan?: { offers: Array<{ buyer: string; items: Array<{ listingId: string; title: string; price: number }>; listTotal: number; bundlePrice: number; percentOff: number; message: string }>; skipped: Array<{ buyer: string; reason: string }> };
  labels?: Record<string, string>;
};

export function BundleOffersView({ enabled, percentOff, onEnabled, onPercent, preview, onPreview, onSend, busy, note }: {
  enabled: boolean; percentOff: number; onEnabled: (v: boolean) => void; onPercent: (p: number) => void;
  preview: BundlePreview | null; onPreview: () => void; onSend: (buyers: string[]) => void; busy: boolean; note: string | null;
}) {
  const offers = preview?.plan?.offers ?? [];
  return (
    <div>
      <Row
        title="Bundle offers to recent buyers"
        sub="Once per buyer (at most every 30 days), a friendly eBay message suggesting up to 3 of your live items like what they bought, at a bundle price via eBay's “Request total”. Never below each item's offer floor or cost; items with neither are left out. Runs once a day at the bundle time in “When automations run”. Off by default. Careful: eBay's rules don't allow unsolicited sales messages and buyers can report them, so the multi-buy discount above is the safer way."
        checked={enabled}
        onChange={onEnabled}
      />
      <label className="text-xs flex items-center gap-2 py-1">
        Bundle discount
        <select className="input py-1 w-20" value={percentOff} onChange={(e) => onPercent(Number(e.target.value))} aria-label="Bundle discount">
          {[5, 10, 15, 20].map((p) => <option key={p} value={p}>{p}%</option>)}
        </select>
      </label>
      <button type="button" className="btn text-xs px-3 py-1.5 mt-1" onClick={onPreview} disabled={busy}>Preview bundle offers</button>
      {preview?.reason && <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>{preview.reason}</p>}
      {preview?.plan && (
        <div className="mt-2 text-xs flex flex-col gap-2" data-testid="bundle-preview">
          <p className="font-medium">{offers.length} buyer(s) would get an offer now.</p>
          {offers.slice(0, 10).map((o) => (
            <div key={o.buyer} className="card p-2">
              <p className="font-medium">{o.buyer}: {o.items.length} items, ${o.listTotal.toFixed(2)} → ${o.bundlePrice.toFixed(2)} ({o.percentOff}% off)</p>
              <p className="whitespace-pre-line" style={{ color: "var(--text-secondary)" }}>{o.message}</p>
            </div>
          ))}
          {preview.plan.skipped.slice(0, 8).map((x) => <p key={x.buyer} style={{ color: "var(--text-secondary)" }}>Skipped {x.buyer}: {preview.labels?.[x.reason] ?? x.reason}</p>)}
          {offers.length > 0 && (
            <button type="button" className="btn btn-primary text-xs px-3 py-1.5 self-start" disabled={busy || !enabled || !preview.live} onClick={() => onSend(offers.map((o) => o.buyer))}>
              Send these {offers.length} now
            </button>
          )}
          {offers.length > 0 && (!enabled || !preview.live) && <p style={{ color: "var(--text-secondary)" }}>{!enabled ? "Turn the switch on to send." : "This automation is switched off for the whole app right now, so nothing will be sent."}</p>}
        </div>
      )}
      {note && <p className="text-xs mt-1">{note}</p>}
    </div>
  );
}

export function BundleOffersSettings() {
  const { s, save, msg } = useV3Settings();
  const [preview, setPreview] = useState<BundlePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const load = async (keepNote = false) => {
    setBusy(true);
    if (!keepNote) setNote(null);
    try {
      const r = await fetch("/api/automation/bundle-offers");
      if (!r.ok) throw new Error();
      setPreview(await r.json());
    } catch {
      setNote("Couldn't load the preview.");
    } finally {
      setBusy(false);
    }
  };
  const send = async (buyers: string[]) => {
    if (!(await confirmAction({ title: `Send ${buyers.length} bundle offer message(s) on eBay?`, message: "Each buyer gets the message shown in the preview, once.", confirmLabel: "Send" }))) return;
    setBusy(true);
    try {
      const r = await fetch("/api/automation/bundle-offers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ buyers }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setNote(j.error ?? j.reason ?? "Sending didn't go through. Nothing was sent; try again in a minute.");
      else setNote(j.reason ?? `Sent ${j.sent ?? 0}${j.failed ? `, ${j.failed} failed` : ""}.`);
      await load(true);
    } catch {
      setNote("Couldn't reach Listflow. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <BundleOffersView enabled={s.bundleOffers.enabled} percentOff={s.bundleOffers.percentOff} onEnabled={(v) => save("bundleOffers", { ...s.bundleOffers, enabled: v })} onPercent={(p) => save("bundleOffers", { ...s.bundleOffers, percentOff: p })} preview={preview} onPreview={() => load()} onSend={send} busy={busy} note={note} />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </>
  );
}

export function WeeklySummarySettings() {
  const { s, save, msg } = useV3Settings();
  return (
    <div>
      <p className="text-xs mb-1" style={{ color: "var(--text-secondary)" }}>Always in the app: Business → This week. Optional on Mondays:</p>
      <Row title="Email me the weekly summary" sub="What sold, profit, what's stuck and what to source more of, to your account email. Off by default." checked={s.weeklySummary.email} onChange={(v) => save("weeklySummary", { ...s.weeklySummary, email: v })} />
      <Row title="Phone notification" sub="A one-line summary on the devices where you turned on Sold! alerts. Off by default." checked={s.weeklySummary.push} onChange={(v) => save("weeklySummary", { ...s.weeklySummary, push: v })} />
      {msg && <p className="text-xs" style={{ color: "var(--danger)" }}>{msg}</p>}
    </div>
  );
}
