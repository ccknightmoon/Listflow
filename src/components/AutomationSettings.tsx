"use client";

// Settings → Automation. Every switch here is OFF until the seller turns it
// on. Each group loads/saves on its own (/api/settings/automation), so a
// missing migration only hides that one group.
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { SKIP_LABELS, type AutoOfferSettings, type OfferPlan } from "@/lib/auto-offers";
import { formatMoney } from "@/lib/format";
import Switch from "@/components/Switch";
import AutomationScheduleCard from "@/components/AutomationScheduleCard";
import ApprovalModesCard from "@/components/approvals/ApprovalModesCard";
import { DEFAULT_SCHEDULE, RECOMMENDED_HOURS, hourLabel, type AutomationPart, type AutomationSchedule } from "@/lib/automation-schedule";
export { default as Switch } from "@/components/Switch";
import { confirmAction } from "@/lib/confirm";
import { AUTO_ACCEPT_RECOMMENDED_PCT } from "@/lib/offer-auto-accept";
import LadderEditor from "@/components/approvals/LadderEditor";

interface AgingS { enabled: boolean; mode: "price" | "sale" | "mixed"; steps: Array<{ days: number; percent: number }> }
interface AutomationResponse {
  autoOffers: AutoOfferSettings | null;
  autoOffersLive: boolean;
  learnFixes: boolean | null;
  aging?: AgingS | null;
  promoted?: { enabled: boolean; adRate: number } | null;
  live?: { drops: boolean; sales: boolean; promoted: boolean };
  switches?: Array<{ env: string; label: string; on: boolean }>;
  schedule?: (AutomationSchedule & { timeZoneSet: boolean }) | null;
  recommendedHours?: Record<AutomationPart, number>;
  lastRuns?: Record<string, string> | null;
  paused?: boolean;
  defaultFloor?: { under50: number; over50: number } | null;
  noFloorCount?: number | null;
  offerAutoAcceptPct?: number | null;
  liveWithFloorCount?: number | null;
}
interface PreviewResponse { available: boolean; reason?: string; plan?: OfferPlan; log?: Array<{ ebay_listing_id: string; discount_percent: number; offer_price: number | null; status: string; created_at: string }> }


interface CorrectionsResponse { available: boolean; minRepeats?: number; corrections: Array<{ field: string; from: string; to: string; count: number }> }

function LearnedFixesList() {
  const [data, setData] = useState<CorrectionsResponse | null>(null);
  useEffect(() => {
    apiFetch<CorrectionsResponse>("/api/ai-corrections").then(setData, () => setData(null));
  }, []);
  if (!data?.available || data.corrections.length === 0) return null;
  const min = data.minRepeats ?? 2;
  return (
    <details className="mt-2 text-[11px]">
      <summary>Fixes seen so far ({data.corrections.length})</summary>
      <ul>
        {data.corrections.map((c) => (
          <li key={`${c.field}|${c.from}|${c.to}`} className="flex items-center gap-2 py-0.5">
            <span className="flex-1">{c.field.replace("_", " ")}: &ldquo;{c.from}&rdquo; → &ldquo;{c.to}&rdquo; ×{c.count}{c.count >= min ? " (applied)" : ""}</span>
            <button type="button" className="underline" onClick={async () => {
              await apiFetch("/api/ai-corrections", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) }).catch(() => null);
              setData({ ...data, corrections: data.corrections.filter((x) => x !== c) });
            }}>Forget</button>
          </li>
        ))}
      </ul>
      <button type="button" className="underline mt-1" style={{ color: "var(--danger)" }} onClick={async () => {
        if (!(await confirmAction({ title: "Forget everything Listflow learned?", message: "Your saved fixes and title examples are cleared. It starts learning again from your next edits.", confirmLabel: "Forget all", destructive: true }))) return;
        await apiFetch("/api/ai-corrections", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) }).catch(() => null);
        setData({ ...data, corrections: [] });
      }}>Forget all</button>
    </details>
  );
}

export default function AutomationSettings() {
  const [data, setData] = useState<AutomationResponse | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    apiFetch<AutomationResponse>("/api/settings/automation").then(setData, () => setMsg("Couldn't load automation settings."));
  }, []);

  async function save(body: Record<string, unknown>, next: AutomationResponse) {
    const prev = data;
    setData(next);
    try {
      await apiFetch("/api/settings/automation", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      setMsg("Saved ✓");
    } catch (e) {
      setData(prev);
      setMsg((e as Error).message);
    }
  }

  async function runPreview() {
    setPreviewing(true);
    try { setPreview(await apiFetch<PreviewResponse>("/api/auto-offers/preview")); }
    catch (e) { setPreview({ available: false, reason: (e as Error).message }); }
    finally { setPreviewing(false); }
  }

  const saveSchedule = (patch: Partial<AutomationSchedule>) => {
    if (!data?.schedule) return;
    void save({ schedule: patch }, { ...data, schedule: { ...data.schedule, ...patch, timeZoneSet: data.schedule.timeZoneSet || "timeZone" in patch } });
  };

  if (!data) return <p className="text-xs flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Loading…</p>;
  const a = data.autoOffers;
  const sched = data.schedule ?? DEFAULT_SCHEDULE;
  const setA = (patch: Partial<AutoOfferSettings>) => a && void save({ autoOffers: patch }, { ...data, autoOffers: { ...a, ...patch } });

  return (
    <div className="flex flex-col gap-3" data-testid="automation-settings">
      {data.paused && (
        <div className="card p-3 text-xs" role="status" data-testid="automations-paused" style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}>
          <p className="font-medium">Paused: nothing below runs.</p>
          <p>&ldquo;Pause all automations&rdquo; is on (Quick switches at the top of Settings). Turn it off to let these run again.</p>
        </div>
      )}
      <ApprovalModesCard />
      <AutomationScheduleCard schedule={data.schedule} recommended={data.recommendedHours ?? RECOMMENDED_HOURS} onChange={saveSchedule} lastRuns={data.lastRuns} />

      {/* Automatic offers to watchers */}
      <div className="card p-3">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <p className="text-sm font-medium">Automatic offers to watchers</p>
            <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>Once a day around {hourLabel(sched.offersHour)}, send an offer to people watching your items. If they don&apos;t buy, the next offer a week later is 5% deeper (once). Never below the item&apos;s floor or cost.</p>
            <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Tip: if eBay&apos;s own &ldquo;automated offers to watchers&rdquo; is on in Seller Hub (Marketing → Offers), turn it off there so buyers don&apos;t get two offers.</p>
          </div>
          {a && <Switch label="Automatic offers" checked={a.enabled} onChange={(v) => setA({ enabled: v })} />}
        </div>
        {!a ? (
          <p className="text-[11px] mt-2" style={{ color: "var(--text-tertiary)" }}>Not available yet.</p>
        ) : (
          <div className="mt-3 flex flex-col gap-2 text-xs" style={{ opacity: a.enabled ? 1 : 0.6 }}>
            <label className="flex items-center gap-2">Discount
              <select className="input py-1" value={a.percent} onChange={(e) => setA({ percent: Number(e.target.value) })}>
                {[5, 10, 15, 20, 25, 30].map((p) => <option key={p} value={p}>{p}%</option>)}
              </select>
              <span style={{ color: "var(--text-tertiary)" }}>(lowered automatically if it would go below floor/cost)</span>
            </label>
            <label className="flex items-center gap-2">Wait
              <select className="input py-1" value={a.minDays} onChange={(e) => setA({ minDays: Number(e.target.value) })}>
                {[0, 1, 3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
              </select> after listing, then at most every
              <select className="input py-1" value={a.repeatDays} onChange={(e) => setA({ repeatDays: Number(e.target.value) })}>
                {[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={a.allItems} onChange={(e) => setA({ allItems: e.target.checked })} />
              All live items (otherwise only items you tick &ldquo;Include in automatic offers&rdquo; on)
            </label>
            <p className="text-[11px] p-2 rounded" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>
              eBay also has its own &ldquo;Send automated offers&rdquo; (Seller Hub → Active listings). Don&apos;t use both on the same items, or buyers get two offers. Items need a floor or a cost so Listflow knows the lowest safe price.
            </p>
            {!data.autoOffersLive && (
              <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Switched off for the whole app right now, so this only shows a preview. Nothing is sent.</p>
            )}
            <button type="button" className="btn text-xs py-1.5 px-2.5 self-start" disabled={previewing} onClick={() => void runPreview()}>
              {previewing ? <Loader2 className="w-3 h-3 animate-spin" /> : null} Preview what would be sent (sends nothing)
            </button>
            {preview && (
              <div className="text-[11px]" data-testid="auto-offer-preview">
                {preview.reason && <p>{preview.reason}</p>}
                {preview.plan && (preview.plan.send.length === 0 ? <p>No offers would go out right now.</p> : (
                  <ul>{preview.plan.send.map((o) => <li key={o.listingId}>{o.title}: {o.discountPercent}% off {formatMoney(o.price)} → {formatMoney(o.offerPrice)}{o.limitedBy ? ` (limited by ${o.limitedBy})` : ""}</li>)}</ul>
                ))}
                {preview.plan && preview.plan.skipped.length > 0 && (
                  <details className="mt-1"><summary>{preview.plan.skipped.length} skipped</summary>
                    <ul>{preview.plan.skipped.map((s) => <li key={s.listingId}>{s.title}: {SKIP_LABELS[s.reason]}</li>)}</ul>
                  </details>
                )}
                {(preview.log?.length ?? 0) > 0 && (
                  <details className="mt-1"><summary>Recent automatic offers</summary>
                    <ul>{preview.log!.map((l, i) => <li key={i}>{l.created_at.slice(0, 10)} · {l.ebay_listing_id} · {l.discount_percent}% · {l.status}</li>)}</ul>
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Price drops for aging items */}
      <div className="card p-3" data-testid="aging-settings">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <p className="text-sm font-medium">Price drops for old listings</p>
            <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              Once a day around {hourLabel(sched.morningHour)}: {(data.aging?.steps ?? []).map((st) => `${st.days} days → ${st.percent}% off`).join(", ") || "30/45/60 days → 10/15/20% off"} (one step at a time, at least 2 weeks apart, oldest items first, off the original price). Never below the floor or cost; an item with neither uses a safe floor of 70% of its price (75% from $50).
            </p>
          </div>
          {data.aging && <Switch label="Price drops" checked={data.aging.enabled} onChange={(v) => void save({ aging: { enabled: v } }, { ...data, aging: { ...data.aging!, enabled: v } })} />}
        </div>
        {data.aging === null || data.aging === undefined ? (
          <p className="text-[11px] mt-2" style={{ color: "var(--text-tertiary)" }}>Not available yet.</p>
        ) : (
          <div className="mt-2 flex flex-col gap-1 text-xs" style={{ opacity: data.aging.enabled ? 1 : 0.6 }}>
            <label className="flex items-center gap-2"><input type="radio" name="dropmode" checked={data.aging.mode === "price"} onChange={() => void save({ aging: { mode: "price" } }, { ...data, aging: { ...data.aging!, mode: "price" } })} /> Lower the price quietly</label>
            <label className="flex items-center gap-2"><input type="radio" name="dropmode" checked={data.aging.mode === "mixed"} onChange={() => void save({ aging: { mode: "mixed" } }, { ...data, aging: { ...data.aging!, mode: "mixed" } })} /> Both (Recommended): quiet drops until 90 days, then an eBay sale buyers see as a crossed-out &ldquo;was&rdquo; price (needs the extra eBay permission; otherwise quiet drops)</label>
            <label className="flex items-center gap-2"><input type="radio" name="dropmode" checked={data.aging.mode === "sale"} onChange={() => void save({ aging: { mode: "sale" } }, { ...data, aging: { ...data.aging!, mode: "sale" } })} /> Run an eBay sale instead (buyers see the strikethrough “was” price; 14 days, then at least 30 days at full price before the next sale, so the “was” price is always real; needs the extra eBay permission)</label>
            <LadderEditor steps={data.aging.steps} onSave={(steps) => save({ aging: { steps } }, { ...data, aging: { ...data.aging!, steps } })} />
            <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>See exactly what would change under Business → Aging stock.</p>
            {data.live && !(data.aging.mode === "price" ? data.live.drops : data.aging.mode === "sale" ? data.live.sales : data.live.drops || data.live.sales) && (
              <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>{data.aging.mode === "price" ? "Price drops are" : "eBay sales are"} switched off for the whole app right now, so no prices change.</p>
            )}
          </div>
        )}
      </div>

      {/* Safe floor for items with neither a floor nor a cost (review item 4) */}
      {data.defaultFloor !== undefined && (
        <div className="card p-3" data-testid="default-floor">
          <div className="flex items-center gap-3">
            <div className="flex-1">
              <p className="text-sm font-medium">Safe floor for items without one</p>
              <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                Price drops and offers never go below an item&apos;s offer floor or cost. Items with neither use this instead: {data.defaultFloor ? `${data.defaultFloor.under50}% of the price under $50, ${data.defaultFloor.over50}% from $50` : "70% under $50, 75% from $50"} (Recommended). Turn it off and those items are skipped.
              </p>
              {typeof data.noFloorCount === "number" && data.noFloorCount > 0 && (
                <p className="text-[11px] mt-1 font-medium" style={{ color: data.defaultFloor ? "var(--text-secondary)" : "var(--warning-text)" }}>
                  {data.noFloorCount.toLocaleString("en-US")} live item{data.noFloorCount === 1 ? " has" : "s have"} no floor or cost{data.defaultFloor ? ", so they use this safe floor." : ": blocked from price drops and offers."}
                </p>
              )}
            </div>
            <Switch label="Safe floor" checked={!!data.defaultFloor} onChange={(v) => void save({ defaultFloor: v ? { under50: 70, over50: 75 } : false }, { ...data, defaultFloor: v ? { under50: 70, over50: 75 } : null })} />
          </div>
        </div>
      )}

      {/* Best Offer auto-accept (plan item 23) */}
      {data.offerAutoAcceptPct !== undefined && <AutoAcceptCard data={data} save={save} />}

      {/* Promoted listings */}
      <div className="card p-3" data-testid="promoted-settings">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <p className="text-sm font-medium">Promoted listings</p>
            <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              Puts your Listflow items in one eBay ad campaign. You pay only when an item sells through the ad:
              at {data.promoted?.adRate ?? 3}% a $30 sale (with shipping) costs ${(30 * (data.promoted?.adRate ?? 3) / 100).toFixed(2)}.
            </p>
          </div>
          {data.promoted && <Switch label="Promoted listings" checked={data.promoted.enabled} onChange={(v) => void save({ promoted: { enabled: v } }, { ...data, promoted: { ...data.promoted!, enabled: v } })} />}
        </div>
        {data.promoted ? (
          <label className="flex items-center gap-2 text-xs mt-2">Ad rate
            <select className="input py-1" value={data.promoted.adRate} onChange={(e) => void save({ promoted: { adRate: Number(e.target.value) } }, { ...data, promoted: { ...data.promoted!, adRate: Number(e.target.value) } })}>
              {[2, 2.5, 3, 4, 5, 6, 8, 10].map((r) => <option key={r} value={r}>{r}%</option>)}
            </select>
            {data.live && !data.live.promoted && <span style={{ color: "var(--text-tertiary)" }}>(switched off for the whole app right now, so nothing is promoted)</span>}
          </label>
        ) : (
          <p className="text-[11px] mt-2" style={{ color: "var(--text-tertiary)" }}>Not available yet.</p>
        )}
      </div>

      {/* Learn my fixes */}
      <div className="card p-3 flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-medium">Learn my fixes</p>
          <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            When you correct the same AI value twice (e.g. brand &ldquo;Polo RL&rdquo; → &ldquo;Polo Ralph Lauren&rdquo;), new items get your fix automatically. Brand, color, material, style, pattern, type, neckline, sleeve and fit only — never size, condition or price.
          </p>
          {data.learnFixes === null && <p className="text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>Not available yet.</p>}
          {data.learnFixes !== null && <LearnedFixesList />}
        </div>
        {data.learnFixes !== null && <Switch label="Learn my fixes" checked={data.learnFixes} onChange={(v) => void save({ learnFixes: v }, { ...data, learnFixes: v })} />}
      </div>
      {data.switches && (
        <details className="text-[11px]" data-testid="server-switches">
          <summary>App-wide switches (for the app owner)</summary>
          <ul className="mt-1">{data.switches.map((s) => <li key={s.env}>{s.on ? "● On" : "○ Off"} — {s.label} <code>{s.env}</code></li>)}</ul>
        </details>
      )}
      {msg && <p className="text-[11px]" role="status" style={{ color: "var(--text-tertiary)" }}>{msg}</p>}
    </div>
  );
}

function AutoAcceptCard({ data, save }: { data: AutomationResponse; save: (body: Record<string, unknown>, next: AutomationResponse) => Promise<void> }) {
  const pct = data.offerAutoAcceptPct ?? null;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const live = data.liveWithFloorCount ?? 0;

  async function bulk(remove: boolean) {
    const ok = await confirmAction({
      title: remove ? "Remove auto-accept from live listings?" : `Auto-accept ${pct}% offers on live listings?`,
      message: remove
        ? `Takes auto-accept off up to ${live} live listing${live === 1 ? "" : "s"} with Best Offer on. Offers will wait for you again.`
        : `eBay will accept any offer at ${pct}% of the price or more on up to ${live} live listing${live === 1 ? "" : "s"} with Best Offer on. Only the auto-accept price changes. Items where ${pct}% isn't above the floor are skipped.`,
      confirmLabel: remove ? "Remove" : "Apply",
    });
    if (!ok) return;
    setBusy(true);
    setNote(null);
    let offset: number | null = 0, done = 0, skipped = 0, failed = 0;
    try {
      while (offset !== null) {
        const r: { done: number; skipped: number; failed: unknown[]; next: number | null; rateLimited?: boolean } = await apiFetch("/api/listings/auto-accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirm: true, remove, offset }) });
        done += r.done; skipped += r.skipped; failed += r.failed.length;
        offset = r.next;
        setNote(`Working… ${done} done so far`);
      }
      setNote(`${done} updated on eBay${skipped ? `, ${skipped} skipped (floor too close to the price)` : ""}${failed ? `, ${failed} eBay refused` : ""}.`);
    } catch (e) {
      setNote(`${done} updated, then it stopped: ${(e as { data?: { error?: string } }).data?.error || (e as Error).message}. Tap again later to finish.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-3" data-testid="auto-accept-settings">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <p className="text-sm font-medium">Accept good offers automatically</p>
          <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            eBay accepts any offer at this share of the price or more, even overnight. Always above your floor. New and updated listings get it. Recommended: {AUTO_ACCEPT_RECOMMENDED_PCT}%.
          </p>
        </div>
        <Switch label="Auto-accept offers" checked={pct != null} onChange={(v) => void save({ offerAutoAcceptPct: v ? AUTO_ACCEPT_RECOMMENDED_PCT : null }, { ...data, offerAutoAcceptPct: v ? AUTO_ACCEPT_RECOMMENDED_PCT : null })} />
      </div>
      {pct != null && (
        <div className="mt-2 flex items-center gap-2">
          <label htmlFor="aa-pct" className="text-xs">Accept at</label>
          <select id="aa-pct" className="input text-base py-1.5 w-auto" value={pct} onChange={(e) => { const v = Number(e.target.value); void save({ offerAutoAcceptPct: v }, { ...data, offerAutoAcceptPct: v }); }}>
            {[80, 85, 88, 90, 92, 95].map((v) => <option key={v} value={v}>{v}%{v === AUTO_ACCEPT_RECOMMENDED_PCT ? " (Recommended)" : ""}</option>)}
          </select>
          <span className="text-xs" style={{ color: "var(--text-secondary)" }}>of the price</span>
        </div>
      )}
      {live > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {pct != null && <button type="button" className="btn text-xs min-h-[40px]" disabled={busy} onClick={() => void bulk(false)}>{busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null} Apply to {live} live listing{live === 1 ? "" : "s"}</button>}
          <button type="button" className="btn text-xs min-h-[40px]" disabled={busy} onClick={() => void bulk(true)}>Remove from live listings</button>
        </div>
      )}
      {note && <p className="text-[11px] mt-1.5" role="status" style={{ color: "var(--text-secondary)" }}>{note}</p>}
    </div>
  );
}
