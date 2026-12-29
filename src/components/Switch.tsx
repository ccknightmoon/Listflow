"use client";

// The one on/off switch. The visible switch is 44 x 26; the tappable area is
// 44 x 44 (the invisible `before` box), so it's easy to hit with a thumb.
export default function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="relative w-11 h-[26px] rounded-full flex-none transition-colors before:content-[''] before:absolute before:-inset-y-[9px] before:inset-x-0"
      style={{ background: checked ? "var(--accent)" : "color-mix(in srgb, var(--text-tertiary) 55%, transparent)", opacity: disabled ? 0.5 : 1 }}>
      <span className="absolute top-[3px] left-0 w-5 h-5 rounded-full bg-white shadow transition-transform" style={{ transform: `translateX(${checked ? 21 : 3}px)` }} />
    </button>
  );
}
