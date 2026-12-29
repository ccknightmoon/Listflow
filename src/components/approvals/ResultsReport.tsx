"use client";

// Approvals → "What it earned" (round 5): price drops and offers Listflow
// sent in the last 60 days and how many of those items sold within 14 days.
import { useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import { apiFetch } from "@/lib/api";

export default function ResultsReport() {
  const [lines, setLines] = useState<string[] | null>(null);
  useEffect(() => {
    apiFetch<{ lines?: string[] }>("/api/automation/results").then((r) => setLines(r.lines ?? []), () => setLines([]));
  }, []);
  if (!lines?.length) return null;
  return (
    <section className="card p-3 mb-3" data-testid="automation-results">
      <p className="text-sm font-semibold flex items-center gap-2"><BarChart3 className="w-4 h-4" style={{ color: "var(--accent-text)" }} /> What it earned (last 60 days)</p>
      <ul className="mt-1 text-xs flex flex-col gap-1 list-disc pl-4" style={{ color: "var(--text-secondary)" }}>
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      <p className="text-xs mt-1" style={{ color: "var(--text-tertiary)" }}>From your own sales. Some of these might have sold anyway; it shows what happened after.</p>
    </section>
  );
}
