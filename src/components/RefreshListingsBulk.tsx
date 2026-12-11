"use client";

// Inventory → Live → "Refresh listings": every live item listed before a date
// (default: before today's title/description rules went live) gets a
// Refresh listing preview; Sel ticks items and changes, then "Update selected
// on eBay" sends them one at a time (progress, per-item result, Retry; never
// the same item twice; waits when eBay says slow down). Items imported from
// the eBay app are only included when asked for and never pre-selected.
import { useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Loader2, MinusCircle, RotateCw, Ruler, Sparkles, Tag, XCircle } from "lucide-react";
import Sheet from "@/components/Sheet";
import RefreshChangeRows from "@/components/RefreshChangeRows";
import { enhancePhoto } from "@/lib/photo-enhance-client";
import { uploadThumbnail } from "@/lib/storage";
import { defaultTicks, TITLE_QUALITY_LIVE_AT, type Candidate, type ChangeKey } from "@/lib/listing-refresh";
import {
  applyRefreshChanges, bulkChanges, bulkSummary, fetchRefreshPlan, photoChange, proposePhotos, runBulkRefresh, uploadPhotoProposal,
  type BulkItem,
} from "@/lib/listing-refresh-client";

const PLAN_CONCURRENCY = 2;
/** Fix list: preview this many at a time (each preview reads the photos with AI). */
const FIX_PAGE = 20;

type FixInfo = { missing: Array<"brand" | "size" | "measurements">; price: number | null };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function fmt(iso: string) {
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * mode "fix" (Inventory -> Live -> "Fix brand & size"): live items missing a
 * brand or size, most valuable first then oldest. The preview reads the tag
 * photo; only "Brand & size" is ticked. 20 previews at a time.
 */
export default function RefreshListingsBulk({ mode = "refresh" }: { mode?: "refresh" | "fix" | "measure" }) {
  // "measure" (round 5): live tops/bottoms with no measurements; works like the fix list.
  const measure = mode === "measure";
  const fix = mode === "fix" || measure;
  const tickKey: ChangeKey = measure ? "measurements" : "brandSize";
  const [noTag, setNoTag] = useState<Set<string>>(new Set());
  const [fixInfo, setFixInfo] = useState<Record<string, FixInfo>>({});
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<BulkItem[]>([]);
  const [date, setDate] = useState(""); // "" = default cutoff
  const [withImports, setWithImports] = useState(false);
  // Review item 26: just fill missing item specifics (Vintage, Decade...),
  // nothing else ticked, and skip photo proposals (lighter, faster).
  const [specificsOnly, setSpecificsOnly] = useState(false);
  const specificsOnlyRef = useRef(false);
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const sent = useRef(new Set<string>());
  const cancelled = useRef(false);
  const planning = useRef(new Set<string>());

  const patch = (id: string, p: Partial<BulkItem>) => setItems((all) => all.map((x) => (x.id === id ? { ...x, ...p } : x)));

  async function planOne(id: string, imported: boolean) {
    if (planning.current.has(id)) return;
    planning.current.add(id);
    patch(id, { status: "planning", message: undefined });
    try {
      const r = await fetchRefreshPlan(id).catch((e: Error) => ({ error: e.message, plan: undefined }));
      if (!r.plan) { patch(id, { status: "plan-error", message: r.error ?? "Couldn't prepare it." }); return; }
      const ph = imported || specificsOnlyRef.current || fix ? null : await proposePhotos(r.plan.photoUrls, (u) => enhancePhoto(u, { fix: true })).catch(() => null);
      const plan = ph ? { ...r.plan, changes: [...r.plan.changes, photoChange(ph)] } : r.plan;
      patch(id, { plan, photos: ph, ticks: [...defaultTicks(plan.changes)].filter((k) => (fix ? k === tickKey : !specificsOnlyRef.current || k === "specifics")), title2: plan.proposal.title, status: plan.changes.length ? "ready" : "nothing", message: plan.changes.length ? (fix && !plan.changes.some((c) => c.key === tickKey) ? (measure ? plan.notes.find((n) => /measure|tape/i.test(n)) ?? "No tape measure found in the photos." : plan.notes.find((n) => /tag/i.test(n)) ?? "No brand or size found on the tag.") : undefined) : "Already up to date." });
    } finally {
      planning.current.delete(id);
    }
  }

  async function markNoTag(id: string) {
    const r = await fetch("/api/listings/no-tag", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }).catch(() => null);
    if (r?.ok) setNoTag((x) => new Set(x).add(id));
  }

  async function planMany(list: Array<{ id: string; imported: boolean }>) {
    const queue = [...list];
    await Promise.all(Array.from({ length: PLAN_CONCURRENCY }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        if (cancelled.current) return;
        await planOne(next.id, next.imported);
      }
    }));
  }

  async function load(nextDate = date, nextImports = withImports) {
    setLoading(true);
    setError(null);
    cancelled.current = false;
    try {
      const before = nextDate ? new Date(`${nextDate}T23:59:59.999`).toISOString() : TITLE_QUALITY_LIVE_AT;
      const url = measure ? "/api/listings/refresh/candidates?fix=measure" : fix ? "/api/listings/refresh/candidates?fix=1" : `/api/listings/refresh/candidates?before=${encodeURIComponent(before)}${nextImports ? "&imported=1" : ""}`;
      const res = await fetch(url);
      const j = (await res.json().catch(() => ({}))) as { items?: Array<Candidate & Partial<FixInfo>>; error?: string };
      if (!res.ok || !j.items) throw new Error(j.error ?? "Couldn't load your listings.");
      if (fix) setFixInfo(Object.fromEntries(j.items.map((c) => [c.id, { missing: c.missing ?? [], price: c.price ?? null }])));
      const list: BulkItem[] = j.items.map((c, i) => ({
        id: c.id, title: c.title, sku: c.sku, imported: c.imported, selected: fix ? i < FIX_PAGE && !sent.current.has(c.id) : c.selectedByDefault, ticks: [],
        status: sent.current.has(c.id) ? "done" : "queued",
      }));
      setItems(list);
      setLoading(false);
      await planMany(list.filter((x) => x.selected && !sent.current.has(x.id)));
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }

  function start() {
    setOpen(true);
    void load();
  }

  function toggleItem(it: BulkItem) {
    const selected = !it.selected;
    patch(it.id, { selected });
    // Imports (and anything not planned yet) get their preview when ticked.
    if (selected && !it.plan && it.status !== "planning") void planOne(it.id, it.imported);
  }

  function selectAll(on: boolean) {
    setItems((all) => all.map((x) => ({ ...x, selected: on && (x.status === "ready" || x.status === "queued" || x.status === "planning" || x.status === "error" || x.status === "conflict") })));
    if (on) void planMany(items.filter((x) => !x.plan && x.status !== "planning" && !sent.current.has(x.id)).map((x) => ({ id: x.id, imported: x.imported })));
  }

  function previewNext() {
    const next = items.filter((x) => !x.plan && !x.selected && x.status === "queued" && !sent.current.has(x.id)).slice(0, FIX_PAGE);
    if (!next.length) return;
    const ids = new Set(next.map((x) => x.id));
    setItems((all) => all.map((x) => (ids.has(x.id) ? { ...x, selected: true } : x)));
    void planMany(next.map((x) => ({ id: x.id, imported: x.imported })));
  }

  async function runSend(target: BulkItem[]) {
    if (running) return;
    setRunning(true);
    cancelled.current = false;
    for (const t of target) patch(t.id, { status: "queued", message: undefined });
    try {
      await runBulkRefresh(target, sent.current, {
        apply: async (it) => {
          const changes = bulkChanges(it);
          const ph = it.photos;
          if (it.ticks.includes("photos") && ph) changes.photos = await uploadPhotoProposal(ph, uploadThumbnail);
          if (!Object.keys(changes).length) return { success: true, unchanged: true };
          return applyRefreshChanges(it.id, changes, it.plan?.baseHash ?? null);
        },
        onUpdate: patch,
        sleep,
        cancelled: () => cancelled.current,
      });
    } finally {
      setRunning(false);
      window.dispatchEvent(new Event("listflow:counts-changed"));
    }
  }

  const isDone = (x: BulkItem) => x.status === "done" || x.status === "unchanged";
  const sendable = items.filter((x) => x.selected && x.plan && x.plan.changes.length && x.ticks.length && !isDone(x) && (x.status === "ready" || x.status === "error"));
  const doneCount = items.filter((x) => x.status === "done" || x.status === "unchanged").length;
  const working = items.filter((x) => x.status === "updating").length;
  const icon = (s: BulkItem["status"]) =>
    s === "done" || s === "unchanged" ? <CheckCircle2 className="w-4 h-4" style={{ color: "var(--success)" }} />
    : s === "error" || s === "plan-error" || s === "conflict" ? <XCircle className="w-4 h-4" style={{ color: "var(--danger)" }} />
    : s === "planning" || s === "updating" ? <Loader2 className="w-4 h-4 animate-spin" />
    : <MinusCircle className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />;

  return (
    <>
      <button type="button" className="btn text-sm inline-flex items-center gap-1.5" onClick={start} disabled={running} data-testid={measure ? "fix-measurements" : fix ? "fix-brand-size" : undefined}>
        {measure ? <><Ruler className="w-4 h-4" /> Add measurements</> : fix ? <><Tag className="w-4 h-4" /> Fix brand &amp; size</> : <><Sparkles className="w-4 h-4" /> Refresh listings</>}
      </button>
      <Sheet
        open={open}
        wide
        onClose={() => { cancelled.current = true; setOpen(false); }}
        title={measure ? "Add missing measurements" : fix ? "Fix missing brand & size" : "Refresh listings"}
        footer={items.length > 0 ? (
          <div className="flex flex-col gap-1">
            {(running || doneCount > 0) && <p className="text-xs" role="status">{doneCount} updated{working ? " · updating…" : ""}{running ? " — keep this open" : ""}</p>}
            <button type="button" className="btn-primary w-full" disabled={running || !sendable.length} onClick={() => void runSend(sendable)}>
              {running ? <><Loader2 className="w-4 h-4 inline animate-spin" /> Updating on eBay…</> : `Update selected on eBay (${sendable.length})`}
            </button>
          </div>
        ) : undefined}
      >
        {measure ? (
          <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
            Used and vintage sizes rarely match today&apos;s, so measurements cut &ldquo;doesn&apos;t fit&rdquo; returns. These {items.length} live items show none, most valuable first. Listflow reads the tape in your photos and shows what it found; only Measurements is ticked (it rewrites the description with them added, so check the preview). Items with no tape photo are left alone. Nothing is sent until you tap Update. The first {FIX_PAGE} are checked now; tap &ldquo;Check next {FIX_PAGE}&rdquo; for more.
          </p>
        ) : fix ? (
          <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
            Buyers filter clothing by brand and size, so items without them can drop out of their searches. These {items.length} live items are missing one or both (&ldquo;Unbranded&rdquo; counts as missing), most valuable first. Listflow reads the tag photo and shows what it found; only Brand &amp; size is ticked. Nothing is sent until you tap Update. Same item numbers, watchers and sales. The first {FIX_PAGE} are checked now; tap &ldquo;Check next {FIX_PAGE}&rdquo; for more.
          </p>
        ) : (
        <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
          Each item is re-checked with today&apos;s rules (title, description, specifics, measurements, weight, condition text, store shelf, photos). Nothing is sent until you tap Update. Price and category changes stay unticked unless you tick them. Same item numbers, watchers and sales.
        </p>
        )}
        {!fix && (
        <div className="flex flex-wrap items-center gap-2 mb-2 text-xs">
          <label className="flex items-center gap-1">
            Listed through
            <input type="date" className="input text-xs py-1" value={date} disabled={running} onChange={(e) => { setDate(e.target.value); void load(e.target.value, withImports); }} aria-label="Listed through date" />
          </label>
          {!date && <span style={{ color: "var(--text-tertiary)" }}>Default: before the new rules went live ({fmt(TITLE_QUALITY_LIVE_AT)})</span>}
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={withImports} disabled={running} onChange={(e) => { setWithImports(e.target.checked); void load(date, e.target.checked); }} />
            Include items imported from the eBay app (tick each one you want)
          </label>
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={specificsOnly} disabled={running} onChange={(e) => { setSpecificsOnly(e.target.checked); specificsOnlyRef.current = e.target.checked; void load(date, withImports); }} />
            Only update item specifics (fills missing ones like Vintage and Decade, so buyers&apos; filters find them; you see every change first)
          </label>
        </div>
        )}
        {loading && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>}
        {error && <p className="text-sm" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
        {!loading && !error && items.length === 0 && <p className="text-sm">{measure ? "Every live top and bottom shows measurements." : fix ? "Every live item has a brand and size." : "No live items listed before that date."}</p>}
        {items.length > 0 && (
          <div className="flex gap-3 text-xs mb-2">
            {fix
              ? <button type="button" className="underline" disabled={running || !items.some((x) => !x.plan && !x.selected && x.status === "queued")} onClick={previewNext}>Check next {FIX_PAGE}</button>
              : <button type="button" className="underline" disabled={running} onClick={() => selectAll(true)}>Select all</button>}
            <button type="button" className="underline" disabled={running} onClick={() => selectAll(false)}>Select none</button>
          </div>
        )}
        <ul className="flex flex-col gap-1" data-testid="refresh-bulk-rows">
          {items.map((it) => {
            const isOpen = expanded === it.id && !!it.plan;
            return (
              <li key={it.id} className="py-1 border-b" style={{ borderColor: "var(--glass-line)" }}>
                <div className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={it.selected} disabled={running || isDone(it)} onChange={() => toggleItem(it)} aria-label={`Select ${it.title}`} />
                  <span className="mt-0.5">{icon(it.status)}</span>
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setExpanded(isOpen ? null : it.id)} disabled={!it.plan}>
                    <p className="truncate">
                      {it.plan ? (isOpen ? <ChevronDown className="w-3 h-3 inline" /> : <ChevronRight className="w-3 h-3 inline" />) : null}
                      {it.sku ? <span style={{ color: "var(--text-tertiary)" }}>SKU {it.sku} · </span> : null}
                      {it.title}
                      {it.imported && !fix ? <span className="text-[11px]" style={{ color: "var(--text-tertiary)" }}> · from the eBay app</span> : null}
                    </p>
                    {fix && fixInfo[it.id] && (
                      <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>
                        {fixInfo[it.id].price ? `$${fixInfo[it.id].price!.toFixed(2)} · ` : ""}Missing {fixInfo[it.id].missing.join(" and ")}
                      </p>
                    )}
                    {mode === "fix" && it.plan && !it.ticks.includes("brandSize") && (
                      noTag.has(it.id)
                        ? <span className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Marked: no tag. It won&apos;t come up here again.</span>
                        : <span role="button" tabIndex={0} className="text-[11px] underline" onClick={(e) => { e.stopPropagation(); void markNoTag(it.id); }} onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); void markNoTag(it.id); } }}>No tag on this item (stop asking)</span>
                    )}
                    {it.plan && it.ticks.includes("title") && it.title2 && it.title2 !== it.title && (
                      <p className="text-xs truncate" style={{ color: "var(--text-secondary)" }}>→ {it.title2}</p>
                    )}
                    <p className="text-xs" style={{ color: it.status === "error" || it.status === "conflict" || it.status === "plan-error" ? "var(--danger)" : "var(--text-secondary)" }}>
                      {it.message ?? (it.plan ? bulkSummary(it) : it.status === "planning" ? "Re-checking…" : it.selected ? "" : "Tick to preview")}
                    </p>
                  </button>
                  {(it.status === "error" || it.status === "plan-error" || it.status === "conflict") && !running && (
                    <button type="button" className="btn text-xs px-2 py-1" onClick={() => (it.status === "error" && it.plan ? void runSend([it]) : void planOne(it.id, it.imported))}>
                      <RotateCw className="w-3 h-3 inline" /> Retry
                    </button>
                  )}
                </div>
                {isOpen && it.plan && (
                  <div className="mt-2 pl-6">
                    <RefreshChangeRows
                      plan={it.plan}
                      ticks={new Set(it.ticks)}
                      onToggle={(k: ChangeKey) => patch(it.id, { ticks: it.ticks.includes(k) ? it.ticks.filter((x) => x !== k) : [...it.ticks, k] })}
                      title={it.title2 ?? ""}
                      onTitle={(t) => patch(it.id, { title2: t })}
                      photos={it.photos ?? null}
                      disabled={running || isDone(it)}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}
