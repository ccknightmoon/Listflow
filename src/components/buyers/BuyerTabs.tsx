"use client";

import Link from "next/link";

/**
 * One "Buyers" inbox: offers and buyer questions are two tabs of the same
 * place (nav has a single "Buyers" entry). Each tab is its own page so deep
 * links (/offers, /messages) keep working.
 */
const TABS = [
  { href: "/offers", label: "Offers" },
  { href: "/messages", label: "Messages" },
  { href: "/returns", label: "Returns" },
  { href: "/feedback", label: "Feedback" },
  { href: "/ship", label: "To ship" },
] as const;

export function BuyerTabs({ current }: { current: "/offers" | "/messages" | "/returns" | "/feedback" }) {
  return (
    <nav aria-label="Buyers" className="flex gap-0.5 min-[375px]:gap-1 p-1 mb-5 rounded-2xl" style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}>
      {TABS.map((t) => {
        const active = t.href === current;
        return (
          <Link
            key={t.href}
            href={t.href}
            replace={t.href !== "/ship"}
            aria-current={active ? "page" : undefined}
            className="flex-1 min-w-0 min-h-[40px] px-0.5 flex items-center justify-center text-center leading-tight rounded-xl text-[12px] min-[375px]:text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            style={{ background: active ? "var(--accent)" : "transparent", color: active ? "#fff" : "var(--text-secondary)" }}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
