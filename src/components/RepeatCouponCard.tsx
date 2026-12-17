"use client";

// Settings → Automation → "Thank-you coupon": the code itself is made and
// managed on the Thank-you card screen (one place); this shows its status.
import { useEffect, useState } from "react";
import Link from "next/link";
import type { CouponState, RepeatCoupon } from "@/lib/repeat-coupon";

export default function RepeatCouponCard() {
  const [s, setS] = useState<{ saved: RepeatCoupon | null; state: CouponState | null } | null>(null);
  useEffect(() => {
    fetch("/api/automation/repeat-coupon").then((r) => (r.ok ? r.json() : null)).then(setS).catch(() => setS(null));
  }, []);
  const c = s?.saved;
  const live = c && s?.state !== "expired";
  return (
    <div data-testid="repeat-coupon">
      <p className="text-sm font-medium">Thank-you discount code</p>
      <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
        {live
          ? `${c.code}: ${c.percent}% off${c.minSpend > 0 ? ` orders of $${c.minSpend}+` : ""}, until ${new Date(c.endDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}. Prints on your thank-you cards and packing slips.`
          : "A private eBay coupon printed on your thank-you cards and packing slips, so buyers come back."}
      </p>
      <Link className="text-xs underline inline-block mt-1 min-h-[32px]" href="/settings?s=shipping">{live ? "Change it on the Thank-you card screen" : "Make one on the Thank-you card screen"}</Link>
    </div>
  );
}
