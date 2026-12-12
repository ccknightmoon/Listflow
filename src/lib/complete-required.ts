// Items analysed before a fill rule existed (or whose card still lists
// required fields as missing): run the same no-tag fill on the card's own
// specifics, with the eBay field list the server sent. No AI, no network.
// Used by the batch screen so old cards complete by themselves (Sel, Dec 12:
// "it should complete on its own").
import type { AiResult } from "@/lib/ai-result";
import { missingRequiredAspects } from "@/lib/item-specifics";
import { noTagFill } from "@/lib/no-tag";

export function completeRequired<T extends AiResult & { pending?: boolean; error?: string }>(r: T): T | null {
  const defs = r.aspectDefs ?? [];
  const missing = r.missingRequired ?? missingRequiredAspects(r.itemSpecifics ?? {}, defs);
  if (!defs.length || !missing.length || r.pending || r.error) return null;
  const { aspects, notes } = noTagFill(r.itemSpecifics ?? {}, defs, {
    brandFromTag: !!r.evidence?.brandFromTag,
    sizeFromTag: !!r.evidence?.sizeFromTag,
    kind: r.garmentKind ?? "",
    title: r.suggestedTitle ?? null,
    itemType: r.itemType ?? null,
    measurements: r.measurementsList ?? [],
    material: r.material ?? null,
  });
  const stillMissing = missingRequiredAspects(aspects, defs);
  if (stillMissing.length >= missing.length) return null;
  const filled = new Set(notes);
  // Drop the old "pick the size" line once the size is filled.
  const kept = (r.issues ?? []).filter((x) => !(aspects["Size"]?.length && /^No size tag seen: pick/.test(x)));
  return { ...r, itemSpecifics: aspects, missingRequired: stillMissing, issues: [...kept.filter((x) => !filled.has(x)), ...notes.filter((n) => !/^No size tag seen: pick/.test(n) || !aspects["Size"]?.length)] };
}
