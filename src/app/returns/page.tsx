"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ExternalLink, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { BuyerTabs } from "@/components/buyers/BuyerTabs";
import { goBack } from "@/lib/back-nav";
import { apiFetch } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import type { OpenReturn } from "@/lib/ebay-returns";
import type { ReturnLesson } from "@/lib/return-lessons";

const ACTION_LABEL: Record<string, string> = {
  SELLER_APPROVE_REQUEST: "Accept or answer the return request",
  SELLER_ISSUE_REFUND: "Refund the buyer",
  SELLER_MARK_REFUND_SENT: "Mark the refund sent",
  SELLER_PROVIDE_LABEL: "Send the buyer a return label",
  SELLER_RESPOND: "Reply to the buyer",
};

function dueText(iso: string | null): { text: string; late: boolean } | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t)) return null;
  const hours = (t - Date.now()) / 3_600_000;
  if (hours < 0) return { text: "Overdue", late: true };
  if (hours < 24) return { text: `Due in ${Math.max(1, Math.round(hours))} h`, late: true };
  return { text: `Due ${new Date(t).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}`, late: false };
}

/** Plan item 18: open returns with their deadline, read-only; act on eBay. */
export default function ReturnsPage() {
  const router = useRouter();
  const [rows, setRows] = useState<OpenReturn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lessons, setLessons] = useState<{ total: number; rows: ReturnLesson[] } | null>(null);

  async function load(initial = false) {
    if (!initial) {
      setLoading(true);
      setError(null);
    }
    try {
      const d = await apiFetch<{ returns?: OpenReturn[]; error?: string }>("/api/ebay/returns");
      if (d.error) setError(d.error);
      setRows(d.returns ?? []);
    } catch (e) {
      setError((e as Error).message || "Couldn't load returns.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void load(true);
    // Returns lessons (advisor #9): the last 12 months, read-only.
    apiFetch<{ returns?: OpenReturn[]; lessons?: ReturnLesson[]; error?: string }>("/api/ebay/returns?history=1")
      .then((d) => { if (!d.error) setLessons({ total: d.returns?.length ?? 0, rows: d.lessons ?? [] }); })
      .catch(() => {});
  }, []);

  const waiting = (rows ?? []).filter((r) => r.sellerAction);
  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1100px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8">
      <div className="flex items-center gap-3 mb-6">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-medium">Returns</h1>
          {!loading && rows && (
            <p className="text-xs text-[var(--text-secondary)]">
              {rows.length === 0 ? "No open returns" : `${rows.length} open · ${waiting.length} waiting on you`}
            </p>
          )}
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh returns" className="w-11 h-11 flex items-center justify-center rounded-lg">
          {loading ? <Loader2 className="w-4 h-4 animate-spin text-[var(--text-secondary)]" /> : <RefreshCw className="w-4 h-4 text-[var(--text-secondary)]" />}
        </button>
      </div>

      <BuyerTabs current="/returns" />

      <p className="text-xs mb-3" style={{ color: "var(--text-secondary)" }}>
        You have 3 business days to answer a return. A missed one becomes a case and can hurt your seller rating. Accepting and refunding happen on eBay for now.
      </p>

      {error && (
        <div className="card p-3 mb-3 text-sm" role="alert">
          {error}{" "}
          <a href="https://www.ebay.com/sh/ord/returns" target="_blank" rel="noopener noreferrer" className="underline font-medium">Open returns on eBay</a>
        </div>
      )}

      {loading && !rows && <p className="text-sm flex items-center gap-2" style={{ color: "var(--text-secondary)" }}><Loader2 className="w-4 h-4 animate-spin" /> Checking eBay…</p>}

      {rows && rows.length === 0 && !error && (
        <div className="card p-10 text-center">
          <RotateCcw className="w-8 h-8 mx-auto mb-3 text-[var(--text-tertiary)]" />
          <p className="text-sm font-medium">No open returns</p>
        </div>
      )}

      {lessons && lessons.total > 0 && (
        <section className="card p-3 mb-3" data-testid="return-lessons">
          <p className="text-sm font-semibold">What returns are telling you</p>
          <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>{lessons.total} return{lessons.total === 1 ? "" : "s"} in the last 12 months, grouped by reason.</p>
          <div className="flex flex-col gap-2">
            {lessons.rows.map((l) => (
              <div key={l.kind}>
                <p className="text-sm font-medium">{l.label} · {l.count}{l.refunds > 0 ? ` · ${formatMoney(l.refunds)} refunded` : ""}</p>
                <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{l.fix}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-col gap-2 lg:grid lg:grid-cols-2 lg:gap-3">
        {(rows ?? []).map((r) => {
          const due = dueText(r.respondBy);
          return (
            <div key={r.returnId} className="card p-3" style={r.sellerAction ? { border: "1px solid var(--danger)" } : undefined} data-testid="return-row">
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{r.buyer || "Buyer"} · <span className="capitalize">{r.reason || "return"}</span></p>
                  {r.sellerAction ? (
                    <p className="text-xs font-semibold mt-0.5" style={{ color: "var(--danger)" }}>
                      {ACTION_LABEL[r.sellerAction] ?? "Needs your answer"}{due ? ` · ${due.text}` : ""}
                    </p>
                  ) : (
                    <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>Waiting on the buyer or eBay · {r.state.replace(/_/g, " ").toLowerCase()}</p>
                  )}
                  {r.comments && <p className="text-sm mt-1.5">&ldquo;{r.comments}&rdquo;</p>}
                  <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>
                    {r.openedAt ? `Opened ${new Date(r.openedAt).toLocaleDateString("en-US")}` : ""}{r.refund != null ? ` · refund ${formatMoney(r.refund)}` : ""}
                    {r.itemId ? <> · <a href={`https://www.ebay.com/itm/${r.itemId}`} target="_blank" rel="noopener noreferrer" className="underline">item</a></> : null}
                  </p>
                </div>
              </div>
              <a href={r.url} target="_blank" rel="noopener noreferrer" className="mt-2 flex items-center justify-center gap-1 min-h-[44px] rounded-lg text-sm font-semibold" style={{ background: "var(--accent-tint)", color: "var(--accent-soft)" }}>
                Open on eBay <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          );
        })}
      </div>
    </main>
  );
}
