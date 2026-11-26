"use client";

// Small on/off switch used by the automation settings.
export default function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className="relative w-10 h-6 rounded-full flex-none transition-colors"
      style={{ background: checked ? "var(--accent)" : "var(--glass-line)", opacity: disabled ? 0.5 : 1 }}>
      <span className="absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all" style={{ left: checked ? 18 : 2 }} />
    </button>
  );
}
