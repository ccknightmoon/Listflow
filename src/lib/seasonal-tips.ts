// Seasonal sourcing tips (release/v3): from the seller's OWN sales by month
// and item type/category — "Hoodies sold 3× more in Nov–Dec than in an
// average month: source them now". With too little history it says so and
// shows general resale seasonality, clearly labelled as general.

export interface TipSale { soldAt: string; itemType: string | null; category?: string | null; price: number }

export interface SeasonalTip {
  label: string;
  /** Sales of this kind in the window months / its average for any 2 months. */
  lift: number;
  windowSales: number;
  totalSales: number;
  text: string;
  source: "yours" | "general";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MIN_SALES = 30;
export const MIN_MONTHS = 4;

/** General resale seasonality (clothing), used only until the seller has enough history. */
export const GENERAL: Array<{ label: string; months: number[] }> = [
  { label: "Hoodies & sweatshirts", months: [8, 9, 10, 11, 0] },
  { label: "Jackets & coats", months: [8, 9, 10, 11] },
  { label: "Sweaters", months: [9, 10, 11, 0] },
  { label: "Flannels", months: [8, 9, 10, 11] },
  { label: "Shorts", months: [2, 3, 4, 5, 6] },
  { label: "T-shirts & band tees", months: [3, 4, 5, 6, 7] },
  { label: "Swimwear", months: [3, 4, 5, 6] },
  { label: "Football jerseys", months: [7, 8, 9, 10, 11, 0] },
  { label: "Christmas / ugly sweaters", months: [9, 10, 11] },
  { label: "Halloween & costume tees", months: [8, 9] },
];

const kindOf = (s: TipSale) => (s.itemType?.trim() || s.category?.trim() || "").replace(/\s+/g, " ");

/** Tips for sourcing NOW: what sells in this month and the next (buy ~4–8 weeks ahead). */
export function seasonalTips(sales: TipSale[], now: number, max = 5): { tips: SeasonalTip[]; window: string; enoughHistory: boolean; monthsCovered: number } {
  const d = new Date(now);
  const m0 = d.getUTCMonth(), m1 = (m0 + 1) % 12;
  const window = `${MONTHS[m0]}–${MONTHS[m1]}`;
  const months = new Set(sales.map((s) => s.soldAt.slice(0, 7)));
  const enough = sales.length >= MIN_SALES && months.size >= MIN_MONTHS;
  if (!enough) {
    const tips = GENERAL.filter((g) => g.months.includes(m0) || g.months.includes(m1)).slice(0, max).map((g) => ({
      label: g.label, lift: 0, windowSales: 0, totalSales: 0, source: "general" as const,
      text: `${g.label}: usually sell well around ${window} (general resale pattern, not your data yet).`,
    }));
    return { tips, window, enoughHistory: false, monthsCovered: months.size };
  }
  const byKind = new Map<string, { total: number; win: number; monthsSeen: Set<string> }>();
  for (const s of sales) {
    const k = kindOf(s);
    if (!k) continue;
    const mm = new Date(Date.parse(s.soldAt)).getUTCMonth();
    const cur = byKind.get(k) ?? { total: 0, win: 0, monthsSeen: new Set<string>() };
    cur.total++;
    if (mm === m0 || mm === m1) cur.win++;
    cur.monthsSeen.add(s.soldAt.slice(0, 7));
    byKind.set(k, cur);
  }
  // How many of the window's calendar months the history actually contains (any year).
  const windowMonthsCovered = [...months].filter((ym) => { const mm = Number(ym.slice(5, 7)) - 1; return mm === m0 || mm === m1; }).length;
  if (!windowMonthsCovered) return { tips: [], window, enoughHistory: true, monthsCovered: months.size };
  const tips: SeasonalTip[] = [];
  for (const [label, v] of byKind) {
    if (v.total < 4 || v.win < 2) continue;
    const perMonthAll = v.total / months.size;
    const perMonthWin = v.win / windowMonthsCovered;
    const lift = perMonthWin / perMonthAll;
    if (lift < 1.3) continue;
    tips.push({ label, lift: Math.round(lift * 10) / 10, windowSales: v.win, totalSales: v.total, source: "yours", text: `${label}: you sold ${Math.round(lift * 10) / 10}× more in ${window} than in an average month (${v.win} of ${v.total}). Source them now.` });
  }
  return { tips: tips.sort((a, b) => b.lift - a.lift || b.windowSales - a.windowSales).slice(0, max), window, enoughHistory: true, monthsCovered: months.size };
}
