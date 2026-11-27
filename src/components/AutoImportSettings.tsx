"use client";

// Settings → eBay → "Auto-import listings made in the eBay app" (ON by
// default: read-only bookkeeping). Off = the old "live on eBay but not in
// Listflow" reminder instead.
import { useEffect, useState, useSyncExternalStore } from "react";
import { Switch } from "@/components/AutomationSettings";
import { getServerSyncSnapshot, getSyncSnapshot, importProgressLabel, loadImportStatus, setAutoImportEnabled, subscribeSync } from "@/lib/ebay-sync-client";
import type { ImportStatus } from "@/lib/ebay-import-state";

export function AutoImportView({ status, saving, onToggle }: { status: ImportStatus | null; saving?: boolean; onToggle: (v: boolean) => void }) {
  if (status && !status.available) return null; // database update pending: nothing to switch yet
  const on = status?.enabled ?? true;
  return (
    <div className="card p-4 flex flex-col gap-2" data-testid="auto-import-settings">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium">Auto-import listings made in the eBay app</p>
          <p className="text-xs mt-1" style={{ color: "var(--text-secondary)" }}>
            Anything you list on eBay shows up in Listflow as a Live item within a few minutes — photos, price, quantity, SKU and item specifics included.
            Read-only: Listflow never changes an eBay listing unless you edit it here and tap Update on eBay.
          </p>
        </div>
        <Switch checked={on} onChange={onToggle} label="Auto-import listings made in the eBay app" disabled={!status || saving} />
      </div>
      {on && status?.backfilling && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>{importProgressLabel(status)}</p>}
      {on && status && !status.backfilling && status.total != null && (
        <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>
          {status.inListflow?.toLocaleString("en-US")} of {status.total.toLocaleString("en-US")} live eBay listings are in Listflow.
        </p>
      )}
      {!on && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Off: Home shows a reminder for eBay listings that aren&apos;t in Listflow yet.</p>}
    </div>
  );
}

export default function AutoImportSettings() {
  const s = useSyncExternalStore(subscribeSync, getSyncSnapshot, getServerSyncSnapshot);
  const [saving, setSaving] = useState(false);
  useEffect(() => { void loadImportStatus(); }, []);
  return (
    <AutoImportView
      status={s.importLoaded ? s.importStatus : null}
      saving={saving}
      onToggle={async (v) => {
        setSaving(true);
        await setAutoImportEnabled(v);
        setSaving(false);
      }}
    />
  );
}
