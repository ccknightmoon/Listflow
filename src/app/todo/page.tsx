"use client";
// To do: what the daily roundup alert opens. The alerts from the last 48
// hours, grouped by kind, soonest-to-act first, each opening its screen.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, ChevronRight, Loader2, Settings } from "lucide-react";
import { apiFetch } from "@/lib/api";
import { goBack } from "@/lib/back-nav";
import { ALERT_LABELS, type AlertType } from "@/lib/notifications";

interface Item { id: number; type: AlertType; title: string; body: string; url: string; created_at: string; sent_at: string | null }

// What to act on first: things that expire or have a deadline.
const ORDER: AlertType[] = ["offers", "watcherOffers", "ship", "approvals", "returns", "questions", "reviews", "reviewReady", "sale", "pace", "weekly", "didIt", "vacation", "storage"];

function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

export default function TodoPage() {
  const router = useRouter();
  const [items, setItems] = useState<Item[] | null>(null);

  useEffect(() => {
    apiFetch<{ items: Item[] }>("/api/notifications/recent").then((r) => setItems(r.items ?? []), () => setItems([]));
  }, []);

  const groups = ORDER.map((t) => ({ type: t, list: (items ?? []).filter((i) => i.type === t) })).filter((g) => g.list.length);

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[900px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-8">
      <div className="flex items-center gap-3 mb-4">
        <button type="button" onClick={() => goBack(router)} aria-label="Back" className="w-11 h-11 rounded-[12px] flex items-center justify-center flex-none" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-5 h-5" />
        </button>
        <h1 className="text-xl font-bold flex-1">To do</h1>
        <Link href="/settings?s=alerts" aria-label="Notification settings" className="w-11 h-11 rounded-[12px] flex items-center justify-center" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <Settings className="w-5 h-5" />
        </Link>
      </div>
      <p className="text-sm mb-4" style={{ color: "var(--text-secondary)" }}>Your alerts from the last 2 days, most urgent first.</p>
      {items === null && <Loader2 className="w-5 h-5 animate-spin" />}
      {items && !groups.length && <div className="card p-4 text-sm">Nothing waiting. You&apos;re all caught up.</div>}
      {groups.map((g) => (
        <section key={g.type} className="card p-4 mb-3" data-testid={`todo-${g.type}`}>
          <p className="font-semibold">{ALERT_LABELS[g.type].title} <span style={{ color: "var(--text-tertiary)" }}>({g.list.length})</span></p>
          <ul className="mt-2">
            {g.list.slice(0, 10).map((i) => (
              <li key={i.id}>
                <Link href={i.url || "/"} className="flex items-center gap-2 py-2 text-sm">
                  <span className="flex-1 min-w-0">
                    <span className="block truncate font-medium">{i.title}</span>
                    {i.body && <span className="block truncate text-xs" style={{ color: "var(--text-secondary)" }}>{i.body}</span>}
                    <span className="block text-xs" style={{ color: "var(--text-tertiary)" }}>{ago(i.created_at)}{i.sent_at ? "" : " · in your next roundup"}</span>
                  </span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
