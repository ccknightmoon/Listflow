"use client";

// Home: "Get set up" checklist for new sellers. Disappears once the
// required steps are done (an existing, set-up account never sees it).
import { useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { OnboardingStep } from "@/lib/onboarding";

export function OnboardingView({ steps }: { steps: OnboardingStep[] }) {
  const done = steps.filter((s) => s.done && !s.optional).length;
  const total = steps.filter((s) => !s.optional).length;
  return (
    <div className="card p-4 mb-3" data-testid="onboarding">
      <p className="text-sm font-medium">Get set up · {done}/{total}</p>
      <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>How it works: photograph items → the AI fills title, specifics and price → you check → List. Nothing goes to eBay until you tap List (or turn on Auto-list in Settings).</p>
      <ul className="mt-2 flex flex-col gap-2">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-2 text-xs">
            {s.done ? <CheckCircle2 className="w-4 h-4 flex-none" style={{ color: "var(--success)" }} /> : <Circle className="w-4 h-4 flex-none" style={{ color: "var(--text-tertiary)" }} />}
            <div className="flex-1">
              {s.done ? <span style={{ color: "var(--text-secondary)", textDecoration: "line-through" }}>{s.title}</span> : (s.href.startsWith("/api/") ? <a className="font-medium underline" href={s.href}>{s.title}</a> : <Link className="font-medium underline" href={s.href}>{s.title}</Link>)}
              {!s.done && <p style={{ color: "var(--text-tertiary)" }}>{s.detail}</p>}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function OnboardingChecklist() {
  const [state, setState] = useState<{ steps: OnboardingStep[]; complete: boolean } | null>(null);
  useEffect(() => {
    apiFetch<{ steps: OnboardingStep[]; complete: boolean }>("/api/onboarding").then(setState, () => setState(null));
  }, []);
  if (!state || state.complete) return null;
  return <OnboardingView steps={state.steps} />;
}
