"use client";

import { useEffect, useState } from "react";
import { Hash, Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";

// Dec 22 (Sel): a batch shot with no SKU photos. One tap gives every item
// without a SKU the next number, in order, from a start the seller sees and
// can change. Nothing is numbered by itself.
export default function NumberItemsCard({
  missing,
  onApply,
}: {
  /** Items in the batch that still have no SKU. */
  missing: number;
  /** Numbers the items from `start`; returns an error to show, or null. */
  onApply: (start: string) => Promise<string | null>;
}) {
  const [start, setStart] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    apiFetch<{ next?: string | null }>("/api/drafts/skus?next=1", { timeoutMs: 8000 })
      .then((r) => { if (live && r?.next) setStart((cur) => cur || r.next!); })
      .catch(() => {});
    return () => { live = false; };
  }, []);

  if (missing <= 0) return null;
  return (
    <div className="card p-3 mb-4" data-testid="number-items">
      <p className="text-sm font-semibold flex items-center gap-1.5">
        <Hash className="w-4 h-4" /> {missing} item{missing === 1 ? "" : "s"} without a SKU
      </p>
      <p className="text-xs mt-0.5" style={{ color: "var(--text-tertiary)" }}>
        Number them in order, starting at:
      </p>
      <div className="flex gap-2 mt-2">
        <input
          className="input flex-1 min-h-[44px] text-base"
          inputMode="numeric"
          value={start}
          onChange={(e) => { setStart(e.target.value.replace(/\D/g, "").slice(0, 9)); setMsg(null); }}
          placeholder="First SKU, e.g. 1846"
          aria-label="First SKU"
          data-testid="number-items-start"
        />
        <button
          type="button"
          className="btn btn-primary min-h-[44px] px-4 text-sm"
          disabled={busy || !start}
          data-testid="number-items-apply"
          onClick={async () => {
            setBusy(true);
            setMsg(null);
            const err = await onApply(start).catch((e) => (e as Error).message || "Couldn't number the items.");
            setBusy(false);
            setMsg(err);
          }}
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : `Number ${missing}`}
        </button>
      </div>
      {msg && <p className="text-xs mt-1.5" style={{ color: "var(--danger)" }}>{msg}</p>}
      <p className="text-xs mt-1.5" style={{ color: "var(--text-tertiary)" }}>
        Numbers already used are skipped. You can still change any one after.
      </p>
    </div>
  );
}
