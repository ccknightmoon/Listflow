"use client";

// Home: one quiet line when Listflow itself found a problem (daily self-check
// or an error in the last 24 h), so nothing breaks silently. Opens Settings ->
// App health. Dismissed per problem (comes back if a newer one appears).
import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, X } from "lucide-react";
import { apiFetch } from "@/lib/api";

const KEY = "listflow:health-dismissed";

export default function HealthAlert() {
  const [s, setS] = useState<{ problems: number; latest: string | null } | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ problems: number; latest: string | null }>("/api/app-health?summary=1", { redirectOnUnauthorized: false })
      .then((d) => {
        if (cancelled) return;
        let dismissed: string | null = null;
        try { dismissed = localStorage.getItem(KEY); } catch { /* ignore */ }
        setS(d.problems > 0 && d.latest !== dismissed ? d : null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!s) return null;
  return (
    <div className="card p-3 mb-3 flex items-center gap-2 text-sm" role="status">
      <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: "var(--warning, #b7791f)" }} />
      <Link href="/settings#app-health" className="flex-1 underline-offset-2 hover:underline">
        Listflow found {s.problems === 1 ? "a problem" : `${s.problems} problems`} — tap to see and fix
      </Link>
      <button type="button" aria-label="Dismiss" className="p-1" onClick={() => { try { if (s.latest) localStorage.setItem(KEY, s.latest); } catch { /* ignore */ } setS(null); }}>
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}
