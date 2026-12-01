"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";

const LABELS: Record<string, string> = {
  marketing: "markdown sales & promoted listings",
  analytics: "views & impressions per listing",
  fulfillment: "order tracking",
};

/**
 * Offers the one-tap "Reconnect eBay" for new permissions. The current connection keeps working either way.
 * modern = eBay's 2027 switch (new listing/message/store APIs); it shows by itself once the migration is on
 * and also includes the extended permissions, so only one button is ever shown.
 */
export function EbayPermissionsView({ missing, missingModern = [], compact = false }: { missing: string[]; missingModern?: string[]; compact?: boolean }) {
  if (missingModern.length) {
    return (
      <div className="card p-3 text-xs flex flex-col gap-2" data-testid="ebay-permissions-modern" style={{ background: "var(--accent-tint)" }}>
        <p className="font-medium text-sm">Reconnect eBay to unlock new features</p>
        {!compact && (
          <p style={{ color: "var(--text-secondary)" }}>
            eBay is moving sellers&apos; tools to its new system before June 2027. One tap gives Listflow the new permissions
            (listings, buyer messages, store shelves). Your current connection keeps working; if you cancel on eBay&apos;s page, nothing changes.
          </p>
        )}
        <a href="/api/ebay/connect?scopes=modern" className="btn btn-primary text-xs px-3 py-1.5 self-start">Reconnect eBay to unlock new features</a>
      </div>
    );
  }
  if (!missing.length || compact) return null;
  return (
    <div className="card p-3 text-xs flex flex-col gap-2" data-testid="ebay-permissions" style={{ background: "var(--accent-tint)" }}>
      <p className="font-medium text-sm">New features need one more eBay permission</p>
      <p style={{ color: "var(--text-secondary)" }}>
        Unlocks {missing.map((m) => LABELS[m] ?? m).join(", ")}. Your current connection keeps working; if you cancel on eBay&apos;s page, nothing changes.
      </p>
      <a href="/api/ebay/connect?scopes=extended" className="btn btn-primary text-xs px-3 py-1.5 self-start">Reconnect eBay to unlock</a>
    </div>
  );
}

/** compact = Home: only the new-API prompt, one line + button. */
export default function EbayPermissionsCard({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<{ missing: string[]; missingModern: string[] }>({ missing: [], missingModern: [] });
  useEffect(() => {
    apiFetch<{ connected: boolean; missingPermissions?: string[]; missingModernPermissions?: string[] }>("/api/ebay/connection-status")
      .then(
        (r) => setState(r.connected ? { missing: r.missingPermissions ?? [], missingModern: r.missingModernPermissions ?? [] } : { missing: [], missingModern: [] }),
        () => setState({ missing: [], missingModern: [] }),
      );
  }, []);
  return <EbayPermissionsView missing={state.missing} missingModern={state.missingModern} compact={compact} />;
}
