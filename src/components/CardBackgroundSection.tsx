"use client";

// Thank-you card → "Background art": thin patterns that fill the empty space
// (border, corners or the whole card with clear space behind the words).
// Off by default. Swatches are drawn by the same code that prints them.

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Dices } from "lucide-react";
import {
  BG_CATEGORIES, BG_PATTERNS, BG_PLACEMENTS, BG_STRENGTHS, hasBackground, patternCategory, patternLayer,
  type BgCategory, type CardBackground,
} from "@/lib/card-patterns";
import { paintBits } from "@/lib/thank-you-card-render";
import type { BitPage } from "@/lib/pdf-1bit";

const SWATCH_DOTS = 160;

function Swatch({ id, strength }: { id: string; strength: CardBackground["strength"] }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (ref.current) paintBits(ref.current, { black: patternLayer(id, strength, SWATCH_DOTS, SWATCH_DOTS), width: SWATCH_DOTS, height: SWATCH_DOTS });
  }, [id, strength]);
  return <canvas ref={ref} aria-hidden className="w-full aspect-square block rounded" style={{ background: "#fff" }} />;
}

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: Array<{ id: T; label: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className="text-xs px-3 min-h-[36px] rounded-full font-medium"
          style={{ background: value === o.id ? "var(--accent)" : "var(--glass)", color: value === o.id ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function CardBackgroundSection({ value, onChange, card, couponOn, photoLogo }: {
  value: CardBackground;
  onChange: (v: CardBackground) => void;
  /** Latest preview render (shown small inside the open section). */
  card: BitPage | null;
  couponOn: boolean;
  photoLogo: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState<BgCategory>(() => patternCategory(value.pattern) ?? "simple");
  const mini = useRef<HTMLCanvasElement | null>(null);
  const on = hasBackground(value);
  const name = BG_PATTERNS.find((p) => p.id === value.pattern)?.label;
  const set = (patch: Partial<CardBackground>) => onChange({ ...value, ...patch });

  useEffect(() => {
    if (open && card && mini.current) paintBits(mini.current, card);
  }, [open, card]);

  const inCat = BG_PATTERNS.filter((p) => p.category === cat);
  const surprise = () => {
    const pool = inCat.filter((p) => p.id !== value.pattern);
    if (pool.length) set({ pattern: pool[Math.floor(Math.random() * pool.length)].id });
  };

  return (
    <div className="flex flex-col gap-2 rounded-lg p-3" style={{ border: "1px solid var(--glass-line)" }}>
      <button type="button" className="w-full flex items-center justify-between gap-2 text-sm font-medium text-left min-h-[36px]" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="ty-bg">
        <span>Background art</span>
        <ChevronDown className={`w-4 h-4 flex-none transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {!open && (
        <p className="text-xs -mt-1" style={{ color: "var(--text-tertiary)" }}>
          {on ? `${name} · ${BG_PLACEMENTS.find((p) => p.id === value.placement)?.label} · ${value.strength === "light" ? "Light" : "Medium"}` : "Fill the empty space with a pattern. Off now."}
        </p>
      )}
      {open && (
        <div className="flex flex-col gap-3" data-testid="ty-bg-panel">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs min-w-0 flex-1 basis-48" style={{ color: "var(--text-secondary)" }}>Pick a pattern. Words always get a clear space, so they stay easy to read.</p>
            <button type="button" className="btn text-xs min-h-[36px] flex-none" onClick={surprise}><Dices className="w-3.5 h-3.5" /> Surprise me</button>
          </div>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Pattern kinds">
            {BG_CATEGORIES.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)}
                className="text-xs px-3 min-h-[34px] rounded-full"
                style={{ background: cat === c.id ? "var(--accent)" : "var(--bg-surface)", color: cat === c.id ? "#fff" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>{c.label}</button>
            ))}
          </div>
          <div role="radiogroup" aria-label="Pattern" className="grid grid-cols-3 sm:grid-cols-5 gap-2" data-testid="ty-bg-patterns">
            {[{ id: "none", label: "None" }, ...inCat].map((p) => {
              const picked = value.pattern === p.id || (p.id === "none" && !on);
              return (
                <button key={p.id} type="button" role="radio" aria-checked={picked} onClick={() => set({ pattern: p.id })}
                  className="relative flex flex-col gap-1 p-1.5 rounded-lg text-left"
                  style={{ background: "var(--bg-surface)", border: picked ? "2px solid var(--accent)" : "1px solid var(--glass-line)" }}>
                  {p.id === "none"
                    ? <span className="w-full aspect-square rounded flex items-center justify-center text-xs" style={{ background: "#fff", color: "#666" }}>Plain</span>
                    : <Swatch id={p.id} strength={value.strength} />}
                  <span className="text-[11px] leading-tight break-words" style={{ color: "var(--text-secondary)" }}>{p.label}</span>
                  {picked && <Check className="absolute top-1 right-1 w-4 h-4 rounded-full p-0.5" style={{ background: "var(--accent)", color: "#fff" }} />}
                </button>
              );
            })}
          </div>
          {on && (
            <>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">Where</p>
                <Chips label="Where the pattern goes" value={value.placement} options={BG_PLACEMENTS} onChange={(v) => set({ placement: v })} />
                {value.placement === "border" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Recommended. The border takes a little room, so long notes may print a bit smaller.</p>}
                {value.placement === "full" && <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Words, logo{couponOn ? " and the coupon box" : ""} get a clear space behind them.</p>}
                {value.placement === "full" && photoLogo && <p className="text-xs" style={{ color: "var(--text-secondary)" }}>Photo-style logos look best with Border or Corners.</p>}
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium">How dark</p>
                <Chips label="How dark" value={value.strength} options={BG_STRENGTHS} onChange={(v) => set({ strength: v })} />
                <p className="text-xs" style={{ color: "var(--text-tertiary)" }}>Light is easiest on label printers. Medium uses thicker lines.</p>
              </div>
              <div className="flex items-end gap-3">
                <canvas ref={mini} aria-label="Small preview with the pattern" style={{ width: 96, height: 144, background: "#fff", border: "1px solid var(--glass-line)", borderRadius: 4 }} />
                <button type="button" className="text-xs underline min-h-[32px]" onClick={() => set({ pattern: "none" })}>No background</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
