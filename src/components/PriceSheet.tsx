"use client";

import CurrencyInput from "@/components/CurrencyInput";
import { useMemo, useState } from "react";
import { Loader2, Eye } from "lucide-react";
import Sheet from "@/components/Sheet";
import { planPriceCut, summarizeCut, biggestDrops, floorSources, PRICE_CUT_PRESETS, DEFAULT_CUT_PRESET, DEFAULT_FLOOR_SHARE, needsTypedConfirm, typedConfirmMatches, BULK_WARN_AT, type CutRow, type CutTarget } from "@/lib/price-cut";
import { OFFER_DISCOUNTS } from "@/lib/watcher-offers-shared";
import type { PriceChange } from "@/lib/bulk-edit";
import { formatMoney } from "@/lib/format";

type Mode = "preset" | "set" | "minus$" | "minus%";

const LIMIT_LABEL: Record<NonNullable<CutRow["limitedBy"]>, string> = {
  cost: "item cost",
  floor: "minimum",
  minimum: "$0.99 minimum",
  offer_floor: "Best Offer floor",
  share: "80% minimum",
};

/**
 * Lower prices quickly: presets (−10/−15/−20%, −10% preselected), a custom
 * amount (set $, −$ or −%), a minimum, a live preview, then one tap.
 * Several listings: by default none drops below its own Best Offer floor,
 * or 80% of its current price when it has none; a typed $ minimum replaces
 * the 80% rule (never the Best Offer floor or item cost). For a single
 * listing with interested buyers, it also offers "Send an offer to
 * watchers" (eBay Negotiation API) as a softer first step.
 */
export default function PriceSheet({
  open, items, thumbnail, watchCount, offerEligible, offerAvailable = true, onClose, onApply, onSendOffer,
}: {
  open: boolean;
  items: CutTarget[];
  thumbnail?: string | null;
  watchCount?: number | null;
  offerEligible?: boolean;
  /** False when eBay's offer list couldn't be read at all (not connected / no permission). */
  offerAvailable?: boolean;
  onClose: () => void;
  onApply: (rows: CutRow[]) => void;
  onSendOffer?: (discount: number) => Promise<string | null>;
}) {
  const [mode, setMode] = useState<Mode>("preset");
  const [preset, setPreset] = useState<number>(DEFAULT_CUT_PRESET);
  const [custom, setCustom] = useState("");
  const [floor, setFloor] = useState("");
  const [offerPct, setOfferPct] = useState<number>(10);
  const [offerState, setOfferState] = useState<"idle" | "sending" | "sent" | string>("idle");
  // Second step for big runs (see BULK_CONFIRM_AT): type the count to confirm.
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");

  const change: PriceChange | null = useMemo(() => {
    if (mode === "preset") return { mode: "percent", value: -preset };
    const v = parseFloat(custom);
    if (!Number.isFinite(v) || v <= 0) return null;
    if (mode === "set") return { mode: "set", value: v };
    if (mode === "minus$") return { mode: "add", value: -v };
    return { mode: "percent", value: -Math.min(v, 95) };
  }, [mode, preset, custom]);
  const floorNum = parseFloat(floor);
  const single = items.length === 1;
  const fixedFloor = Number.isFinite(floorNum) && floorNum > 0 ? floorNum : null;
  const rows = useMemo(
    () => (change ? planPriceCut(items, change, { floor: fixedFloor, defaultShare: single ? null : DEFAULT_FLOOR_SHARE }) : []),
    [items, change, fixedFloor, single]
  );
  const sum = summarizeCut(rows);
  const sources = useMemo(() => floorSources(items), [items]);
  const biggest = useMemo(() => biggestDrops(rows, 10), [rows]);
  const seg = (on: boolean) => ({
    background: on ? "var(--accent-tint)" : "var(--glass)",
    border: `1px solid ${on ? "var(--accent)" : "var(--glass-line)"}`,
    color: on ? "var(--accent)" : "var(--text-secondary)",
  });

  // Footer button and Enter in either amount field (keyboard users).
  const apply = () => {
    if (sum.changing === 0) return;
    if (needsTypedConfirm(sum.changing) && !confirming) {
      setConfirming(true);
      setTyped("");
      return;
    }
    if (confirming && !typedConfirmMatches(typed, sum.changing)) return;
    onApply(rows.filter((r) => r.to != null));
    setConfirming(false);
    onClose();
  };
  const close = () => { setConfirming(false); setTyped(""); onClose(); };
  const enterApplies = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") { e.preventDefault(); apply(); }
  };

  return (
    <Sheet
      open={open}
      onClose={close}
      title={single ? items[0].title : "Lower prices"}
      header={
        <div className="flex items-start gap-3">
          {single && thumbnail && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={thumbnail} alt="" width={56} height={56} className="w-14 h-14 rounded-xl object-cover flex-none" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-base font-semibold truncate">{single ? items[0].title : `Lower ${items.length.toLocaleString("en-US")} prices`}</p>
            {single ? (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Now {items[0].price != null ? formatMoney(items[0].price) : "unpriced"}
                {watchCount ? <> · <Eye className="inline w-3 h-3 -mt-0.5" /> {watchCount} watching</> : null}
              </p>
            ) : (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Runs in the background — progress shows in the tray.</p>
            )}
          </div>
        </div>
      }
      footer={
        confirming ? (
          <div className="flex flex-col gap-2" role="group" aria-label="Confirm price drop">
            <p className="text-sm font-semibold">
              Lower {sum.changing.toLocaleString("en-US")} listings by {formatMoney(sum.totalReduction)} in total?
            </p>
            {sum.changing >= BULK_WARN_AT && (
              <p className="text-xs" style={{ color: "var(--danger)" }}>
                That&apos;s a very large change. Consider doing it in smaller groups (pick an age or search first). You can undo it for 7 days from the Live list.
              </p>
            )}
            <label className="text-xs" style={{ color: "var(--text-secondary)" }}>
              Type <b>{sum.changing}</b> to confirm
              <input
                className="input w-full mt-1"
                inputMode="numeric"
                autoFocus
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); apply(); } }}
                aria-label={`Type ${sum.changing} to confirm`}
              />
            </label>
            <div className="flex gap-2">
              <button type="button" className="btn flex-1 min-h-[48px]" onClick={() => setConfirming(false)}>Back</button>
              <button type="button" className="btn flex-1 min-h-[48px] font-semibold" style={{ background: "var(--danger)", color: "white", borderColor: "var(--danger)" }} disabled={!typedConfirmMatches(typed, sum.changing)} onClick={apply}>
                Lower {sum.changing.toLocaleString("en-US")} prices
              </button>
            </div>
          </div>
        ) : (
          <button type="button" className="btn btn-primary w-full min-h-[48px]" disabled={sum.changing === 0} onClick={apply}>
            {single ? (rows[0]?.to != null ? `Lower to ${formatMoney(rows[0].to)}` : "Lower price") : `Lower ${sum.changing.toLocaleString("en-US")} price${sum.changing !== 1 ? "s" : ""}${needsTypedConfirm(sum.changing) ? "…" : ""}`}
          </button>
        )
      }
    >

        <div className="grid grid-cols-3 gap-1.5 mb-2">
          {PRICE_CUT_PRESETS.map((p) => (
            <button key={p} type="button" className="rounded-xl min-h-[48px] text-sm font-bold" style={seg(mode === "preset" && preset === p)} onClick={() => { setMode("preset"); setPreset(p); }}>
              −{p}%
            </button>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-1.5 mb-2">
          {([["set", "Set $"], ["minus$", "− $"], ["minus%", "− %"]] as const).map(([m, t]) => (
            <button key={m} type="button" className="rounded-xl min-h-[40px] text-xs font-semibold" style={seg(mode === m)} onClick={() => setMode(m)}>{t}</button>
          ))}
        </div>
        {mode !== "preset" && (
          <CurrencyInput
            className="mb-2"
            prefix={mode === "minus%" ? null : "$"}
            suffix={mode === "minus%" ? "%" : null}
            enterKeyHint="done"
            autoFocus
            placeholder={mode === "set" ? "New price, e.g. 19.99" : mode === "minus$" ? "Amount off, e.g. 5" : "Percent off, e.g. 25"}
            value={custom}
            onChange={setCustom}
            onKeyDown={enterApplies}
            aria-label="Custom amount"
          />
        )}
        <label className="flex items-center gap-2 mb-3 text-xs" style={{ color: "var(--text-secondary)" }}>
          <span className="flex-none">Don&apos;t go below</span>
          <CurrencyInput
            className="flex-1"
            inputClassName="py-1.5"
            placeholder={single ? "optional floor" : "per item (see below)"}
            value={floor}
            onChange={setFloor}
            onKeyDown={enterApplies}
            aria-label="Minimum price"
          />
        </label>
        {!single && (
          <p className="text-[11px] -mt-2 mb-3" style={{ color: "var(--text-tertiary)" }} data-testid="floor-default">
            {fixedFloor == null ? (
              <>
                <b style={{ color: "var(--text-secondary)" }}>Default minimum, per item:</b> its own Best Offer floor
                {sources.offerFloor ? ` (${sources.offerFloor.toLocaleString("en-US")} item${sources.offerFloor !== 1 ? "s" : ""})` : ""}, otherwise 80% of its current price
                {sources.share ? ` (${sources.share.toLocaleString("en-US")} item${sources.share !== 1 ? "s" : ""})` : ""}. Type a $ amount to use one minimum instead.
              </>
            ) : (
              <>Minimum {formatMoney(fixedFloor)} for every item — but never below an item&apos;s Best Offer floor.</>
            )}{" "}Never below an item&apos;s cost.
          </p>
        )}

        {/* Preview */}
        <div className="rounded-2xl p-3 mb-3" style={{ background: "var(--glass)" }}>
          {single ? (
            rows[0]?.to != null ? (
              <p className="text-center tabular-nums">
                <span className="text-sm line-through" style={{ color: "var(--text-tertiary)" }}>{formatMoney(rows[0].from as number)}</span>
                <span className="mx-2">→</span>
                <span className="text-2xl font-extrabold">{formatMoney(rows[0].to)}</span>
                {rows[0].limitedBy && <span className="block text-[11px] mt-1" style={{ color: "var(--text-tertiary)" }}>held at your {rows[0].limitedBy === "floor" ? "floor" : LIMIT_LABEL[rows[0].limitedBy]}</span>}
              </p>
            ) : (
              <p className="text-xs text-center" style={{ color: "var(--text-tertiary)" }}>
                {change ? (rows[0]?.reason === "at_floor" ? "Already at your floor / item cost — nothing to lower." : rows[0]?.reason === "no_price" ? "This listing has no price." : "That wouldn't lower the price.") : "Enter an amount."}
              </p>
            )
          ) : (
            <div className="text-xs tabular-nums">
              <p className="font-semibold mb-1">{sum.changing.toLocaleString("en-US")} will drop · {formatMoney(sum.totalReduction)} off in total</p>
              {sum.skipped > 0 && <p style={{ color: "var(--text-tertiary)" }}>{sum.skipped.toLocaleString("en-US")} skipped (already at their minimum / item cost, or no price)</p>}
              {sum.limited > 0 && <p style={{ color: "var(--text-tertiary)" }}>{sum.limited.toLocaleString("en-US")} held at the floor / item cost / minimum</p>}
              {biggest.length > 0 && (
                <>
                  <p className="mt-2 font-semibold" style={{ color: "var(--text-secondary)" }}>Biggest changes</p>
                  <div className="mt-1 flex flex-col gap-0.5 max-h-40 overflow-y-auto" data-testid="biggest-changes">
                    {biggest.map((r) => (
                      <p key={r.id} className="flex justify-between gap-2">
                        <span className="truncate" style={{ color: "var(--text-secondary)" }}>{r.title}</span>
                        <span className="flex-none">
                          {formatMoney(r.from as number)} → {formatMoney(r.to as number)}
                          <span style={{ color: "var(--text-tertiary)" }}> (−{formatMoney(Math.round(((r.from as number) - (r.to as number)) * 100) / 100)})</span>
                        </span>
                      </p>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {single && onSendOffer && !offerEligible && (watchCount ?? 0) > 0 && (
          <div className="mt-4 pt-4 text-[11px]" style={{ borderTop: "1px solid var(--border)", color: "var(--text-tertiary)" }} role="note">
            <p className="text-sm font-semibold mb-1" style={{ color: "var(--text-secondary)" }}>Why no &quot;offer to watchers&quot; here?</p>
            {offerAvailable ? (
              <p>
                {watchCount} {watchCount === 1 ? "person is" : "people are"} watching, but eBay hasn&apos;t put this listing on its list of items you can send a watcher offer for.
                eBay decides that, not Listflow — usually because the watchers added it a while ago, they already got an offer recently, or the listing doesn&apos;t qualify yet.
                It can show up later. A price drop reaches everyone in the meantime.
              </p>
            ) : (
              <p>Listflow couldn&apos;t read eBay&apos;s watcher-offer list. If this keeps happening, reconnect eBay in Settings so it has permission for offers.</p>
            )}
          </div>
        )}

        {single && onSendOffer && offerEligible && (
          <div className="mt-4 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
            <p className="text-sm font-semibold">Or send an offer to interested buyers</p>
            <p className="text-[11px] mb-2" style={{ color: "var(--text-tertiary)" }}>Only watchers see it, for 2 days — your public price stays the same.</p>
            <div className="grid grid-cols-3 gap-1.5 mb-2">
              {OFFER_DISCOUNTS.map((d) => (
                <button key={d} type="button" className="rounded-xl min-h-[40px] text-xs font-semibold" style={seg(offerPct === d)} onClick={() => setOfferPct(d)}>
                  {d}% off{items[0].price != null ? ` · ${formatMoney(Math.round(items[0].price * (100 - d)) / 100)}` : ""}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn w-full min-h-[44px]"
              disabled={offerState === "sending" || offerState === "sent"}
              onClick={async () => {
                setOfferState("sending");
                const err = await onSendOffer(offerPct);
                setOfferState(err ?? "sent");
              }}
            >
              {offerState === "sending" ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
              {offerState === "sent" ? "Offer sent ✓" : `Send ${offerPct}% offer`}
            </button>
            {offerState !== "idle" && offerState !== "sending" && offerState !== "sent" && (
              <p className="text-[11px] mt-1" style={{ color: "var(--danger)" }}>{offerState}</p>
            )}
          </div>
        )}
    </Sheet>
  );
}
