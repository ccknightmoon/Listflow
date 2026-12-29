"use client";

// Change amounts on a request before approving (Dec 11, 2026, Sel picked
// "Build all of it"). Price drops: Lighter / Planned / Deeper for the whole
// card; Offers: one % for the whole card. Totals update as you tap. The
// server re-checks every limit before anything is sent.
import { DROP_CHOICES, OFFER_CHOICES, dropEditable, dropTotals, offerTotals, readDropAction, readOfferAction, type ApproveEdits, type DropChoice } from "@/lib/approval-edits";

interface It { id: string; action: Record<string, unknown> }
const money = (n: number) => `$${n.toFixed(2)}`;

function Chip({ on, label, onClick, testId }: { on: boolean; label: string; onClick: () => void; testId?: string }) {
  return (
    <button type="button" data-testid={testId} aria-pressed={on} onClick={onClick}
      className="min-h-[44px] px-3 rounded-full text-sm border"
      style={on ? { background: "var(--brand-600)", color: "#fff", borderColor: "var(--brand-600)" } : { background: "var(--glass)", borderColor: "var(--glass-line)" }}>
      {label}
    </button>
  );
}

export function DropAmountEditor({ items, edits, onChange }: { items: It[]; edits: ApproveEdits; onChange: (e: ApproveEdits) => void }) {
  const editable = items.some((i) => dropEditable(readDropAction(i.action)));
  if (!editable) return null;
  const choice: DropChoice = edits.choice ?? "planned";
  const t = dropTotals(items, edits);
  const typed = Object.keys(edits.prices ?? {}).length;
  const changed = choice !== "planned" || typed > 0;
  return (
    <div className="mt-3" data-testid="drop-amount-editor">
      <p className="text-xs mb-1.5" style={{ color: "var(--text-secondary)" }}>How much to lower</p>
      <div className="flex flex-wrap gap-2">
        {DROP_CHOICES.map((c) => <Chip key={c.id} testId={`drop-choice-${c.id}`} on={choice === c.id} label={c.label} onClick={() => onChange({ ...edits, choice: c.id })} />)}
      </div>
      <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>Lighter = half the planned step. Deeper = 5% more. Never below your lowest offer or cost, never more than the $ cap per step.</p>
      {changed && (
        <p className="text-xs mt-2 font-medium" data-testid="drop-amount-totals">
          With your change: {t.count} price{t.count === 1 ? "" : "s"}, {money(t.giveUp)} off in total (new prices total {money(t.to)}).
          {t.unchanged ? ` ${t.unchanged} wouldn't go lower and stay as they are.` : ""}
          {typed ? ` ${typed} typed by you.` : ""}
        </p>
      )}
    </div>
  );
}

export function OfferAmountEditor({ items, edits, onChange }: { items: It[]; edits: ApproveEdits; onChange: (e: ApproveEdits) => void }) {
  const offers = items.map((i) => readOfferAction(i.action)).filter((o): o is NonNullable<typeof o> => !!o);
  if (!offers.length || !offers.some((o) => o.minAllowed != null)) return null;
  const pct = edits.offerPercent ?? null;
  const planned = [...new Set(offers.map((o) => o.discountPercent))];
  const t = offerTotals(items, pct);
  return (
    <div className="mt-3" data-testid="offer-amount-editor">
      <p className="text-xs mb-1.5" style={{ color: "var(--text-secondary)" }}>Offer size</p>
      <div className="flex flex-wrap gap-2">
        <Chip testId="offer-choice-planned" on={pct == null} label={`As planned (${planned.length === 1 ? `${planned[0]}%` : "mixed"})`} onClick={() => onChange({ ...edits, offerPercent: undefined })} />
        {OFFER_CHOICES.filter((p) => !(planned.length === 1 && planned[0] === p)).map((p) => <Chip key={p} testId={`offer-choice-${p}`} on={pct === p} label={`${p}%`} onClick={() => onChange({ ...edits, offerPercent: p })} />)}
      </div>
      {pct != null && (
        <p className="text-xs mt-2 font-medium" data-testid="offer-amount-totals">
          With {pct}% off: {t.count} offer{t.count === 1 ? "" : "s"}, {money(t.sales)} if all are taken, you give up {money(t.giveUp)}.
          {t.atFloor ? ` ${t.atFloor} would go below your lowest offer or cost and won't be sent.` : ""}
        </p>
      )}
    </div>
  );
}
