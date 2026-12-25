"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import HaulsPanel from "@/components/business/HaulsPanel";
import AgingPanel from "@/components/business/AgingPanel";
import ListingFeesPanel from "@/components/business/ListingFeesPanel";
import ShippingWeightsPanel from "@/components/business/ShippingWeightsPanel";
import TaxPanel from "@/components/business/TaxPanel";
import PricingCoachPanel from "@/components/business/PricingCoachPanel";
import WeeklyPanel from "@/components/business/WeeklyPanel";
import StoreProfitPanel from "@/components/business/StoreProfitPanel";
import SourcingTipsPanel from "@/components/business/SourcingTipsPanel";
import FunnelPanel from "@/components/business/FunnelPanel";
import PromotedRoiPanel from "@/components/business/PromotedRoiPanel";
import ListingPaceCard from "@/components/ListingPaceCard";
import SpeedStatsCard from "@/components/SpeedStatsCard";
import SellerLevelCard from "@/components/SellerLevelCard";
import ExpensesLog from "@/components/business/ExpensesLog";

// Business: the money side of reselling. Hauls + profit (Phase 1); aging
// stock with views and the price-drop ladder preview (Phase 2).
// 5 tabs (plan item 9, was 7): aging + pricing coach are one "Aging &
// prices" view, store profit + taxes one "Profit & taxes" view. Old links
// (?tab=coach / ?tab=taxes) land on the merged tab.
const TABS = [{ id: "week", label: "Last 7 days" }, { id: "hauls", label: "Hauls" }, { id: "aging", label: "Aging & prices" }, { id: "profit", label: "Profit & taxes" }, { id: "sourcing", label: "Sourcing tips" }] as const;
type TabId = (typeof TABS)[number]["id"];
const OLD_TABS: Record<string, TabId> = { coach: "aging", taxes: "profit" };

export default function BusinessPage() {
  const [tab, setTab] = useState<TabId>("week");
  // Deep link: /business?tab=<id> opens that tab.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the URL once on arrival
    const mapped = t ? OLD_TABS[t] ?? t : null;
    if (mapped && TABS.some((x) => x.id === mapped)) setTab(mapped as TabId);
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
            className="text-xs px-3 min-h-[36px] rounded-full whitespace-nowrap"
            style={{ background: tab === t.id ? "var(--accent-tint)" : "var(--glass)", color: tab === t.id ? "var(--accent-soft)" : "var(--text-secondary)", border: "1px solid var(--glass-line)" }}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "week" && (
        <div className="flex flex-col gap-3">
          <WeeklyPanel />
          <ListingPaceCard />
          <SpeedStatsCard />
          <SellerLevelCard />
        </div>
      )}
      {tab === "hauls" && <HaulsPanel />}
      {tab === "aging" && <div className="flex flex-col gap-6"><AgingPanel /><section><h2 className="text-sm font-semibold mb-2">Listing fees</h2><ListingFeesPanel /></section><section><h2 className="text-sm font-semibold mb-2">Pricing coach</h2><PricingCoachPanel /></section></div>}
      {tab === "profit" && <div className="flex flex-col gap-6"><StoreProfitPanel thisYear={thisYear} /><section><h2 className="text-sm font-semibold mb-2">Are ads paying?</h2><PromotedRoiPanel /></section><section><h2 className="text-sm font-semibold mb-2">Shipping weights</h2><ShippingWeightsPanel /></section><section><h2 className="text-sm font-semibold mb-2">Taxes</h2><TaxPanel thisYear={thisYear} /></section><section><h2 className="text-sm font-semibold mb-2">Miles &amp; supplies</h2><ExpensesLog thisYear={thisYear} /></section></div>}
      {tab === "sourcing" && <div className="flex flex-col gap-6"><Link href="/buy-or-skip" className="card p-4 flex flex-col gap-1" data-testid="buy-or-skip-link"><span className="text-sm font-semibold">Buy or skip?</span><span className="text-xs" style={{ color: "var(--text-secondary)" }}>At the rag house: type a brand or snap the tag to see how items like it sold for you.</span></Link><FunnelPanel /><section><h2 className="text-sm font-semibold mb-2">What to buy now</h2><SourcingTipsPanel /></section></div>}
    </main>
  );
}
