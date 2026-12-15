"use client";

// Check photos (Dec 15, 2026; advisor plan, Sel: "Build it as described").
// Every item of a server batch as a 4-across photo grid, in shot order, with
// a clear line where one item ends and the next starts. Tap photos to pick
// them, then move them with the bar at the bottom. Nothing changes until
// Save; Undo steps back through every change. Rules: src/lib/photo-groups.ts.

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowUp, Eye, Loader2, Lock, Merge, Plus, RotateCcw, Scissors, Star, Trash2, X } from "lucide-react";
import Sheet from "@/components/Sheet";
import PhotoViewer from "@/components/PhotoViewer";
import { confirmAction } from "@/lib/confirm";
import {
  joinWithNext, layoutChanged, layoutProblems, makeCover, MAX_ITEM_PHOTOS, movePhotos, moveToNeighbour, newItemFrom, regroupPlan,
  removePhotos, restorePhoto, splitAt, type PhotoItem, type PhotoLayout,
} from "@/lib/photo-groups";

interface LoadedItem extends PhotoItem {
  draftId: string;
  title: string;
  sku: string | null;
  updatedAt: string;
  flagged: boolean;
  note: string | null;
  unsure: string[];
}

/** Items that deserve a look: held, odd sizes, unsure spots. */
export function needsLook(it: Pick<LoadedItem, "flagged" | "unsure" | "photos" | "locked">): boolean {
  if (it.locked) return false;
  return it.flagged || it.unsure.length > 0 || it.photos.length < 3 || it.photos.length > MAX_ITEM_PHOTOS;
}

export default function CheckPhotosSheet({ open, batchId, onClose, onSaved }: {
  open: boolean;
  batchId: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busyBatch, setBusyBatch] = useState(false);
  const [info, setInfo] = useState<Map<string, LoadedItem>>(new Map());
  const [original, setOriginal] = useState<PhotoLayout | null>(null);
  const [layout, setLayout] = useState<PhotoLayout | null>(null);
  const [history, setHistory] = useState<PhotoLayout[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [looked, setLooked] = useState<Set<string>>(new Set());
  const [onlyDoubtful, setOnlyDoubtful] = useState(true);
  const [moveTo, setMoveTo] = useState(false);
  const [viewer, setViewer] = useState<{ photos: string[]; index: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSaveError(null);
    try {
      const res = await fetch(`/api/drafts/regroup?batchId=${batchId}`, { cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { busy?: boolean; items?: LoadedItem[]; error?: string };
      if (!res.ok || !j.items) throw new Error(j.error || "Couldn't load the photos.");
      const items = j.items;
      const base: PhotoLayout = { items: items.map((it) => ({ key: it.key, draftId: it.draftId, fromDraftId: null, photos: it.photos, locked: it.locked })), removed: [] };
      const doubtful = items.filter(needsLook).map((it) => it.key);
      setInfo(new Map(items.map((it) => [it.key, it])));
      setOriginal(base);
      setLayout(base);
      setHistory([]);
      setPicked([]);
      setExpanded(new Set(doubtful));
      setLooked(new Set(doubtful));
      setOnlyDoubtful(doubtful.length > 0);
      setBusyBatch(!!j.busy);
    } catch (e) {
      setLoadError((e as Error).message || "Couldn't load the photos. Check your connection.");
    } finally {
      setLoading(false);
    }
  }, [batchId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads when the sheet opens
    if (open) void load();
  }, [open, load]);

  const apply = (next: PhotoLayout) => {
    if (!layout || next === layout) return;
    setHistory((h) => [...h.slice(-49), layout]);
    setLayout(next);
    setPicked([]);
    setMoveTo(false);
    // Items touched by a change are shown (and count as looked at).
    const touched = next.items.filter((it) => {
      const before = layout.items.find((b) => b.key === it.key);
      return !before || before.photos.join() !== it.photos.join();
    }).map((it) => it.key);
    if (touched.length) {
      setExpanded((s) => new Set([...s, ...touched]));
      setLooked((s) => new Set([...s, ...touched]));
    }
  };
  const undo = () => {
    if (!history.length) return;
    setLayout(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
    setPicked([]);
    setMoveTo(false);
  };

  const problems = useMemo(() => (original && layout ? layoutProblems(original, layout) : []), [original, layout]);
  const changed = !!original && !!layout && layoutChanged(original, layout);
  const plan = useMemo(() => (original && layout && !problems.length ? regroupPlan(original, layout) : null), [original, layout, problems]);
  const rereads = plan ? plan.update.filter((u) => u.reread).length + plan.create.length : 0;
  const confirms = plan ? plan.confirm.filter((id) => looked.has(id) && info.get(id)?.flagged).length : 0;
  const canSave = !busyBatch && !saving && !problems.length && (changed || confirms > 0);

  const save = async () => {
    if (!original || !layout || !plan || !canSave) return;
    const lines: string[] = [];
    if (plan.update.length) lines.push(`${plan.update.length} item${plan.update.length === 1 ? "" : "s"} get new photos.`);
    if (plan.create.length) lines.push(`${plan.create.length} new item${plan.create.length === 1 ? "" : "s"} (each needs its SKU before listing).`);
    if (plan.trash.length) lines.push(`${plan.trash.length} item${plan.trash.length === 1 ? "" : "s"} joined into another (moved to Recently deleted).`);
    if (layout.removed.length) lines.push(`${layout.removed.length} photo${layout.removed.length === 1 ? "" : "s"} taken off (still in your camera roll).`);
    if (rereads) lines.push(`The AI reads ${rereads} item${rereads === 1 ? "" : "s"} again so the details match the photos (about 5¢ each). They can't be listed until that's done, about a minute.`);
    if (confirms) lines.push(`${confirms} checked item${confirms === 1 ? "" : "s"} can be listed now.`);
    if (!(await confirmAction({ title: "Save these changes?", message: lines.join(" "), confirmLabel: "Save" }))) return;
    setSaving(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/drafts/regroup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          batchId,
          items: layout.items.map((it) => ({ draftId: it.draftId, fromDraftId: it.fromDraftId, photos: it.photos })),
          removed: layout.removed,
          loaded: [...info.values()].map((it) => ({ draftId: it.draftId, updatedAt: it.updatedAt })),
          looked: [...looked].filter((k) => info.has(k)),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as { error?: string; partial?: { created?: number; updated?: number } };
      if (!res.ok) {
        const part = j.partial && ((j.partial.created ?? 0) + (j.partial.updated ?? 0)) > 0;
        setSaveError(`${j.error || "Couldn't save."}${part ? " Some changes were saved: reload to see where things stand." : ""}`);
        if (res.status === 409 || part) setOriginal(null); // force a reload before more changes
        return;
      }
      onSaved(rereads ? `Saved. The AI is reading ${rereads} item${rereads === 1 ? "" : "s"} again.` : "Saved.");
      onClose();
    } catch {
      setSaveError("Couldn't save: check your connection. Nothing was changed if this keeps happening; try again.");
    } finally {
      setSaving(false);
    }
  };

  const close = async () => {
    if (changed && !(await confirmAction({ title: "Leave without saving?", message: "Your photo moves won't be kept.", confirmLabel: "Leave", destructive: true }))) return;
    onClose();
  };

  const togglePick = (photo: string, it: PhotoItem) => {
    if (it.locked) return;
    setPicked((p) => (p.includes(photo) ? p.filter((x) => x !== photo) : [...p, photo]));
  };
  const toggleExpand = (key: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
    setLooked((s) => new Set([...s, key]));
  };

  const items = layout?.items ?? [];
  const itemIndexOf = (photo: string) => items.findIndex((it) => it.photos.includes(photo));
  const firstPickedItem = picked.length ? itemIndexOf(picked[0]) : -1;
  const doubtfulKeys = new Set(items.filter((it) => {
    const inf = info.get(it.key);
    return !it.draftId || (inf ? needsLook({ ...inf, photos: it.photos }) : it.photos.length > MAX_ITEM_PHOTOS) || expanded.has(it.key);
  }).map((it) => it.key));
  const shown = onlyDoubtful ? items.filter((it) => doubtfulKeys.has(it.key)) : items;
  const unsureAll = new Set([...info.values()].flatMap((it) => it.unsure));
  const homeOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const it of original?.items ?? []) for (const p of it.photos) m.set(p, it.key);
    return m;
  }, [original]);

  const footer = layout ? (
    picked.length ? (
      <div className="flex flex-col gap-2" data-testid="pick-bar">
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{picked.length} photo{picked.length === 1 ? "" : "s"} picked</p>
        {moveTo ? (
          <div className="flex gap-2 overflow-x-auto pb-1">
            {items.map((it, i) => (
              <button key={it.key} type="button" className="btn text-xs shrink-0 flex-col h-auto py-1.5" disabled={!!it.locked || i === firstPickedItem}
                onClick={() => apply(movePhotos(layout, picked, it.key))}>
                {/* eslint-disable-next-line @next/next/no-img-element -- the seller's own photo, small */}
                <img src={it.photos[0]} alt="" className="w-12 h-12 rounded object-cover" loading="lazy" decoding="async" />
                Item {i + 1}
              </button>
            ))}
            <button type="button" className="btn text-xs shrink-0" onClick={() => setMoveTo(false)}>Back</button>
          </div>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            <button type="button" className="btn text-xs flex-col h-auto py-2" disabled={firstPickedItem <= 0 || !!items[firstPickedItem - 1]?.locked} onClick={() => apply(moveToNeighbour(layout, picked, "prev"))}><ArrowUp className="w-4 h-4" />Item before</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" disabled={firstPickedItem < 0 || firstPickedItem >= items.length - 1 || !!items[firstPickedItem + 1]?.locked} onClick={() => apply(moveToNeighbour(layout, picked, "next"))}><ArrowDown className="w-4 h-4" />Item after</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" onClick={() => setMoveTo(true)}><Merge className="w-4 h-4" />Move to…</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" onClick={() => apply(newItemFrom(layout, picked))}><Plus className="w-4 h-4" />New item</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" disabled={picked.length !== 1} onClick={() => apply(makeCover(layout, picked[0]))}><Star className="w-4 h-4" />Make cover</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" disabled={picked.length !== 1} onClick={() => {
              const it = items[itemIndexOf(picked[0])];
              if (it) setViewer({ photos: it.photos, index: it.photos.indexOf(picked[0]) });
            }}><Eye className="w-4 h-4" />View large</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" onClick={() => apply(removePhotos(layout, picked))}><Trash2 className="w-4 h-4" />Take off</button>
            <button type="button" className="btn text-xs flex-col h-auto py-2" onClick={() => setPicked([])}><X className="w-4 h-4" />Clear</button>
          </div>
        )}
      </div>
    ) : (
      <div className="flex flex-col gap-2">
        {problems.length > 0 && <p className="text-xs" style={{ color: "var(--danger)" }} role="alert">{problems[0].message}</p>}
        {saveError && <p className="text-xs" style={{ color: "var(--danger)" }} role="alert">{saveError}</p>}
        {busyBatch && <p className="text-xs" style={{ color: "var(--warning-text)" }}>This batch is still being worked on. You can look, but Save waits until it finishes.</p>}
        <div className="flex gap-2">
          <button type="button" className="btn text-sm" disabled={!history.length || saving} onClick={undo}><RotateCcw className="w-4 h-4" /> Undo</button>
          <button type="button" className="btn btn-primary text-sm flex-1" disabled={!canSave} onClick={() => void save()} data-testid="check-save">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {changed ? "Save" : confirms ? `Mark ${confirms} checked` : "No changes"}
          </button>
        </div>
      </div>
    )
  ) : null;

  return (
    <Sheet open={open} onClose={() => void close()} title="Check photos" footer={footer} wide>
      {loading && <Loader2 className="w-5 h-5 animate-spin" />}
      {loadError && (
        <div className="flex flex-col gap-2">
          <p className="text-sm" style={{ color: "var(--danger)" }}>{loadError}</p>
          <button type="button" className="btn text-sm self-start" onClick={() => void load()}>Try again</button>
        </div>
      )}
      {!loading && !loadError && layout && original === null && (
        <div className="flex flex-col gap-2">
          <p className="text-sm">Reload to see this batch as it is now.</p>
          <button type="button" className="btn text-sm self-start" onClick={() => void load()}>Reload</button>
        </div>
      )}
      {!loading && !loadError && layout && original && (
        <div className="flex flex-col gap-3">
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Tap photos to pick them, then use the buttons below. Nothing changes until you tap Save. Listed items are locked.
          </p>
          <div className="flex gap-2">
            <button type="button" className={`btn text-xs ${onlyDoubtful ? "btn-primary" : ""}`} onClick={() => setOnlyDoubtful(true)}>To look at ({doubtfulKeys.size})</button>
            <button type="button" className={`btn text-xs ${!onlyDoubtful ? "btn-primary" : ""}`} onClick={() => setOnlyDoubtful(false)}>All items ({items.length})</button>
          </div>
          {shown.length === 0 && <p className="text-sm">Nothing looks off. Tap &quot;All items&quot; to check every item anyway.</p>}
          {shown.map((it) => {
            const i = items.indexOf(it);
            const inf = info.get(it.key);
            const isOpen = expanded.has(it.key) || !it.draftId;
            const next = items[i + 1];
            const over = it.photos.length > MAX_ITEM_PHOTOS;
            return (
              <div key={it.key} className="flex flex-col gap-2">
                <div className="card p-3 flex flex-col gap-2" data-testid="check-item">
                  <button type="button" className="flex items-center gap-2 text-left min-h-[44px]" onClick={() => toggleExpand(it.key)} aria-expanded={isOpen}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- the seller's own photo, small */}
                    <img src={it.photos[0]} alt="" className="w-10 h-10 rounded object-cover shrink-0" loading="lazy" decoding="async" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-sm font-semibold truncate">Item {i + 1}{inf?.sku ? ` · SKU ${inf.sku}` : it.draftId ? "" : " · new"} · {it.photos.length} photo{it.photos.length === 1 ? "" : "s"}</span>
                      <span className="block text-xs truncate" style={{ color: "var(--text-secondary)" }}>{inf?.title ?? "New item: the AI names it after Save"}</span>
                    </span>
                    {it.locked && <span className="text-xs flex items-center gap-1 shrink-0" style={{ color: "var(--text-secondary)" }}><Lock className="w-3.5 h-3.5" />{it.locked[0].toUpperCase() + it.locked.slice(1)}</span>}
                  </button>
                  {(over || inf?.note) && (
                    <p className="text-xs flex items-start gap-1" style={{ color: over ? "var(--danger)" : "var(--warning-text)" }}>
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      {over ? `${it.photos.length} photos: eBay allows ${MAX_ITEM_PHOTOS}. Split it or move some.` : inf?.note}
                    </p>
                  )}
                  {isOpen && (
                    <div className="grid grid-cols-4 gap-1.5">
                      {it.photos.map((p, k) => {
                        const on = picked.includes(p);
                        const unsure = unsureAll.has(p);
                        return (
                          <div key={p} className="relative">
                            <button type="button" onClick={() => togglePick(p, it)} disabled={!!it.locked} aria-pressed={on}
                              className="block w-full aspect-square rounded-lg overflow-hidden"
                              style={{ outline: on ? "3px solid var(--accent)" : unsure ? "3px solid var(--warning-text)" : "none", outlineOffset: "-3px", opacity: it.locked ? 0.6 : 1 }}>
                              {/* eslint-disable-next-line @next/next/no-img-element -- the seller's own photo */}
                              <img src={p} alt={`Item ${i + 1} photo ${k + 1}`} className="w-full h-full object-cover" loading="lazy" decoding="async" />
                            </button>
                            {k === 0 && <span className="absolute top-1 left-1 text-[10px] px-1 rounded" style={{ background: "var(--glass-strong)" }}>Cover</span>}
                            {on && <span className="absolute top-1 right-1 w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center text-white" style={{ background: "var(--accent)" }}>{picked.indexOf(p) + 1}</span>}
                            {!it.locked && k > 0 && !picked.length && (
                              <button type="button" className="absolute bottom-1 right-1 w-7 h-7 rounded-full flex items-center justify-center" style={{ background: "var(--glass-strong)" }}
                                aria-label="A new item starts here" title="A new item starts here" onClick={() => apply(splitAt(layout, p))}>
                                <Scissors className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {unsureAll.size > 0 && isOpen && it.photos.some((p) => unsureAll.has(p)) && (
                    <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Amber ring: the AI wasn&apos;t sure an item starts there. ✂ = a new item starts at that photo.</p>
                  )}
                </div>
                {next && (!onlyDoubtful || doubtfulKeys.has(next.key)) && (
                  <div className="flex items-center gap-2 px-1" data-testid="item-divider">
                    <span className="flex-1 h-[3px] rounded" style={{ background: "var(--text-secondary)", opacity: 0.35 }} />
                    <span className="text-xs font-semibold" style={{ color: "var(--text-secondary)" }}>Item {i + 1} ends · Item {i + 2} starts</span>
                    <button type="button" className="btn text-xs px-2 py-1" disabled={!!it.locked || !!next.locked} onClick={() => apply(joinWithNext(layout, it.key))}>Join</button>
                    <span className="flex-1 h-[3px] rounded" style={{ background: "var(--text-secondary)", opacity: 0.35 }} />
                  </div>
                )}
              </div>
            );
          })}
          {layout.removed.length > 0 && (
            <div className="card p-3 flex flex-col gap-2">
              <p className="text-sm font-semibold">Taken off ({layout.removed.length})</p>
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Not on any item. Tap one to put it back.</p>
              <div className="grid grid-cols-4 gap-1.5">
                {layout.removed.map((p) => {
                  const home = homeOf.get(p);
                  const target = items.find((it) => it.key === home && !it.locked) ?? items.find((it) => !it.locked);
                  return (
                    <button key={p} type="button" className="block w-full aspect-square rounded-lg overflow-hidden" disabled={!target} onClick={() => target && apply(restorePhoto(layout, p, target.key))} aria-label="Put back">
                      {/* eslint-disable-next-line @next/next/no-img-element -- the seller's own photo */}
                      <img src={p} alt="" className="w-full h-full object-cover opacity-60" loading="lazy" decoding="async" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      <PhotoViewer photos={viewer?.photos ?? []} index={viewer ? viewer.index : null} onClose={() => setViewer(null)} />
    </Sheet>
  );
}
