"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import HaulsPanel from "@/components/business/HaulsPanel";
import AgingPanel from "@/components/business/AgingPanel";
import TaxPanel from "@/components/business/TaxPanel";
import PricingCoachPanel from "@/components/business/PricingCoachPanel";
import WeeklyPanel from "@/components/business/WeeklyPanel";
import StoreProfitPanel from "@/components/business/StoreProfitPanel";
import SourcingTipsPanel from "@/components/business/SourcingTipsPanel";

// Business: the money side of reselling. Hauls + profit (Phase 1); aging
// stock with views and the price-drop ladder preview (Phase 2).
const TABS = [{ id: "week", label: "This week" }, { id: "hauls", label: "Hauls & profit" }, { id: "aging", label: "Aging stock" }, { id: "coach", label: "Pricing coach" }, { id: "profit", label: "Store profit" }, { id: "sourcing", label: "Sourcing tips" }, { id: "taxes", label: "Taxes" }] as const;
type TabId = (typeof TABS)[number]["id"];

export default function BusinessPage() {
  const [tab, setTab] = useState<TabId>("week");
  // Deep link: /business?tab=<id> opens that tab.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on arrival
    if (t && TABS.some((x) => x.id === t)) setTab(t as TabId);
  }, []);
  // Keep the tab in the URL (replace, not push) so Back returns to it.
  const selectTab = (id: TabId) => {
    setTab(id);
    const u = new URL(window.location.href);
    u.searchParams.set("tab", id);
    window.history.replaceState(window.history.state, "", u.toString());
  };
  const [thisYear] = useState(() => new Date().getFullYear());
  return (
    <main className="relative min-h-screen max-w-md lg:max-w-[1100px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-24">
      <div className="flex items-center gap-3 mb-4">
        <Link href="/dashboard" aria-label="Back to Home" className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center flex-none lg:hidden" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <h1 className="text-xl font-medium flex-1">Business</h1>
      </div>
      <div className="flex gap-2 mb-4 overflow-x-auto" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} type="button" onClick={() => selectTab(t.id)}
            className="text-xs px-3 py-1.5 rounded-full whitespace-nowrap"
            style={{ background: tab === t.id ? "var(--accent-tint)" : "var(--glass)", color: tab === t.id ? "var(--accent-soft)" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "week" && <WeeklyPanel />}
      {tab === "hauls" && <HaulsPanel />}
      {tab === "aging" && <AgingPanel />}
      {tab === "coach" && <PricingCoachPanel />}
      {tab === "profit" && <StoreProfitPanel thisYear={thisYear} />}
      {tab === "sourcing" && <SourcingTipsPanel />}
      {tab === "taxes" && <TaxPanel thisYear={thisYear} />}
    </main>
  );
}
