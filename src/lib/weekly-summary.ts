// Weekly summary (release/v3): what sold, profit, what's stuck, what to source
// more of. Pure. In the app (Business → This week) it uses the exact Sales
// feed; the optional Monday email / push uses Listflow's own records
// (approximate) so the cron never needs another seller's data.

export interface SoldLine {
  title: string;
  price: number; // item total (per line)
  fee: number | null; // eBay fee when known
  cost: number | null; // what the seller paid; null = not entered
  brand: string | null;
  itemType: string | null;
  soldAt: string;
}

export interface LiveLine {
  title: string;
  price: number | null;
  listedAt: string | null;
  brand: string | null;
  itemType: string | null;
}

export interface WeeklySummary {
  from: string;
  to: string;
  soldCount: number;
  revenue: number;
  profit: number;
  /** Sales whose cost isn't entered: their profit counts revenue − fee only. */
  missingCost: number;
  approximate: boolean;
  topSold: Array<{ title: string; price: number }>;
  stuckCount: number;
  stuck: Array<{ title: string; price: number | null; days: number }>;
  sourceMore: Array<{ label: string; sold30: number; live: number; why: string }>;
  /** Recent hauls (bought in the last 90 days): did the trip pay off yet? */
  hauls?: Array<{ name: string; costIn: number; netOut: number; sold: number; items: number; breakEvenOn: string | null }>;
}

const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const label = (brand: string | null, type: string | null) => [brand && !/^unbranded$/i.test(brand) ? brand : null, type].filter(Boolean).join(" ") || null;

export function buildWeeklySummary(sold: SoldLine[], live: LiveLine[], now: number, opts: { stuckDays?: number; approximate?: boolean } = {}): WeeklySummary {
  const from = now - 7 * DAY;
  const week = sold.filter((s) => { const t = Date.parse(s.soldAt); return t >= from && t < now; });
  const revenue = week.reduce((t, s) => t + s.price, 0);
  const profit = week.reduce((t, s) => t + s.price - (s.fee ?? 0) - (s.cost ?? 0), 0);
  const stuckDays = opts.stuckDays ?? 60;
  const stuckAll = live
    .map((l) => ({ title: l.title, price: l.price, days: l.listedAt ? Math.floor((now - Date.parse(l.listedAt)) / DAY) : -1 }))
    .filter((x) => x.days >= stuckDays)
    .sort((a, b) => b.days - a.days);
  // Source more of: what sold in 30 days relative to how much of it is still live (sell-through).
  const sold30 = new Map<string, number>();
  for (const s of sold) {
    if (now - Date.parse(s.soldAt) > 30 * DAY) continue;
    const k = label(s.brand, s.itemType);
    if (k) sold30.set(k, (sold30.get(k) ?? 0) + 1);
  }
  const liveBy = new Map<string, number>();
  for (const l of live) {
    const k = label(l.brand, l.itemType);
    if (k) liveBy.set(k, (liveBy.get(k) ?? 0) + 1);
  }
  const sourceMore = [...sold30.entries()]
    .filter(([, n]) => n >= 2)
    .map(([k, n]) => ({ label: k, sold30: n, live: liveBy.get(k) ?? 0, rate: n / (n + (liveBy.get(k) ?? 0)) }))
    .sort((a, b) => b.rate - a.rate || b.sold30 - a.sold30)
    .slice(0, 3)
    .map(({ label: l, sold30: n, live: lv }) => ({ label: l, sold30: n, live: lv, why: `${n} sold in 30 days, ${lv} still listed` }));
  return {
    from: new Date(from).toISOString(),
    to: new Date(now).toISOString(),
    soldCount: week.length,
    revenue: r2(revenue),
    profit: r2(profit),
    missingCost: week.filter((s) => s.cost == null).length,
    approximate: !!opts.approximate,
    topSold: [...week].sort((a, b) => b.price - a.price).slice(0, 5).map((s) => ({ title: s.title, price: r2(s.price) })),
    stuckCount: stuckAll.length,
    stuck: stuckAll.slice(0, 5),
    sourceMore,
  };
}

export function summaryText(s: WeeklySummary, appUrl: string): { subject: string; text: string; push: { title: string; body: string; url: string } } {
  const money = (n: number) => `$${n.toFixed(2)}`;
  const lines = [
    `Sold: ${s.soldCount} item${s.soldCount === 1 ? "" : "s"} for ${money(s.revenue)}${s.approximate ? " (approx.)" : ""}.`,
    `Profit: ${money(s.profit)}${s.missingCost ? ` — ${s.missingCost} sale${s.missingCost === 1 ? " has" : "s have"} no cost entered` : ""}.`,
    ...(s.topSold.length ? ["Best sellers:", ...s.topSold.map((t) => `- ${t.title} — ${money(t.price)}`)] : []),
    `Stuck 60+ days: ${s.stuckCount}.`,
    ...(s.sourceMore.length ? ["Source more of:", ...s.sourceMore.map((x) => `- ${x.label} (${x.why})`)] : []),
    ...(s.hauls?.length
      ? ["Hauls:", ...s.hauls.map((h) => `- ${h.name}: ${money(h.costIn)} in, ${money(h.netOut)} back, ${h.sold} of ${h.items} sold${h.breakEvenOn ? `, paid off ${h.breakEvenOn}` : h.costIn > 0 ? `, ${money(Math.max(0, h.costIn - h.netOut))} to go` : ""}`)]
      : []),
    "",
    `Exact numbers: ${appUrl}/business?tab=week`,
  ];
  return {
    subject: `Listflow week: ${s.soldCount} sold, ${money(s.revenue)}`,
    text: lines.join("\n"),
    push: { title: "Your week on Listflow", body: `${s.soldCount} sold · ${money(s.revenue)} · ${s.stuckCount} stuck`, url: "/business?tab=week" },
  };
}

/** Send the optional email/push? Mondays (UTC), at most once per 6 days. */
export function weeklyDue(lastSentAt: string | null, now: number): boolean {
  if (new Date(now).getUTCDay() !== 1) return false;
  return !lastSentAt || now - Date.parse(lastSentAt) >= 6 * DAY;
}
