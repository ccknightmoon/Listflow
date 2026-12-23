"use client";

// To-ship → "Thank-you card(s)": makes the 4x6 cards (one per order, in the
// order shown), previews the first, and hands the PDF to the printer's app
// through the share sheet, or saves it. The label itself is printed in eBay
// or Pirate Ship first (Listflow can't get the label file).

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Loader2, Printer, Download } from "lucide-react";
import Sheet from "@/components/Sheet";
import { paintBits, type RenderedCard } from "@/lib/thank-you-card-render";
import { backgroundsChange, canShareFiles, cardsFile, loadCardSetup, makeCards, planCardBackgrounds, rememberLastBackground, saveCards, shareCards } from "@/lib/thank-you-card-client";
import type { CardOrder, ThankYouCardSettings } from "@/lib/thank-you-card";

export default function ThankYouPrintSheet({ orders, onClose }: { orders: CardOrder[] | null; onClose: () => void }) {
  const open = !!orders && orders.length > 0;
  const [file, setFile] = useState<File | null>(null);
  const [cards, setCards] = useState<RenderedCard[]>([]);
  const [settings, setSettings] = useState<ThankYouCardSettings | null>(null);
  const [saved, setSaved] = useState(true);
  const [hasCoupon, setHasCoupon] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [made, setMade] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!open || !orders) return;
    let cancelled = false;
    (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setFile(null); setCards([]); setError(null); setNote(null); setMade(0);
      try {
        const setup = await loadCardSetup();
        if (cancelled) return;
        setSettings(setup.settings);
        // Mix it up / Take turns: carry on from the last cards printed on this phone.
        const plan = planCardBackgrounds(setup.settings, orders.length);
        const made = await makeCards(setup.settings, setup.coupon, orders, {
          backgrounds: plan.ids,
          onProgress: (k) => { if (!cancelled) setMade(k); },
          cancelled: () => cancelled,
        });
        if (cancelled) return;
        rememberLastBackground(plan.last);
        setSettings(setup.settings);
        setSaved(setup.saved);
        setHasCoupon(!!setup.coupon);
        setCards(made);
        setFile(cardsFile(made, setup.settings, orders.length === 1 ? "thank-you-card" : `thank-you-cards-${orders.length}`));
      } catch {
        if (!cancelled) setError("Couldn't make the cards. Try again.");
      }
    })();
    return () => { cancelled = true; };
  }, [open, orders]);

  useEffect(() => {
    if (cards[0] && canvasRef.current) paintBits(canvasRef.current, cards[0]);
  }, [cards]);

  const n = orders?.length ?? 0;
  const share = file ? canShareFiles(file) : false;
  const print = async () => {
    if (!file) return;
    const r = await shareCards(file);
    if (r === "failed") { saveCards(file); setNote("Saved the PDF instead. Open it in your printer's app."); }
    else if (r === "shared") setNote("Sent. In your printer's app, check the paper is 4x6 and the size is 100%, then print.");
  };

  return (
    <Sheet open={open} onClose={onClose} title={n === 1 ? "Thank-you card" : `Thank-you cards (${n})`}
      footer={
        <div className="flex flex-col gap-2" data-testid="ty-print-footer">
          {share && (
            <button type="button" className="btn btn-primary w-full min-h-[48px]" disabled={!file} onClick={() => void print()}>
              <Printer className="w-4 h-4" /> Print: send to printer app
            </button>
          )}
          <button type="button" className={`btn w-full min-h-[44px] ${share ? "" : "btn-primary"}`} disabled={!file} onClick={() => { if (file) { saveCards(file); setNote(share ? "Saved. Open it in your printer's app or Files." : "Saved. Open the PDF and print it at 100% (Actual size)."); } }}>
            <Download className="w-4 h-4" /> Save PDF
          </button>
        </div>
      }>
      <div className="flex flex-col gap-3 text-sm" data-testid="ty-print-sheet">
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
          Print the shipping label in eBay or Pirate Ship first, then this. {n > 1 ? "Cards come out in the same order as the list." : ""}
        </p>
        {!saved && (
          <p className="text-xs p-2 rounded" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>
            This is the recommended card. Add your logo and note in <Link className="underline" href="/settings?s=shipping&open=thank-you-card">Settings → Shipping & storage → Thank-you card</Link>.
          </p>
        )}
        {settings?.showCoupon && !hasCoupon && (
          <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>No discount code on the card: make one in <Link className="underline" href="/settings?s=shipping&open=thank-you-card">Settings → Shipping &amp; storage → Thank-you card</Link>.</p>
        )}
        {error && <p className="text-xs" style={{ color: "var(--danger)" }} role="alert">{error}</p>}
        {!file && !error && (
          <p className="flex items-center gap-2 text-xs" style={{ color: "var(--text-secondary)" }}><Loader2 className="w-4 h-4 animate-spin" /> {n === 1 ? "Making the card…" : made > 0 ? `Making card ${Math.min(made + 1, n)} of ${n}…` : `Making ${n} cards…`}</p>
        )}
        <canvas ref={canvasRef} aria-label="Card preview, exactly as it prints" className="mx-auto border" style={{ width: 220, height: 330, borderColor: "var(--glass-line)", background: "#fff", display: cards.length ? "block" : "none" }} />
        {cards.some((c) => c.shrunk) && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>The text was made a little smaller to fit. A shorter note prints bigger.</p>}
        {settings && n > 1 && backgroundsChange(settings) && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Each card gets a different background pattern.</p>}
        {settings?.paper === "letter" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Regular paper: two cards per sheet. Cut along the dotted lines.</p>}
        {note && <p className="text-xs" role="status" style={{ color: "var(--success)" }}>{note}</p>}
      </div>
    </Sheet>
  );
}
