"use client";

// "Refresh listing" for one live item (draft editor). Re-runs the current
// pipeline, shows every proposed change, lets Sel untick or edit, and only
// then revises the live listing in place. Never sends by itself.
import { useEffect, useRef, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import Sheet from "@/components/Sheet";
import RefreshChangeRows from "@/components/RefreshChangeRows";
import { confirmAction } from "@/lib/confirm";
import { enhancePhoto } from "@/lib/photo-enhance-client";
import { uploadThumbnail } from "@/lib/storage";
import { defaultTicks, pickChanges, summarizeChanges, type ChangeKey, type RefreshPlan } from "@/lib/listing-refresh";
import { applyRefreshChanges, fetchRefreshPlan, photoChange, proposePhotos, uploadPhotoProposal, type PhotoProposal } from "@/lib/listing-refresh-client";

export default function RefreshListingSheet({ draftId, open, onClose, onDone }: { draftId: string; open: boolean; onClose: () => void; onDone: () => void }) {
  const [plan, setPlan] = useState<RefreshPlan | null>(null);
  const [photos, setPhotos] = useState<PhotoProposal | null>(null);
  const [ticks, setTicks] = useState<Set<ChangeKey>>(new Set());
  const [title, setTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const sentOnce = useRef(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    sentOnce.current = false;
    /* eslint-disable react-hooks/set-state-in-effect -- reset on open, then load */
    setPlan(null); setPhotos(null); setError(null); setResult(null); setLoading(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    (async () => {
      const r = await fetchRefreshPlan(draftId).catch((e: Error) => ({ error: e.message, plan: undefined }));
      if (!alive) return;
      if (!r.plan) { setError(r.error ?? "Couldn't prepare the refresh."); setLoading(false); return; }
      const p = r.plan;
      const ph = p.imported ? null : await proposePhotos(p.photoUrls, (u) => enhancePhoto(u, { fix: true })).catch(() => null);
      if (!alive) return;
      const withPhotos: RefreshPlan = ph ? { ...p, changes: [...p.changes, photoChange(ph)] } : p;
      setPlan(withPhotos);
      setPhotos(ph);
      setTicks(defaultTicks(withPhotos.changes));
      setTitle(p.proposal.title ?? withPhotos.changes.find((c) => c.key === "title")?.after ?? "");
      setLoading(false);
    })();
    return () => { alive = false; };
  }, [open, draftId]);

  const toggle = (k: ChangeKey) => setTicks((t) => { const n = new Set(t); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  async function send(force = false) {
    if (!plan || sending || sentOnce.current) return;
    setSending(true);
    setError(null);
    try {
      const changes = pickChanges(plan.proposal, [...ticks].filter((k) => k !== "photos"));
      if (changes.title !== undefined) changes.title = title;
      if (ticks.has("photos") && photos) changes.photos = await uploadPhotoProposal(photos, uploadThumbnail);
      const r = await applyRefreshChanges(draftId, changes, plan.baseHash, force);
      if (r.conflict) {
        setSending(false);
        if (await confirmAction({ title: "This listing was changed on eBay", message: "It was edited (maybe in the eBay app) after this preview. Update anyway with the ticked changes?", confirmLabel: "Update anyway", destructive: true })) return send(true);
        setError("Not sent. Close and open Refresh listing again to see eBay's current version.");
        return;
      }
      if (r.connect) throw new Error("Connect eBay in Settings first.");
      if (!r.success) throw new Error(r.error ?? "Update failed.");
      sentOnce.current = true;
      setResult([r.unchanged ? "Already up to date on eBay." : "Updated on eBay — same item number, watchers and sales kept.", ...(r.skipped ?? []), r.warning ?? ""].filter(Boolean).join(" "));
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const count = plan ? plan.changes.filter((c) => ticks.has(c.key)).length : 0;
  const titleBad = ticks.has("title") && (!title.trim() || [...title.normalize("NFC")].length > 80);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="Refresh listing"
      wide
      footer={plan && !result ? (
        <div className="flex flex-col gap-1">
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{summarizeChanges(plan.changes, ticks)}</p>
          <button type="button" className="btn-primary w-full" disabled={!count || sending || titleBad} onClick={() => send()}>
            {sending ? <><Loader2 className="w-4 h-4 inline animate-spin" /> Updating…</> : `Update on eBay (${count} change${count === 1 ? "" : "s"})`}
          </button>
        </div>
      ) : undefined}
    >
      <p className="text-xs mb-3" style={{ color: "var(--text-secondary)" }}>
        <Sparkles className="w-3.5 h-3.5 inline" /> Re-checked with today&apos;s listing rules. Nothing is sent until you tap Update. Price, quantity and policies stay as they are unless you tick them.
      </p>
      {loading && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Re-checking this listing…</p>}
      {error && <p className="text-sm mb-2" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
      {result && <p className="text-sm mb-2" role="status" style={{ color: "var(--success)" }}>{result}</p>}
      {plan && plan.notes.length > 0 && !result && (
        <ul className="text-xs mb-2" style={{ color: "var(--text-tertiary)" }}>{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      )}
      {plan && !result && (
        <RefreshChangeRows plan={plan} ticks={ticks} onToggle={toggle} title={title} onTitle={setTitle} photos={photos} disabled={sending} />
      )}
    </Sheet>
  );
}
