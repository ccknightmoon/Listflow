// Returns lessons (advisor idea #9): group the last year's returns by why
// the buyer sent it back and say the one fix that prevents more of them.
// Read-only, the seller's own returns. Pure, tested.
import type { OpenReturn } from "@/lib/ebay-returns";

export type LessonKind = "fit" | "described" | "damaged" | "mind" | "other";

export interface ReturnLesson {
  kind: LessonKind;
  label: string;
  count: number;
  refunds: number;
  fix: string;
  itemIds: string[];
}

const RULES: { kind: LessonKind; re: RegExp; label: string; fix: string }[] = [
  { kind: "fit", re: /fit|size|small|large|big|tight|loose/, label: "Didn't fit", fix: "Put pit to pit, length and waist in every listing and show the tape in a photo. Tag sizes on vintage run small." },
  { kind: "described", re: /not as described|different|wrong item|not match|counterfeit|fake|not authentic|color/, label: "Not as described", fix: "Check the title, size and color match the tag, and show every flaw up close in the photos." },
  { kind: "damaged", re: /damag|defect|broken|missing|stain|hole|torn|dirty/, label: "Damaged or flawed", fix: "Photograph flaws up close, mention them in the description, and fold items in a poly bag before mailing." },
  { kind: "mind", re: /no longer|changed|mind|ordered by mistake|mistake|better price|wrong/, label: "Changed their mind", fix: "Nothing to fix on the item. If these cost you a lot, a 30-day returns policy where the buyer pays return shipping keeps it fair." },
];

export function lessonKind(reason: string): LessonKind {
  const r = (reason ?? "").toLowerCase();
  for (const rule of RULES) if (rule.re.test(r)) return rule.kind;
  return "other";
}

/** Biggest problem first; "other" always last. */
export function returnLessons(returns: OpenReturn[]): ReturnLesson[] {
  const by = new Map<LessonKind, ReturnLesson>();
  for (const r of returns) {
    const kind = lessonKind(r.reason);
    const rule = RULES.find((x) => x.kind === kind);
    const cur = by.get(kind) ?? { kind, label: rule?.label ?? "Other reasons", count: 0, refunds: 0, fix: rule?.fix ?? "Open these on eBay to see what the buyer said.", itemIds: [] };
    cur.count += 1;
    cur.refunds += r.refund ?? 0;
    if (r.itemId && !cur.itemIds.includes(r.itemId)) cur.itemIds.push(r.itemId);
    by.set(kind, cur);
  }
  return [...by.values()].map((l) => ({ ...l, refunds: Math.round(l.refunds * 100) / 100 }))
    .sort((a, b) => Number(a.kind === "other") - Number(b.kind === "other") || b.count - a.count || b.refunds - a.refunds);
}
