import { activeRules, diffCorrections } from "@/lib/learned-fixes";

/** Dec 13, 2026: ai_corrections had "brand: Unbranded -> XXX"; it must never become a rule. */
export function learnedFixesSafe(): boolean {
  const learned = diffCorrections({ brand: "Unbranded" }, { brand: "XXX" });
  const rules = activeRules([{ field: "brand", from: "Unbranded", to: "XXX", count: 5 }]);
  const realOne = diffCorrections({ brand: "Polo RL" }, { brand: "Polo Ralph Lauren" });
  return learned.length === 0 && rules.length === 0 && realOne.length === 1;
}
