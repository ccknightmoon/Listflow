"use client";

// Settings → Shipping & storage → "Thank-you card": the 4x6 card printed
// right after the shipping label (logo in black and white, note with
// suggestions, coupon, help line, care tip), live preview exactly as it
// prints, test print, and "Will my printer work?".

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Dices, Download, ImagePlus, Loader2, Minus, Plus, Printer, Trash2, Undo2 } from "lucide-react";
import Switch from "@/components/Switch";
import { confirmAction } from "@/lib/confirm";
import { looksInverted, toBlackWhite, trimWhite, logoWarnings } from "@/lib/logo-bw";
import {
  blockedReasons, CARD_SYMBOLS, cardTexts, CARE_TIPS, DEFAULT_CARD, DIVIDER_MAX, DIVIDER_PRESETS, HEADLINE_MAX, LINE_MAX, LOGO_MAX, LOGO_MAX_CHARS, LOGO_MAX_SIDE, LOGO_MIN, LOGO_PRESETS,
  logoSizeFor, NOTE_MAX, NOTE_STYLES, printProblem, SHOP_MAX, softWarning, fillNote, TEXT_SCALE_MAX, TEXT_SCALE_MIN,
  type CardFont, type CardLayout, type CardPaper, type LogoSettings, type LogoSize, type ThankYouCardSettings,
} from "@/lib/thank-you-card";
import { fileToLogoSrc, loadImage, paintBits } from "@/lib/thank-you-card-render";
import { canShareFiles, cardsFile, loadCardSetup, makeCards, saveCards, shareCards } from "@/lib/thank-you-card-client";
import type { RepeatCoupon } from "@/lib/repeat-coupon";
import ThankYouCouponSection from "@/components/ThankYouCouponSection";
import CardBackgroundSection from "@/components/CardBackgroundSection";
import type { BitPage } from "@/lib/pdf-1bit";
import { backgroundPool, patternLabel } from "@/lib/card-patterns";

const SAMPLE = { buyerName: "Alex Rivera", titles: ["Vintage Levi's 501 Jeans"], kind: "jeans" };
const SAMPLE_NAME = "Alex";

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map(([v, text]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(v)}
          className="text-xs px-3 min-h-[36px] rounded-full font-medium"
          style={{ background: value === v ? "var(--accent)" : "var(--glass)", color: value === v ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
          {text}
        </button>
      ))}
    </div>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">{label}</p>
      {hint && <p className="text-xs -mt-1" style={{ color: "var(--text-tertiary)" }}>{hint}</p>}
      {children}
    </div>
  );
}

function ToggleRow({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-sm">{label}</p>
        {hint && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>{hint}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} />
    </div>
  );
}

export function PrinterHelp({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-lg p-3 text-xs" data-testid="printer-help" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
      <button type="button" className="w-full flex items-center justify-between gap-2 text-sm font-medium text-left" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Will my printer work?
        <ChevronDown className="w-4 h-4 transition-transform" style={{ transform: open ? "rotate(180deg)" : undefined }} />
      </button>
      <p className="mt-1" style={{ color: "var(--text-secondary)" }}>
        If your printer can print an eBay label PDF, it can print this card. Listflow makes the card as a 4x6 PDF, the same kind of file as a label.
      </p>
      {open && (
        <div className="mt-2 flex flex-col gap-2" style={{ color: "var(--text-secondary)" }}>
          <p><b>Bluetooth printers with their own app</b> (Jadens, Phomemo, Munbyn, Polono and most small label printers): tap <b>Print</b>, choose your printer&apos;s app in the share sheet, then print from there. In the Jadens app that&apos;s <b>Quick Print → PDF</b>, if it doesn&apos;t open by itself.</p>
          <p><b>Wi-Fi printers with AirPrint</b> (Rollo Wireless, Munbyn &ldquo;AP&rdquo; models, some Zebras): tap <b>Print</b>, choose <b>Print</b> in the share sheet, pick the printer.</p>
          <p><b>Regular home printers</b>: set Paper to &ldquo;Regular paper&rdquo; below. Two cards print per sheet; cut along the dotted lines.</p>
          <p><b>Computer (Mac or PC)</b>: tap <b>Save PDF</b> and print it from there. Any printer with a driver works.</p>
          <p className="p-2 rounded" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)", color: "var(--text-primary)" }}>
            <b>Won&apos;t work from a phone:</b> USB-only printers (like the plain USB Rollo) and printer apps that can&apos;t open PDF or picture files. A web page can&apos;t reach those printers directly. Use <b>Save PDF</b> on a computer that&apos;s plugged into the printer instead.
          </p>
          <p><b>Every time:</b> paper size <b>4x6</b>, scale <b>100%</b> (or &ldquo;Actual size&rdquo;). Otherwise the card comes out small in a corner. Use <b>Print a test card</b> once to check.</p>
          <p>The card prints on a normal sticky 4x6 label: stick it on the tissue or drop it in with the backing on. Thermal print fades after a year or so in sun and heat.</p>
        </div>
      )}
    </div>
  );
}

/** Slider with big − / + buttons (sliders are fiddly on a phone). */
function SizeSlider({ label, value, min, max, step, onChange, show, testId }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; show: (v: number) => string; testId?: string }) {
  const clamp = (v: number) => Math.round(Math.max(min, Math.min(max, v)) / step) * step;
  return (
    <div className="flex items-center gap-2 min-w-0">
      <button type="button" className="btn min-h-[44px] min-w-[44px] px-0 flex-none" aria-label={`${label}: smaller`} disabled={value <= min} onClick={() => onChange(clamp(value - step))}><Minus className="w-4 h-4" /></button>
      <input type="range" className="flex-1 min-w-0" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={show(value)} data-testid={testId}
        onChange={(e) => onChange(clamp(Number(e.target.value)))} />
      <button type="button" className="btn min-h-[44px] min-w-[44px] px-0 flex-none" aria-label={`${label}: bigger`} disabled={value >= max} onClick={() => onChange(clamp(value + step))}><Plus className="w-4 h-4" /></button>
      <span className="text-xs w-14 text-right flex-none tabular-nums" style={{ color: "var(--text-secondary)" }}>{show(value)}</span>
    </div>
  );
}

type WordField = "note" | "headline" | "topLine" | "signOff";
const FIELD_MAX: Record<WordField, number> = { note: NOTE_MAX, headline: HEADLINE_MAX, topLine: LINE_MAX, signOff: LINE_MAX };
const pct = (v: number) => (Math.abs(v - 1) < 0.001 ? "Normal" : `${Math.round(v * 100)}%`);
const PRESET_LABEL: Record<LogoSize, string> = { s: "Small", m: "Medium", l: "Large" };

export default function ThankYouCardSettings() {
  const [loaded, setLoaded] = useState(false);
  const [available, setAvailable] = useState(true);
  const [saved, setSaved] = useState<ThankYouCardSettings>(DEFAULT_CARD);
  const [s, setS] = useState<ThankYouCardSettings>(DEFAULT_CARD);
  const [coupon, setCoupon] = useState<RepeatCoupon | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [style, setStyle] = useState(NOTE_STYLES[0].id);
  const [undoNote, setUndoNote] = useState<string | null>(null);
  const [logoNote, setLogoNote] = useState<string[]>([]);
  const [testFile, setTestFile] = useState<File | null>(null);
  const [fitInfo, setFitInfo] = useState<{ fit: number; logoShrunk: boolean; overflow: boolean }>({ fit: 1, logoShrunk: false, overflow: false });
  const [wordsOpen, setWordsOpen] = useState(false);
  const [lastCard, setLastCard] = useState<BitPage | null>(null);
  const [field, setField] = useState<WordField>("note");
  const [customDivider, setCustomDivider] = useState(false);
  const [rendering, setRendering] = useState(false);
  // Mix it up / Take turns: which pattern the preview (and the test card) shows.
  const [previewPick, setPreviewPick] = useState<string | null>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const logoRef = useRef<HTMLCanvasElement | null>(null);
  const noteRef = useRef<HTMLTextAreaElement | null>(null);
  const fieldRefs = useRef<Partial<Record<WordField, HTMLInputElement | HTMLTextAreaElement | null>>>({});
  const fileRef = useRef<HTMLInputElement | null>(null);
  const undoTimer = useRef<number | null>(null);

  useEffect(() => {
    let off = false;
    void loadCardSetup().then((r) => {
      if (off) return;
      setAvailable(r.available);
      setSaved(r.settings);
      setS(r.settings);
      setCoupon(r.coupon);
      setLoaded(true);
    });
    return () => { off = true; };
  }, []);

  const set = <K extends keyof ThankYouCardSettings>(k: K, v: ThankYouCardSettings[K]) => setS((p) => ({ ...p, [k]: v }));
  const setLogo = (patch: Partial<LogoSettings>) => setS((p) => (p.logo ? { ...p, logo: { ...p.logo, ...patch } } : p));

  const texts = useMemo(() => cardTexts(s), [s]);
  const blocked = useMemo(() => texts.flatMap(([, t]) => blockedReasons(t)), [texts]);
  const noPrint = useMemo(() => texts.map(([label, t]) => { const p = printProblem(t); return p ? `In the ${label}: ${p}` : null; }).find(Boolean) ?? null, [texts]);
  const soft = softWarning(s.note);
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);
  const bgMode = s.background.mode ?? "one";
  const bgPool = useMemo(() => backgroundPool(s.background), [s.background]);
  const previewBg = bgMode === "one" ? s.background.pattern : previewPick && bgPool.includes(previewPick) ? previewPick : bgPool[0] ?? "none";
  const showNext = () => {
    if (bgPool.length < 2) return;
    const at = bgPool.indexOf(previewBg);
    if (bgMode === "rotate") setPreviewPick(bgPool[(at + 1) % bgPool.length]);
    else {
      const others = bgPool.filter((id) => id !== previewBg);
      setPreviewPick(others[Math.floor(Math.random() * others.length)]);
    }
  };

  // Live preview, exactly as it prints (also makes the test-print file, so
  // the share sheet can open straight from the tap).
  useEffect(() => {
    if (!loaded) return;
    let off = false;
    const t = window.setTimeout(async () => {
      setRendering(true);
      try {
        const cards = await makeCards(s, coupon, [SAMPLE], { backgrounds: [previewBg] });
        if (off) return;
        if (previewRef.current) paintBits(previewRef.current, cards[0]);
        setLastCard(cards[0]);
        setFitInfo({ fit: cards[0].fit, logoShrunk: cards[0].logoShrunk, overflow: cards[0].overflow });
        setTestFile(cardsFile(cards, s, "thank-you-card-test"));
      } finally {
        if (!off) setRendering(false);
      }
    }, 250);
    return () => { off = true; window.clearTimeout(t); };
  }, [s, coupon, loaded, previewBg]);

  // Logo close-up + warnings.
  useEffect(() => {
    const logo = s.logo;
    let off = false;
    if (!logo) { void Promise.resolve().then(() => { if (!off) setLogoNote([]); }); return () => { off = true; }; }
    void loadImage(logo.src).then((img) => {
      if (off) return;
      const scale = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      const r = toBlackWhite(data, w, h, logo);
      // How much of the original is "ink" (non-white, non-transparent), for the thin-lines warning.
      const plain = toBlackWhite(data, w, h, { style: "solid", darkness: 30, removeBg: logo.removeBg, invert: logo.invert });
      setLogoNote(logoWarnings({ ...r, width: trimWhite(r).width }, logo.style === "solid" ? plain.blackRatio : undefined));
      if (logoRef.current) paintBits(logoRef.current, r);
    }).catch(() => setLogoNote(["That logo couldn't be opened. Try uploading it again."]));
    return () => { off = true; };
  }, [s.logo]);

  if (!loaded) return <p className="text-xs flex items-center gap-2" style={{ color: "var(--text-tertiary)" }}><Loader2 className="w-4 h-4 animate-spin" /> Loading your card…</p>;

  const pickLogo = async (file: File) => {
    setStatus(null);
    if (!/^image\/(png|jpeg|jpg|webp|heic|heif)$/i.test(file.type) && !/\.(png|jpe?g|webp|heic)$/i.test(file.name)) {
      setStatus({ ok: false, text: "Pick a picture file (PNG or JPG) for the logo." });
      return;
    }
    try {
      const src = await fileToLogoSrc(file, LOGO_MAX_SIDE, LOGO_MAX_CHARS);
      const img = await loadImage(src);
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const inv = looksInverted(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
      setS((p) => ({ ...p, logo: { src, style: "solid", darkness: 0, removeBg: true, invert: inv, size: p.logo?.size ?? "m", height: p.logo?.height ?? LOGO_PRESETS.m } }));
      if (inv) setStatus({ ok: true, text: "Your logo looks light-on-dark, so black and white were swapped to save label. Turn off “Swap black and white” to undo." });
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message || "That picture couldn't be used. Try a PNG or JPG." });
    }
  };

  const applySuggestion = async (text: string) => {
    const own = s.note.trim();
    const isSuggestion = NOTE_STYLES.some((st) => st.notes.some((n) => n.text === own));
    if (own.length >= 20 && !isSuggestion && !(await confirmAction({ title: "Replace your note?", message: "This puts the suggestion in place of what you wrote. You can undo it for 10 seconds.", confirmLabel: "Replace" }))) return;
    setUndoNote(s.note);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    undoTimer.current = window.setTimeout(() => setUndoNote(null), 10_000);
    set("note", text.slice(0, NOTE_MAX));
    setIdeasOpen(false);
    window.setTimeout(() => { const el = noteRef.current; if (el) { el.focus({ preventScroll: true }); el.setSelectionRange(el.value.length, el.value.length); } }, 0);
  };

  const surprise = () => {
    const pool = (style ? NOTE_STYLES.filter((x) => x.id === style) : NOTE_STYLES).flatMap((x) => x.notes).filter((n) => !n.needsCoupon || (coupon && s.showCoupon)).filter((n) => n.text !== s.note);
    if (pool.length) void applySuggestion(pool[Math.floor(Math.random() * pool.length)].text);
  };

  /** Adds {name}, {shop} or a symbol where the cursor was in the box tapped last. */
  const insert = (token: string, into: WordField = field, spaced = true) => {
    const el = into === "note" ? noteRef.current : fieldRefs.current[into] ?? null;
    const cur = s[into];
    const at = el ? el.selectionStart ?? cur.length : cur.length;
    const end = el ? el.selectionEnd ?? at : at;
    const before = cur.slice(0, at), after = cur.slice(end);
    const piece = spaced ? (before && !/\s$/.test(before) ? " " : "") + token + (after && !/^[\s.,!?]/.test(after) ? " " : "") : token;
    if ([...(before + piece + after)].length > FIELD_MAX[into]) { setStatus({ ok: false, text: "That box is full. Take something out first." }); return; }
    set(into, before + piece + after);
    const caret = before.length + piece.length;
    window.setTimeout(() => { if (el) { el.focus(); el.setSelectionRange(caret, caret); } }, 0);
  };
  const fieldName: Record<WordField, string> = { note: "your note", headline: "the headline", topLine: "the top line", signOff: "the sign-off" };

  const save = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const r = await fetch("/api/settings/thank-you-card", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(s) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { setSaved(j.settings ?? s); setS(j.settings ?? s); setStatus({ ok: true, text: "Saved. Every card prints like this now." }); }
      else setStatus({ ok: false, text: j.error ?? "Couldn't save. Try again." });
    } catch {
      setStatus({ ok: false, text: "Couldn't reach Listflow. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!(await confirmAction({ title: "Start over with the recommended card?", message: "Your logo, note and choices go back to the recommended card. Nothing is saved until you tap Save.", confirmLabel: "Start over" }))) return;
    setS(DEFAULT_CARD);
    setStatus({ ok: true, text: "Back to the recommended card. Tap Save to keep it." });
  };

  const share = testFile ? canShareFiles(testFile) : false;
  const style0 = NOTE_STYLES.find((x) => x.id === style) ?? NOTE_STYLES[0];

  return (
    <div className="flex flex-col gap-4" data-testid="thank-you-card-settings">
      {!available && (
        <p className="text-xs p-2 rounded" style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}>Saving your card needs a one-time database update. You can still preview and print the recommended card.</p>
      )}
      <PrinterHelp />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_240px] items-start">
        <div className="flex flex-col gap-4 order-2 lg:order-1 min-w-0">
          <Row label="Paper">
            <Chips<CardPaper> label="Paper" value={s.paper} onChange={(v) => set("paper", v)} options={[["4x6", "4x6 label (recommended)"], ["letter", "Regular paper (8.5x11)"]]} />
          </Row>

          <Row label="Layout">
            <Chips<CardLayout> label="Layout" value={s.layout} onChange={(v) => set("layout", v)} options={[["classic", "Classic"], ["minimal", "Minimal"], ["bigCoupon", "Big coupon"]]} />
          </Row>

          <Row label="Letters">
            <Chips<CardFont> label="Font" value={s.font} onChange={(v) => set("font", v)} options={[["clean", "Clean"], ["classic", "Classic"], ["typewriter", "Typewriter"]]} />
            <p className="text-xs font-medium mt-1" style={{ color: "var(--text-secondary)" }}>Letter size</p>
            <SizeSlider label="Letter size" value={s.textScale} min={TEXT_SCALE_MIN} max={TEXT_SCALE_MAX} step={0.05} onChange={(v) => set("textScale", v)} show={pct} testId="ty-text-size" />
            <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Headline size</p>
            <SizeSlider label="Headline size" value={s.headlineScale} min={TEXT_SCALE_MIN} max={TEXT_SCALE_MAX} step={0.05} onChange={(v) => set("headlineScale", v)} show={pct} testId="ty-headline-size" />
            <ToggleRow label="Bold letters" hint="Thicker letters print darker and read easier on thermal paper." checked={s.boldText} onChange={(v) => set("boldText", v)} />
            {(s.textScale !== 1 || s.headlineScale !== 1 || s.boldText) && (
              <button type="button" className="text-xs underline self-start min-h-[32px]" onClick={() => setS((p) => ({ ...p, textScale: 1, headlineScale: 1, boldText: false }))}>Back to normal letters</button>
            )}
            {fitInfo.fit < 1 && !fitInfo.overflow && (
              <div className="flex flex-col gap-1 rounded-lg p-2" role="status" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} data-testid="ty-fit-note">
                <p className="text-xs">That&apos;s bigger than fits on the card with this note and logo, so the letters print at about {Math.round(s.textScale * fitInfo.fit * 100)}% (normal is 100%). A shorter note or a smaller logo lets them go bigger.</p>
                <button type="button" className="text-xs underline self-start min-h-[32px]" onClick={() => setS((p) => ({ ...p, textScale: Math.max(TEXT_SCALE_MIN, Math.floor((p.textScale * fitInfo.fit) / 0.05) * 0.05), headlineScale: Math.max(TEXT_SCALE_MIN, Math.floor((p.headlineScale * fitInfo.fit) / 0.05) * 0.05) }))}>Set the biggest size that fits</button>
              </div>
            )}
          </Row>

          <Row label="Logo" hint="Any picture works. It prints in black and white only, the way thermal printers print.">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/heic" className="hidden" data-testid="ty-logo-input"
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pickLogo(f); }} />
            {!s.logo ? (
              <button type="button" className="btn text-sm min-h-[44px] self-start" onClick={() => fileRef.current?.click()}><ImagePlus className="w-4 h-4" /> Add your logo</button>
            ) : (
              <div className="flex flex-col gap-3 rounded-lg p-3" style={{ border: "1px solid var(--glass-line)" }}>
                <div className="flex items-center gap-3">
                  <canvas ref={logoRef} aria-label="Your logo as it prints" className="max-w-[160px] max-h-[100px] w-auto h-auto" style={{ background: "#fff", border: "1px solid var(--glass-line)", imageRendering: "pixelated" }} />
                  <div className="flex flex-col gap-1.5">
                    <button type="button" className="btn text-xs min-h-[36px]" onClick={() => fileRef.current?.click()}><ImagePlus className="w-3.5 h-3.5" /> Change</button>
                    <button type="button" className="btn text-xs min-h-[36px]" onClick={() => set("logo", null)}><Trash2 className="w-3.5 h-3.5" /> Remove</button>
                  </div>
                </div>
                <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Logo size</p>
                <SizeSlider label="Logo size" value={s.logo.height} min={LOGO_MIN} max={LOGO_MAX} step={10} onChange={(v) => setLogo({ height: v, size: logoSizeFor(v) })} show={(v) => `${Math.round((v / 203) * 10) / 10} in`} testId="ty-logo-size" />
                <div className="flex flex-wrap gap-1.5">
                  {(["s", "m", "l"] as LogoSize[]).map((k) => (
                    <button key={k} type="button" className="text-xs px-3 min-h-[32px] rounded-full" onClick={() => setLogo({ height: LOGO_PRESETS[k], size: k })}
                      style={{ background: s.logo!.height === LOGO_PRESETS[k] ? "var(--accent)" : "var(--glass)", color: s.logo!.height === LOGO_PRESETS[k] ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>{PRESET_LABEL[k]}</button>
                  ))}
                </div>
                {fitInfo.logoShrunk && <p className="text-xs" role="status" style={{ color: "var(--text-secondary)" }}>The logo was made a bit smaller so everything fits on the card.</p>}
                <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Logo style</p>
                <Chips label="Logo style" value={s.logo.style} onChange={(v) => setLogo({ style: v })} options={[["solid", "Solid (logos, text)"], ["dots", "Photo-style (dots)"]]} />
                <div>
                  <div className="flex items-center justify-between text-xs" style={{ color: "var(--text-secondary)" }}>
                    <span>Lighter</span>
                    <button type="button" className="underline" disabled={s.logo.darkness === 0} onClick={() => setLogo({ darkness: 0 })}>{s.logo.darkness === 0 ? "Auto" : "Reset to Auto"}</button>
                    <span>Darker</span>
                  </div>
                  <input type="range" min={-50} max={50} step={5} value={s.logo.darkness} onChange={(e) => setLogo({ darkness: Number(e.target.value) })} className="w-full" aria-label="Lighter or darker" />
                </div>
                <ToggleRow label="Remove background" hint="Turns a white or near-white box around the logo into plain paper." checked={s.logo.removeBg} onChange={(v) => setLogo({ removeBg: v })} />
                <ToggleRow label="Swap black and white" hint="For logos made to sit on a dark background." checked={s.logo.invert} onChange={(v) => setLogo({ invert: v })} />
                {logoNote.map((w) => <p key={w} className="text-xs" style={{ color: "var(--danger)" }}>{w}</p>)}
              </div>
            )}
          </Row>

          <Row label="Shop name" hint="Used where a note says {shop}. Blank reads “our shop”.">
            <input className="input" maxLength={SHOP_MAX} value={s.shopName} placeholder="e.g. Funky Vault Vintage" onChange={(e) => set("shopName", e.target.value)} aria-label="Shop name" />
          </Row>

          <ToggleRow label="Greet the buyer by first name" hint={`“Thank you, ${SAMPLE_NAME}!” instead of “Thank you!”`} checked={s.showName} onChange={(v) => set("showName", v)} />

          <Row label="Your note">
            <textarea ref={noteRef} className="input min-h-[88px]" maxLength={NOTE_MAX} value={s.note} onFocus={() => setField("note")} onChange={(e) => set("note", e.target.value)} aria-label="Your note" data-testid="ty-note" />
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button type="button" className="px-2.5 min-h-[32px] rounded-full" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} onClick={() => insert("{name}", "note")}>+ Buyer&apos;s first name</button>
              <button type="button" className="px-2.5 min-h-[32px] rounded-full" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} onClick={() => insert("{shop}", "note")}>+ Shop name</button>
              <span className="ml-auto" style={{ color: s.note.length > NOTE_MAX - 15 ? "var(--danger)" : "var(--text-tertiary)" }}>{s.note.length}/{NOTE_MAX}</span>
            </div>
            <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Prints as: &ldquo;{fillNote(s.note, s.showName ? SAMPLE_NAME : "", s.shopName) || "(no note)"}&rdquo;</p>
            {undoNote !== null && (
              <button type="button" className="text-xs underline self-start flex items-center gap-1" onClick={() => { set("note", undoNote); setUndoNote(null); }}><Undo2 className="w-3.5 h-3.5" /> Undo: put my note back</button>
            )}
            {blocked.length > 0 && (
              <p className="text-xs" role="alert" style={{ color: "var(--danger)" }}>
                eBay doesn&apos;t allow {blocked.map((b) => b.reason).join(", ")} on package inserts. Take out &ldquo;{blocked[0].words}&rdquo;.
              </p>
            )}
            {soft && !blocked.length && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>{soft}</p>}
            {noPrint && !blocked.length && <p className="text-xs" role="alert" style={{ color: "var(--danger)" }}>{noPrint}</p>}

            <button type="button" className="text-sm font-medium self-start underline min-h-[36px]" aria-expanded={ideasOpen} onClick={() => setIdeasOpen((v) => !v)} data-testid="ty-ideas">Need ideas? Pick a style</button>
            {ideasOpen && (
              <div className="rounded-lg p-3 flex flex-col gap-2" style={{ border: "1px solid var(--glass-line)", background: "var(--glass)" }} data-testid="ty-ideas-panel">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs min-w-0 flex-1 basis-48" style={{ color: "var(--text-secondary)" }}>What do you want it to say? Tap one to use it, then change anything.</p>
                  <button type="button" className="btn text-xs min-h-[36px] flex-none" onClick={surprise}><Dices className="w-3.5 h-3.5" /> Surprise me</button>
                </div>
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Note styles">
                  {NOTE_STYLES.map((st) => (
                    <button key={st.id} type="button" role="tab" aria-selected={style === st.id} onClick={() => setStyle(st.id)}
                      className="text-xs px-3 min-h-[34px] rounded-full"
                      style={{ background: style === st.id ? "var(--accent)" : "var(--bg-surface)", color: style === st.id ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>{st.label}</button>
                  ))}
                </div>
                {style0.notes.filter((n) => !n.needsCoupon || (coupon && s.showCoupon)).map((n) => (
                  <button key={n.text} type="button" onClick={() => void applySuggestion(n.text)} className="text-left text-sm p-2.5 rounded-lg break-words" style={{ background: "var(--bg-surface)", border: "1px solid var(--glass-line)" }}>
                    {fillNote(n.text, s.showName ? SAMPLE_NAME : "", s.shopName)}
                  </button>
                ))}
              </div>
            )}
          </Row>

          <div className="flex flex-col gap-2 rounded-lg p-3" style={{ border: "1px solid var(--glass-line)" }}>
            <button type="button" className="w-full flex items-center justify-between gap-2 text-sm font-medium text-left min-h-[36px]" aria-expanded={wordsOpen} onClick={() => setWordsOpen((v) => !v)} data-testid="ty-words">
              <span>Your own words &amp; symbols</span>
              <ChevronDown className={`w-4 h-4 flex-none transition-transform ${wordsOpen ? "rotate-180" : ""}`} />
            </button>
            {!wordsOpen && <p className="text-xs -mt-1" style={{ color: "var(--text-tertiary)" }}>Change the headline, add a top line, a sign-off like &ldquo;xo, Sel ♡&rdquo;, a line of symbols.</p>}
            {wordsOpen && (
              <div className="flex flex-col gap-3">
                {([
                  ["headline", "Headline", HEADLINE_MAX, s.showName ? "Thank you, {name}!" : "Thank you!", "Blank = the usual “Thank you!”."],
                  ["topLine", "Top line (above everything)", LINE_MAX, "e.g. Funky Vault Vintage ✦ Miami", ""],
                  ["signOff", "Sign-off (under the note)", LINE_MAX, "e.g. xo, Sel ♡", ""],
                ] as Array<[Exclude<WordField, "note">, string, number, string, string]>).map(([k, label, max, ph, hint]) => (
                  <div key={k} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-medium" style={{ color: "var(--text-secondary)" }} htmlFor={`ty-${k}`}>{label}</label>
                      <span className="text-[11px] tabular-nums" style={{ color: [...s[k]].length > max - 5 ? "var(--danger)" : "var(--text-tertiary)" }}>{[...s[k]].length}/{max}</span>
                    </div>
                    <input id={`ty-${k}`} className="input" value={s[k]} placeholder={ph} maxLength={max + 4} data-testid={`ty-${k}`}
                      ref={(el) => { fieldRefs.current[k] = el; }} onFocus={() => setField(k)}
                      onChange={(e) => set(k, [...e.target.value].slice(0, max).join(""))} />
                    {hint && <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>{hint}</p>}
                  </div>
                ))}
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Symbols: tap one to add it to {fieldName[field]}</p>
                  <div className="flex flex-wrap gap-1" data-testid="ty-symbols">
                    {CARD_SYMBOLS.map((sym) => (
                      <button key={sym} type="button" aria-label={`Add ${sym}`} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(sym, field, false)}
                        className="min-w-[40px] min-h-[40px] rounded-lg text-lg" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>{sym}</button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    <button type="button" className="px-2.5 min-h-[32px] rounded-full" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} onMouseDown={(e) => e.preventDefault()} onClick={() => insert("{name}")}>+ Buyer&apos;s first name</button>
                    <button type="button" className="px-2.5 min-h-[32px] rounded-full" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }} onMouseDown={(e) => e.preventDefault()} onClick={() => insert("{shop}")}>+ Shop name</button>
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--text-tertiary)" }}>Emoji (like ❤️ 😊) print as black blobs on thermal paper, so use these instead.</p>
                </div>
                <div className="flex flex-col gap-1">
                  <p className="text-xs font-medium" style={{ color: "var(--text-secondary)" }}>Line of symbols (between the note and the coupon)</p>
                  <div role="radiogroup" aria-label="Line of symbols" className="flex flex-wrap gap-1.5">
                    {(["", ...DIVIDER_PRESETS] as string[]).map((d) => {
                      const on = !customDivider && s.divider === d;
                      return (
                        <button key={d || "none"} type="button" role="radio" aria-checked={on} onClick={() => { setCustomDivider(false); set("divider", d); }}
                          className="text-xs px-3 min-h-[36px] rounded-full" style={{ background: on ? "var(--accent)" : "var(--glass)", color: on ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>{d || "None"}</button>
                      );
                    })}
                    <button type="button" role="radio" aria-checked={customDivider || (!!s.divider && !(DIVIDER_PRESETS as readonly string[]).includes(s.divider))} onClick={() => setCustomDivider(true)}
                      className="text-xs px-3 min-h-[36px] rounded-full" style={{ background: customDivider || (!!s.divider && !(DIVIDER_PRESETS as readonly string[]).includes(s.divider)) ? "var(--accent)" : "var(--glass)", color: customDivider || (!!s.divider && !(DIVIDER_PRESETS as readonly string[]).includes(s.divider)) ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>My own</button>
                  </div>
                  {(customDivider || (!!s.divider && !(DIVIDER_PRESETS as readonly string[]).includes(s.divider))) && (
                    <input className="input" value={s.divider} placeholder="e.g. ♡ ✿" aria-label="Your own line of symbols" data-testid="ty-divider"
                      onChange={(e) => set("divider", [...e.target.value].slice(0, DIVIDER_MAX).join(""))} />
                  )}
                </div>
                {(s.headline || s.topLine || s.signOff || s.divider) && (
                  <button type="button" className="text-xs underline self-start min-h-[32px]" onClick={() => { setCustomDivider(false); setS((p) => ({ ...p, headline: "", topLine: "", signOff: "", divider: "" })); }}>Clear my own words</button>
                )}
              </div>
            )}
          </div>

          <CardBackgroundSection value={s.background} onChange={(v) => set("background", v)} card={lastCard} couponOn={s.showCoupon && !!coupon} photoLogo={s.logo?.style === "dots"} />

          <ThankYouCouponSection showCoupon={s.showCoupon} onShowCoupon={(v) => set("showCoupon", v)} onCoupon={setCoupon} />

          <ToggleRow label="“Message us on eBay first” line" hint="Something not right? Message us on eBay first. We'll make it right. Recommended: heads off returns." checked={s.showHelp} onChange={(v) => set("showHelp", v)} />

          <Row label="Care tip">
            <Chips label="Care tip" value={s.careMode} onChange={(v) => set("careMode", v)} options={[["match", "Match what sold (recommended)"], ["pick", "Pick one"], ["off", "Off"]]} />
            {s.careMode === "match" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Jeans get a denim tip, jackets a jacket tip, and so on.</p>}
            {s.careMode === "pick" && (
              <select className="input" value={CARE_TIPS.includes(s.careTip) ? s.careTip : CARE_TIPS[0]} onChange={(e) => set("careTip", e.target.value)} aria-label="Care tip">
                {CARE_TIPS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            )}
          </Row>

        </div>

        <div className="order-1 lg:order-2 lg:sticky lg:top-4 flex flex-col items-center gap-2 min-w-0">
          <p className="text-xs font-medium self-start lg:self-center" style={{ color: "var(--text-secondary)" }}>Preview, exactly as it prints {rendering && <Loader2 className="inline w-3 h-3 animate-spin" />}</p>
          <canvas ref={previewRef} data-testid="ty-preview" aria-label="Card preview" style={{ width: 200, height: 300, background: "#fff", border: "1px solid var(--glass-line)", borderRadius: 4 }} />
          {fitInfo.overflow
            ? <p className="text-xs text-center" role="alert" style={{ color: "var(--danger)" }} data-testid="ty-overflow">Too much for one card: the bottom gets cut off. Make the letters or logo smaller, or shorten the note.</p>
            : fitInfo.fit < 1 && <p className="text-xs text-center" style={{ color: "var(--text-tertiary)" }}>Letters made smaller to fit. A shorter note prints bigger.</p>}
          {bgMode !== "one" && bgPool.length > 1 && (
            <div className="flex flex-wrap items-center justify-center gap-2" data-testid="ty-preview-next">
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                {bgMode === "rotate" ? `Pattern ${bgPool.indexOf(previewBg) + 1} of ${bgPool.length}: ${patternLabel(previewBg)}` : `One of the mix: ${patternLabel(previewBg)}`}
              </p>
              <button type="button" className="btn text-xs min-h-[36px]" onClick={showNext}>Show next</button>
            </div>
          )}
          <p className="text-[11px] text-center" style={{ color: "var(--text-tertiary)" }}>Sample buyer: {SAMPLE_NAME} · {SAMPLE.titles[0]}</p>
        </div>
      </div>

      {status && <p className="text-xs" role="status" style={{ color: status.ok ? "var(--success)" : "var(--danger)" }}>{status.text}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary min-h-[44px] px-4" disabled={busy || !dirty || blocked.length > 0 || !!noPrint || !available} onClick={() => void save()} data-testid="ty-save">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : null} {dirty ? "Save" : "Saved"}
        </button>
        <button type="button" className="btn min-h-[44px] px-4" disabled={!testFile} data-testid="ty-test"
          onClick={() => { if (!testFile) return; if (share) void shareCards(testFile).then((r) => { if (r === "failed") saveCards(testFile); }); else saveCards(testFile); }}>
          {share ? <Printer className="w-4 h-4" /> : <Download className="w-4 h-4" />} Print a test card
        </button>
        <button type="button" className="btn min-h-[44px] px-4" onClick={() => void reset()}>Start over</button>
      </div>
    </div>
  );
}
