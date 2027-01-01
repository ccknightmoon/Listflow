"use client";

// Clean up listings (Jan 1, 2027): what's wrong on live listings, in groups
// to OK. Nothing changes on eBay until "Update N on eBay" is tapped. Reading
// and sending run on the server, so the app can be closed.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ExternalLink, Loader2, Pencil, RotateCw, Sparkles, Undo2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { goBack } from "@/lib/back-nav";
import Fold from "@/components/Fold";
import Sheet from "@/components/Sheet";
import Toast from "@/components/Toast";
import { KIND_LABEL, KIND_ORDER, type FixKind } from "@/lib/listing-cleanup";
import type { CleanupCard, CleanupView } from "@/lib/listing-cleanup-store";

const FIRST = 25;
/** Rows shown at a time in a group: everything that gets sent has been on screen. */
const PAGE = 25;
const POLL_MS = 4_000;
/** Nothing moved for this long while work waits: start the worker again. */
const STUCK_MS = 25_000;

type Resp = CleanupView | { available: false };
const MUTED = { color: "var(--text-secondary)" } as const;

/** "about $7": two cents an item, said as a guess. */
const costGuess = (n: number) => (n * 0.02 < 1 ? "under $1" : `about $${Math.round(n * 0.02)}`);

export default function CleanupPage() {
  const router = useRouter();
  const [data, setData] = useState<Resp | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  /** Ticks the seller changed; anything else follows "sure". */
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [shown, setShown] = useState<Partial<Record<FixKind, number>>>({});
  const [photo, setPhoto] = useState<CleanupCard | null>(null);
  const [edit, setEdit] = useState<{ card: CleanupCard; brand: string; size: string; error: string | null } | null>(null);
  const moved = useRef({ key: "", at: 0 });

  const load = useCallback(async (quick = false) => {
    try {
      const d = await apiFetch<Resp>(`/api/cleanup${quick ? "?quick=1" : ""}`);
      setFailed(false);
      // A quick answer doesn't count what's left to check: keep the last count.
      setData((prev) => (quick && d.available && prev?.available ? { ...d, toCheck: prev.toCheck } : d));
      return d;
    } catch {
      if (!quick) setFailed(true);
      return null;
    }
  }, []);

  const view = data?.available ? data : null;
  const working = view ? view.working.reading + view.working.sending + view.working.undoing : 0;
  const waiting = !!view?.pausedUntil && view.working.sending + view.working.undoing === 0;

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!working || waiting) return;
    const t = setInterval(async () => {
      if (document.hidden) return;
      const d = await load(true);
      if (!d?.available) return;
      const key = JSON.stringify(d.working);
      if (key !== moved.current.key) moved.current = { key, at: Date.now() };
      else if (Date.now() - moved.current.at > STUCK_MS) {
        moved.current.at = Date.now();
        void apiFetch("/api/cleanup", { method: "POST", body: JSON.stringify({ action: "go" }), headers: { "Content-Type": "application/json" } }).catch(() => null);
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [working, waiting, load]);

  async function post(body: Record<string, unknown>, done?: string, full = false): Promise<string | null> {
    setBusy(true);
    try {
      await apiFetch("/api/cleanup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => {
        const e = (r as { error?: string } | null)?.error;
        if (e) throw new Error(e);
      });
      if (done) setToast(done);
      await load(!full);
      return null;
    } catch (e) {
      return (e as Error).message;
    } finally {
      setBusy(false);
    }
  }
  const act = async (body: Record<string, unknown>, done?: string, full = false) => {
    const err = await post(body, done, full);
    if (err) setToast(err);
  };

  const ticked = (c: CleanupCard) => ticks[c.id] ?? c.sure;
  const check = view?.toCheck;

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[900px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-10">
      <div className="flex items-center gap-3 mb-4">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-xl font-medium">Clean up listings</h1>
          <p className="text-xs" style={MUTED}>Nothing changes on eBay until you tap Update.</p>
        </div>
      </div>

      {!data && !failed && <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Looking over your live listings…</p>}
      {failed && !data && <p className="card p-3 text-sm">Couldn&apos;t load. <button type="button" className="underline min-h-[44px]" onClick={() => void load()}>Try again</button></p>}
      {data && !data.available && <p className="card p-3 text-sm">Clean up isn&apos;t set up yet.</p>}

      {view && (
        <div className="flex flex-col gap-3">
          {!!check?.total && (
            <section className="card p-4" data-testid="to-check">
              <h2 className="text-base font-semibold">{check.total.toLocaleString("en-US")} {view.ready.length || view.done.length ? "more " : ""}live listing{check.total === 1 ? "" : "s"} could use a fix</h2>
              <ul className="text-sm mt-2 flex flex-col gap-1">
                {KIND_ORDER.filter((k) => check.byKind[k]).map((k) => (
                  <li key={k} className="flex justify-between gap-3"><span>{KIND_LABEL[k].title}</span><span className="font-semibold">{check.byKind[k]}</span></li>
                ))}
              </ul>
              <p className="text-xs mt-3" style={MUTED}>
                Listflow reads the tag in each item&apos;s photos and suggests the fix. That uses AI: {check.total > FIRST ? `a rough guess is ${costGuess(check.withPhotos)} for all of them, once.` : "a few cents."} You can close the app while it works.
              </p>
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" className="btn btn-primary text-sm px-4" disabled={busy} onClick={() => void act({ action: "check", limit: FIRST }, undefined, true)} data-testid="check-first">
                  <Sparkles className="w-4 h-4" /> Check {check.total > FIRST ? `the ${view.ready.length || view.done.length ? "next" : "first"} ${FIRST}` : "them"}
                </button>
                {check.total > FIRST && <button type="button" className="btn text-sm px-4" disabled={busy} onClick={() => void act({ action: "check", limit: 2000 }, undefined, true)} data-testid="check-all">Check all {check.total.toLocaleString("en-US")}</button>}
              </div>
            </section>
          )}

          {working > 0 && (
            <p className="card p-3 text-sm flex items-start gap-2" role="status" data-testid="working">
              {!waiting && <Loader2 className="w-4 h-4 animate-spin flex-none mt-0.5" />}
              <span>
                {view.working.sending > 0 && <span className="block">Updating eBay: {view.working.sending} to go.</span>}
                {view.working.undoing > 0 && <span className="block">Putting back: {view.working.undoing} to go.</span>}
                {view.working.reading > 0 && <span className="block">{waiting ? view.pauseReason ?? "Paused for now. It carries on by itself." : `Reading tags: ${view.working.reading} to go.`}</span>}
                {!waiting && <span className="block text-xs" style={MUTED}>You can close the app.</span>}
              </span>
            </p>
          )}

          {KIND_ORDER.map((k) => {
            const all = view.ready.filter((c) => c.kind === k);
            if (!all.length) return null;
            const rows = all.slice(0, shown[k] ?? PAGE);
            const ids = rows.filter(ticked).map((c) => c.id);
            return (
              <section key={k} className="card p-3" data-testid={`group-${k}`}>
                <h2 className="text-base font-semibold">{KIND_LABEL[k].title} <span style={MUTED}>({all.length})</span></h2>
                <p className="text-xs mt-0.5" style={MUTED}>{KIND_LABEL[k].why}{rows.some((c) => !c.sure) ? " Unticked ones need your eye first." : ""}</p>
                <ul className="mt-1 flex flex-col divide-y divide-[color:var(--glass-line)]">
                  {rows.map((c) => (
                    <Row key={c.id} c={c} on={ticked(c)} onTick={() => setTicks((t) => ({ ...t, [c.id]: !ticked(c) }))} onPhoto={() => setPhoto(c)}
                      onEdit={c.brand || c.size ? () => setEdit({ card: c, brand: c.brand ?? "", size: c.size ?? "", error: null }) : undefined}
                      onSkip={() => void act({ action: "skip", ids: [c.id] })} busy={busy} />
                  ))}
                </ul>
                {all.length > rows.length && <button type="button" className="text-sm underline min-h-[44px]" onClick={() => setShown((s) => ({ ...s, [k]: rows.length + PAGE }))}>Show {Math.min(PAGE, all.length - rows.length)} more</button>}
                <button type="button" className="btn btn-primary w-full mt-2" disabled={busy || !ids.length} onClick={() => void act({ action: "approve", ids })} data-testid={`approve-${k}`}>
                  Update {ids.length} on eBay
                </button>
              </section>
            );
          })}

          {!check?.total && !working && !view.ready.length && !view.failed.length && (
            <p className="card p-4 text-sm" data-testid="all-clean">{view.look.length ? "Nothing waiting for your OK. A few below need your eye." : "Your live listings look clean."}</p>
          )}

          {view.failed.length > 0 && (
            <Fold title={`Didn't go through (${view.failed.length})`} summary="Why, and Try again" defaultOpen testId="failed">
              <ul className="flex flex-col divide-y divide-[color:var(--glass-line)]">
                {view.failed.map((c) => {
                  // Changed on eBay since, or never worked out: look at it afresh. Otherwise the same approved change goes again.
                  const fresh = !c.lines.length || /changed on eBay since/.test(c.error ?? "");
                  return <Plain key={c.id} c={c} text={c.error} action={{ label: fresh ? "Check again" : "Try again", run: () => void act({ action: fresh ? "again" : "resend", ids: [c.id] }) }} busy={busy} lines />;
                })}
              </ul>
            </Fold>
          )}
          {view.look.length > 0 && (
            <Fold title={`Check these yourself (${view.look.length})`} summary="The photos couldn't settle it" testId="look">
              <ul className="flex flex-col divide-y divide-[color:var(--glass-line)]">
                {view.look.map((c) => <Plain key={c.id} c={c} text={c.notes.join(" ")} action={{ label: "It's fine", run: () => void act({ action: "skip", ids: [c.id] }) }} busy={busy} />)}
              </ul>
            </Fold>
          )}
          {view.done.length > 0 && (
            <Fold title={`Updated on eBay (${view.done.length})`} summary="Undo works for 7 days" testId="done">
              <ul className="flex flex-col divide-y divide-[color:var(--glass-line)]">
                {view.done.slice(0, 200).map((c) => <Plain key={c.id} c={c} text={c.error} action={c.canUndo ? { label: "Undo", run: () => void act({ action: "undo", ids: [c.id] }) } : undefined} busy={busy} lines />)}
              </ul>
            </Fold>
          )}
          {view.nothing.length > 0 && (
            <Fold title={`Left alone (${view.nothing.length})`} summary="No readable tag in the photos" testId="nothing">
              <ul className="flex flex-col divide-y divide-[color:var(--glass-line)]">
                {view.nothing.slice(0, 400).map((c) => <Plain key={c.id} c={c} text={c.notes.join(" ")} action={{ label: "Check again", run: () => void act({ action: "again", ids: [c.id] }) }} busy={busy} />)}
              </ul>
            </Fold>
          )}
          {view.skipped.length > 0 && (
            <Fold title={`Skipped (${view.skipped.length})`} testId="skipped">
              <ul className="flex flex-col divide-y divide-[color:var(--glass-line)]">
                {view.skipped.map((c) => <Plain key={c.id} c={c} action={{ label: c.lines.length ? "Put back" : "Check again", run: () => void act({ action: c.lines.length ? "back" : "again", ids: [c.id] }) }} busy={busy} />)}
              </ul>
            </Fold>
          )}
        </div>
      )}

      <Sheet open={!!photo} onClose={() => setPhoto(null)} title={photo?.tagPhoto ? "The tag" : "Photo"}>
        {photo && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.tagPhoto ?? photo.thumbnail ?? ""} alt={photo.tagPhoto ? "Tag photo" : photo.title} className="w-full max-h-[60vh] object-contain rounded-lg" />
            <Lines c={photo} />
          </>
        )}
      </Sheet>
      <Sheet open={!!edit} onClose={() => setEdit(null)} title="Correct it" footer={edit ? (
        <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={async () => {
          const err = await post({ action: "edit", ids: [edit.card.id], brand: edit.brand, size: edit.size });
          if (err) setEdit({ ...edit, error: err });
          else { setTicks((t) => ({ ...t, [edit.card.id]: true })); setEdit(null); }
        }}>Save</button>
      ) : undefined}>
        {edit && (
          <div className="flex flex-col gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {edit.card.tagPhoto && <img src={edit.card.tagPhoto} alt="Tag photo" className="w-full max-h-[35vh] object-contain rounded-lg" />}
            {edit.card.brand !== null && <label className="text-sm">Brand<input className="input mt-1" value={edit.brand} maxLength={65} onChange={(e) => setEdit({ ...edit, brand: e.target.value, error: null })} /></label>}
            {edit.card.size !== null && <label className="text-sm">Size<input className="input mt-1" value={edit.size} maxLength={50} onChange={(e) => setEdit({ ...edit, size: e.target.value, error: null })} /></label>}
            {edit.error && <p className="text-sm" role="alert" style={{ color: "var(--danger)" }}>{edit.error}</p>}
          </div>
        )}
      </Sheet>
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </main>
  );
}

function Lines({ c }: { c: CleanupCard }) {
  return (
    <ul className="text-sm mt-1 flex flex-col gap-0.5">
      {c.lines.map((l) => (
        <li key={l.field} className="break-words">
          <span style={MUTED}>{l.field}: {l.field === "Title" ? "" : <><span className="line-through">{l.from}</span> → </>}</span>
          <span className="font-semibold">{l.to}</span>
        </li>
      ))}
    </ul>
  );
}

const Meta = ({ c }: { c: CleanupCard }) => (
  <p className="text-xs" style={MUTED}>
    {c.sku ? `SKU ${c.sku}` : ""}{c.sku && c.price ? " · " : ""}{c.price ? `$${c.price.toFixed(2)}` : ""}{" "}
    <a href={`https://www.ebay.com/itm/${c.listingId}`} target="_blank" rel="noreferrer" className="relative underline inline-flex items-center gap-0.5 before:absolute before:-inset-3 before:content-['']">eBay <ExternalLink className="w-3 h-3" /></a>
  </p>
);

function Row({ c, on, onTick, onPhoto, onEdit, onSkip, busy }: { c: CleanupCard; on: boolean; onTick: () => void; onPhoto: () => void; onEdit?: () => void; onSkip: () => void; busy: boolean }) {
  return (
    <li className="py-3 flex items-start gap-3" data-testid="fix-row">
      <label className="flex-none w-7 min-h-[72px] flex items-center justify-center cursor-pointer">
        <input type="checkbox" className="w-5 h-5" checked={on} onChange={onTick} aria-label={`Update ${c.title}`} />
      </label>
      <button type="button" onClick={onPhoto} className="flex-none" aria-label={c.tagPhoto ? "See the tag" : "See the photo"}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={c.tagPhoto ?? c.thumbnail ?? ""} alt="" loading="lazy" className="w-[72px] h-[72px] rounded-lg object-cover" style={{ background: "var(--glass)" }} />
      </button>
      <div className="flex-1 min-w-0">
        <p className="text-sm">{c.title}</p>
        <Meta c={c} />
        <Lines c={c} />
        {c.notes.map((n) => <p key={n} className="text-xs mt-1" style={{ color: c.sure ? "var(--text-secondary)" : "var(--warning-text)" }}>{n}</p>)}
        <div className="flex gap-5 mt-1">
          {onEdit && <button type="button" className="text-sm min-h-[44px] inline-flex items-center gap-1" style={{ color: "var(--accent-text)" }} onClick={onEdit}><Pencil className="w-3.5 h-3.5" /> Edit</button>}
          <button type="button" className="text-sm min-h-[44px]" style={MUTED} disabled={busy} onClick={onSkip}>Skip</button>
        </div>
      </div>
    </li>
  );
}

function Plain({ c, text, action, busy, lines }: { c: CleanupCard; text?: string | null; action?: { label: string; run: () => void }; busy: boolean; lines?: boolean }) {
  return (
    <li className="py-2 flex items-start gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={c.tagPhoto ?? c.thumbnail ?? ""} alt="" loading="lazy" className="w-12 h-12 rounded-lg object-cover flex-none" style={{ background: "var(--glass)" }} />
      <div className="flex-1 min-w-0">
        <p className="text-sm">{c.title}</p>
        <Meta c={c} />
        {lines && <Lines c={c} />}
        {text && <p className="text-xs mt-0.5" style={{ color: "var(--warning-text)" }}>{text}</p>}
        <div className="flex gap-5">
          <Link href={`/drafts/${c.id}?from=/cleanup`} className="text-sm min-h-[44px] inline-flex items-center" style={{ color: "var(--accent-text)" }}>Open</Link>
          {action && <button type="button" className="text-sm min-h-[44px] inline-flex items-center gap-1" style={{ color: "var(--accent-text)" }} disabled={busy} onClick={action.run}>{action.label === "Undo" ? <Undo2 className="w-3.5 h-3.5" /> : action.label.includes("again") ? <RotateCw className="w-3.5 h-3.5" /> : null} {action.label}</button>}
        </div>
      </div>
    </li>
  );
}
