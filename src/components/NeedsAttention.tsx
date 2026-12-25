"use client";

import Link from "next/link";
import { CheckCircle2, ChevronRight, X } from "lucide-react";
import { agingSummary, allCaughtUp, attentionItems, type AttentionCounts } from "@/lib/attention";
import type { HomeNotice } from "@/lib/home-notices";

const TONE = { danger: "var(--danger)", accent: "var(--accent)", warning: "var(--warning-border)" } as const; // dots/badges only (text uses --warning-text)

function QuietLine({ href, text, action, testId }: { href: string; text: string; action: string; testId: string }) {
  return (
    <Link href={href} className="tap flex items-center gap-2 text-xs min-h-[44px]" style={{ borderTop: "1px solid var(--border)", color: "var(--text-secondary)" }} data-testid={testId}>
      <span className="flex-1 min-w-0">{text}</span>
      <span className="font-semibold" style={{ color: "var(--accent-text)" }}>{action}</span>
      <ChevronRight className="w-3.5 h-3.5 flex-none" />
    </Link>
  );
}

// Home's one to-do list: everything waiting on the seller, most urgent first.
// Rows only appear when there's something to do; each is one tap to the fix.
// `notices` are problems (seller level, photo space, a needed reconnect);
// `scheduled` and `aging` are quiet lines, not jobs.
export default function NeedsAttention({ counts, aging, notices = [], onDismiss, scheduled }: {
  counts: AttentionCounts;
  aging?: number | null;
  notices?: HomeNotice[];
  onDismiss?: (key: HomeNotice["key"]) => void;
  scheduled?: string | null;
}) {
  const items = attentionItems(counts);
  const agingLine = agingSummary(aging);
  const caughtUp = allCaughtUp(counts);
  const total = items.reduce((a, i) => a + i.count, 0) + notices.length;
  const cls = "flex items-center gap-3 min-h-[52px] py-1.5";
  const line = (first: boolean) => (first ? undefined : { borderTop: "1px solid var(--border)" });

  return (
    <div className="card d6 stagger px-4 pt-4 pb-2" data-testid="todo">
      <h2 className="text-sm font-bold mb-1">{total > 0 ? `${total.toLocaleString("en-US")} to do` : "To do"}</h2>
      {total === 0 ? (
        <p className="text-sm flex items-center gap-1.5 py-2" style={{ color: caughtUp ? "var(--success)" : "var(--text-secondary)" }}>
          {caughtUp ? <><CheckCircle2 className="w-4 h-4" /> All caught up. Go list something.</> : "Checking eBay…"}
        </p>
      ) : (
        <div className="flex flex-col">
          {items.map((it, idx) => {
            const row = (
              <>
                <span className="w-2 h-2 rounded-full flex-none" style={{ background: TONE[it.tone] }} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold">{it.label}</span>
                  <span className="block text-xs truncate" style={{ color: "var(--text-secondary)" }}>{it.detail}</span>
                </span>
                <span className="text-xs font-extrabold min-w-[22px] h-[22px] rounded-full flex items-center justify-center px-1.5 " style={it.tone === "warning" ? { background: "var(--warning-bg)", border: "1px solid var(--warning-border)", color: "var(--warning-text)" } : { background: TONE[it.tone], color: "#fff" }}>
                  {it.count}
                </span>
                <ChevronRight className="w-4 h-4 flex-none" style={{ color: "var(--text-tertiary)" }} />
              </>
            );
            return it.href === "#publish-tray" ? (
              // Opens the listing tray at the bottom, where each failed item has
              // Open draft (to fix it) and Retry.
              <button key={it.key} type="button" className={`${cls} tap w-full text-left`} style={line(idx === 0)} onClick={() => window.dispatchEvent(new Event("listflow:open-tray"))}>{row}</button>
            ) : (
              <Link key={it.key} href={it.href} className={`${cls} tap`} style={line(idx === 0)}>{row}</Link>
            );
          })}
          {notices.map((n, idx) => {
            const body = (
              <>
                <span className="w-2 h-2 rounded-full flex-none" style={{ background: TONE[n.tone] }} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold">{n.label}</span>
                  <span className="block text-xs line-clamp-2" style={{ color: "var(--text-secondary)" }}>{n.detail}</span>
                </span>
                {!n.dismissible && <ChevronRight className="w-4 h-4 flex-none" style={{ color: "var(--text-tertiary)" }} />}
              </>
            );
            return (
              <div key={n.key} className="flex items-center" style={line(idx === 0 && items.length === 0)} data-testid={`notice-${n.key}`}>
                {/* The eBay sign-in is a server redirect, not a page of the app. */}
                {n.href.startsWith("/api/") ? <a href={n.href} className={`${cls} tap flex-1 min-w-0`}>{body}</a> : <Link href={n.href} className={`${cls} tap flex-1 min-w-0`}>{body}</Link>}
                {n.dismissible && (
                  <button type="button" aria-label={`Hide: ${n.label}`} className="w-11 h-11 -mr-3 flex items-center justify-center flex-none" onClick={() => onDismiss?.(n.key)}>
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {scheduled && <QuietLine href="/inventory?status=scheduled" text={scheduled} action="See" testId="scheduled-home" />}
      {agingLine && <QuietLine href={agingLine.href} text={`Aging: ${agingLine.text}`} action="Review" testId="aging-line" />}
    </div>
  );
}
