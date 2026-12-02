"use client";

// The per-field diff of a "Refresh listing" preview: one row per proposed
// change with a checkbox (price and category start unticked), the title
// editable with its x/80 counter, the description before/after rendered,
// specifics/measurements as +/→ lines and photos as before/after thumbnails.
import { useState } from "react";
import TitleCounter from "@/components/TitleCounter";
import type { ChangeKey, PlanChange, RefreshPlan } from "@/lib/listing-refresh";
import type { PhotoProposal } from "@/lib/listing-refresh-client";

/** eBay HTML shown inert (no scripts, no forms, no navigation). */
function HtmlBox({ html, label }: { html: string; label: string }) {
  return (
    <div className="mt-1">
      <p className="text-[11px] uppercase tracking-wide mb-1" style={{ color: "var(--text-tertiary)" }}>{label}</p>
      <iframe title={label} sandbox="" srcDoc={html} className="w-full rounded-lg border" style={{ height: 220, background: "#fff", borderColor: "var(--glass-line)" }} />
    </div>
  );
}

export default function RefreshChangeRows({
  plan, ticks, onToggle, title, onTitle, photos, disabled,
}: {
  plan: RefreshPlan;
  ticks: ReadonlySet<ChangeKey>;
  onToggle: (k: ChangeKey) => void;
  title: string;
  onTitle: (t: string) => void;
  photos?: PhotoProposal | null;
  disabled?: boolean;
}) {
  const [openDesc, setOpenDesc] = useState(false);
  const rows: PlanChange[] = plan.changes;
  if (!rows.length) return <p className="text-sm">Already up to date — nothing to change.</p>;
  return (
    <ul className="flex flex-col gap-3" data-testid="refresh-rows">
      {rows.map((c) => (
        <li key={c.key} className="card p-3">
          <label className="flex items-start gap-2 cursor-pointer">
            <input type="checkbox" className="mt-1" checked={ticks.has(c.key)} onChange={() => onToggle(c.key)} disabled={disabled} aria-label={c.label} />
            <span className="flex-1 min-w-0">
              <span className="text-sm font-semibold">{c.label}</span>
              {c.key !== "title" && c.key !== "description" && c.key !== "photos" && (
                <span className="block text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                  <span className="line-through opacity-70">{c.before}</span> → <span>{c.after}</span>
                </span>
              )}
              {c.key === "photos" && <span className="block text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>{c.after}</span>}
              {c.note && <span className="block text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>{c.note}</span>}
            </span>
          </label>
          {c.key === "title" && (
            <div className="mt-2 pl-6">
              <p className="text-xs line-through opacity-70 break-words">{c.before}</p>
              <input
                className="input w-full mt-1 text-sm"
                value={title}
                maxLength={80}
                onChange={(e) => onTitle(e.target.value)}
                disabled={disabled || !ticks.has("title")}
                aria-label="New title"
              />
              <TitleCounter title={title} />
            </div>
          )}
          {c.key === "description" && (
            <div className="mt-1 pl-6">
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{c.after}</p>
              <button type="button" className="text-xs underline mt-1" onClick={() => setOpenDesc((v) => !v)}>{openDesc ? "Hide" : "Show"} before / after</button>
              {openDesc && (<><HtmlBox label="Before (on eBay now)" html={plan.beforeHtml} /><HtmlBox label="After" html={plan.afterHtml} /></>)}
            </div>
          )}
          {c.detail && c.detail.length > 0 && (
            <ul className="mt-1 pl-6 text-xs flex flex-col gap-0.5" style={{ color: "var(--text-secondary)" }}>
              {c.detail.slice(0, 30).map((d) => <li key={d}>{d}</li>)}
            </ul>
          )}
          {c.key === "photos" && photos && (
            <div className="mt-2 pl-6 grid grid-cols-4 gap-1">
              {photos.items.slice(0, 8).map((p, i) => (
                <div key={`${p.original}-${i}`} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.after} alt={`Photo ${i + 1} after`} className="w-full aspect-square object-cover rounded" />
                  {p.changed && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.original} alt={`Photo ${i + 1} before`} className="absolute bottom-0 right-0 w-1/3 aspect-square object-cover rounded border border-white" />
                  )}
                </div>
              ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
