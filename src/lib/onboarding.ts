// First-run checklist for new sellers (Phase 3, multi-seller readiness).
// Pure: decides the steps from a few facts about the account.
export interface OnboardingFacts {
  ebayConnected: boolean;
  policiesPicked: boolean;
  draftCount: number;
  listedCount: number;
  storeIntroSet: boolean;
}

export interface OnboardingStep { id: string; title: string; detail: string; href: string; done: boolean; optional?: boolean }

export function onboardingSteps(f: OnboardingFacts): OnboardingStep[] {
  return [
    { id: "connect", title: "Connect your eBay account", detail: "One tap; you approve it on eBay's own page.", href: "/api/ebay/connect", done: f.ebayConnected },
    { id: "policies", title: "Pick your shipping and return policies", detail: "Listflow uses your own eBay Business Policies.", href: "/settings?s=ebay", done: f.policiesPicked },
    { id: "first-draft", title: "Photograph your first item", detail: "Batch camera: shoot, tap Next item, repeat.", href: "/batch-upload", done: f.draftCount > 0 || f.listedCount > 0 },
    { id: "first-listing", title: "List it on eBay", detail: "Review what the AI filled in, then List.", href: "/inventory?status=draft", done: f.listedCount > 0 },
    { id: "intro", title: "Add your store intro (optional)", detail: "A welcome line on top of every listing.", href: "/settings?s=listing&open=store-intro", done: f.storeIntroSet, optional: true },
  ];
}

/** Show the checklist until every required step is done. */
export function onboardingComplete(steps: OnboardingStep[]): boolean {
  return steps.filter((s) => !s.optional).every((s) => s.done);
}
