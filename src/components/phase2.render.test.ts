import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import AgingPanel from "./business/AgingPanel";

describe("Phase 2 screens", () => {
  it("Aging board renders a loading state first", () => {
    expect(renderToString(createElement(AgingPanel))).toContain("Loading your live listings");
  });
});

import TaxPanel from "./business/TaxPanel";
import { OwnSalesView } from "./OwnSalesPanel";
import SaleAlertsSettings from "./SaleAlertsSettings";

describe("Phase 2 pieces", () => {
  it("tax panel says it's not tax advice and offers a download", () => {
    const html = renderToString(createElement(TaxPanel, { thisYear: 2026 }));
    expect(html).toContain("not tax advice");
    expect(html).toContain("/api/business/tax-export?year=2026");
  });
  it("own sales view", () => {
    expect(renderToString(createElement(OwnSalesView, { summary: null, onUsePrice: () => {} }))).toContain("haven&#x27;t sold anything like this");
    const html = renderToString(createElement(OwnSalesView, { summary: { count: 3, low: 28, high: 35, median: 30, avgDaysToSell: 12, matches: [] }, onUsePrice: () => {} }));
    expect(html).toContain("~12 days");
  });
  it("sale alerts switch starts off", () => {
    expect(renderToString(createElement(SaleAlertsSettings))).toContain('aria-checked="false"');
  });
});

import ReplyHelpers from "./ReplyHelpers";

describe("reply helpers", () => {
  it("only fill the box (no send button of their own)", () => {
    const html = renderToString(createElement(ReplyHelpers, { question: "Pit to pit?", itemId: "123456789", onFill: () => {} }));
    expect(html).toContain("Suggest a reply");
    expect(html).toContain("Fills the box only");
    expect(html).not.toMatch(/>\s*Send/);
  });
});

import { VoiceResult } from "./VoiceNote";

describe("voice note result", () => {
  it("offers one-tap adds, applies nothing by itself", () => {
    const html = renderToString(createElement(VoiceResult, { text: "pit to pit 22, small hole", fields: { measurements: [{ name: "Pit to pit", value: "22 in" }], flaws: ["small hole"], era: null, notes: "" }, onAddFlaws: () => {}, onAddDescription: () => {} })).replace(/<!-- -->/g, "");
    expect(html).toContain("Add to description: Pit to pit 22 in");
    expect(html).toContain("Add to flaws: small hole");
  });
});

import CrossListPanel from "./CrossListPanel";

describe("cross-list panel", () => {
  it("copy-ready only, links to the site's own sell page, no posting", () => {
    const html = renderToString(createElement(CrossListPanel, { draftId: "d", listedOn: [], item: { title: "Lacoste Polo", description: "Nice", price: 40, ebayFeePercent: 13.6, floor: null, cost: 10, photoUrls: ["https://x/1.jpg"] } }));
    expect(html).toContain("doesn&#x27;t post for you");
    expect(html).toContain("https://poshmark.com/create-listing");
    expect(html).toContain("I listed it on");
  });
});

import OnboardingChecklist, { OnboardingView } from "./OnboardingChecklist";
import { onboardingSteps } from "@/lib/onboarding";

describe("onboarding", () => {
  it("hidden until loaded (existing accounts never flash it)", () => {
    expect(renderToString(createElement(OnboardingChecklist))).toBe("");
  });
  it("lists steps with progress", () => {
    const html = renderToString(createElement(OnboardingView, { steps: onboardingSteps({ ebayConnected: true, policiesPicked: false, draftCount: 0, listedCount: 0, storeIntroSet: false }) })).replace(/<!-- -->/g, "");
    expect(html).toContain("Get set up · 1/4");
    expect(html).toContain("Pick your shipping and return policies");
  });
});
