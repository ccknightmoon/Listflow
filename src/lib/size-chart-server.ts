// DB side of the seller's own tee chart (size-chart.ts): their listed/sold
// tees with a size and a pit-to-pit (saved measurements, else the
// "Pit to pit: N" line in the description). One bounded query; any error =
// null (the modern chart is used).
import type { SupabaseClient } from "@supabase/supabase-js";
import { learnTeeChart, type ChartRow, type TeeChart } from "@/lib/size-chart";

export const CHART_ROWS = 800;
const PIT_LINE = /pit\s*to\s*pit[^0-9]{0,12}(\d{2}(?:\.\d+)?)/i;

interface Row { size: string | null; title: string | null; item_type: string | null; item_specifics: { measurements?: unknown } | null; description: string | null }

export function pitOf(r: Pick<Row, "item_specifics" | "description">): number | null {
  const ms = r.item_specifics?.measurements;
  if (Array.isArray(ms)) {
    const m = ms.find((x) => x && typeof x === "object" && (x as { key?: unknown }).key === "pitToPit") as { inches?: unknown } | undefined;
    const n = typeof m?.inches === "number" ? m.inches : parseFloat(String(m?.inches ?? ""));
    if (Number.isFinite(n)) return n;
  }
  const hit = PIT_LINE.exec(r.description ?? "");
  return hit ? parseFloat(hit[1]) : null;
}

export async function loadTeeChart(db: Pick<SupabaseClient, "from">, userId: string): Promise<TeeChart | null> {
  try {
    const { data, error } = await db
      .from("drafts")
      .select("size, title, item_type, item_specifics, description")
      .eq("user_id", userId)
      .not("size", "is", null)
      .or("ebay_listing_id.not.is.null,sold_at.not.is.null")
      .order("updated_at", { ascending: false })
      .range(0, CHART_ROWS - 1);
    if (error || !data?.length) return null;
    const rows: ChartRow[] = (data as Row[]).map((r) => ({ size: r.size, pit: pitOf(r), text: `${r.item_type ?? ""} ${r.title ?? ""}` }));
    return learnTeeChart(rows);
  } catch {
    return null;
  }
}
