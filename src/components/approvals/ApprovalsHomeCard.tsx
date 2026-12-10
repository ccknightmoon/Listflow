"use client";

// Home: "Listflow is waiting for your OK · N changes" when an ask-first
// automation has a request open. Hidden when nothing waits.
import { useEffect, useState } from "react";
import Link from "next/link";
import { ShieldCheck, ChevronRight } from "lucide-react";
import { apiFetch } from "@/lib/api";

export default function ApprovalsHomeCard() {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    let off = false;
    apiFetch<{ waiting?: number }>("/api/automation/proposals?count=1").then((r) => { if (!off) setWaiting(r.waiting ?? 0); }, () => {});
    return () => { off = true; };
  }, []);
  if (waiting <= 0) return null;
  return (
    <Link href="/approvals" className="card p-3 mb-2 flex items-center gap-3 min-h-[52px]" data-testid="approvals-home">
      <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
      <span className="flex-1 text-sm font-semibold">Waiting for your OK <span className="font-normal" style={{ color: "var(--text-secondary)" }}>· {waiting} change{waiting === 1 ? "" : "s"}</span></span>
      <ChevronRight className="w-4 h-4" />
    </Link>
  );
}
