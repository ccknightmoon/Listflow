"use client";

// Home: one line when photo storage or this month's photo downloads are
// getting close to the free-plan limits (src/lib/storage-usage.ts).
// Admins only (the route answers { hidden: true } for everyone else).
import { useEffect, useState } from "react";
import Link from "next/link";
import { HardDrive } from "lucide-react";
import { apiFetch } from "@/lib/api";

type Usage = { hidden?: boolean; warnings?: string[]; storage?: { level: string }; downloads?: { level: string } };

export default function StorageAlert() {
  const [u, setU] = useState<Usage | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiFetch<Usage>("/api/storage-usage", { redirectOnUnauthorized: false })
      .then((d) => { if (!cancelled) setU(d); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!u || u.hidden || !u.warnings?.length) return null;
  const full = u.storage?.level === "full" || u.downloads?.level === "full";
  return (
    <div className="card p-3 mb-3 flex items-start gap-2 text-sm" role="status" data-testid="storage-alert">
      <HardDrive className="w-4 h-4 shrink-0 mt-0.5" style={{ color: full ? "var(--danger)" : "var(--warning-text)" }} />
      <Link href="/settings?s=photos" className="flex-1 underline-offset-2 hover:underline">
        {u.warnings.join(" ")}
      </Link>
    </div>
  );
}
