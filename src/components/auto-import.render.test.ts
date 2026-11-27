import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard", useRouter: () => ({ push: () => {} }) }));

import { ImportNotice } from "./SyncStatus";
import { AutoImportView } from "./AutoImportSettings";
import NeedsAttention from "./NeedsAttention";
import { importStatusView, parseImportState } from "@/lib/ebay-import-state";

const base = { ...importStatusView(parseImportState(null), true), backfilling: false };
const txt = (html: string) => html.replace(/<!-- -->/g, "");

describe("auto-import UI", () => {
  it("first import: a small progress line, not a blocking screen", () => {
    const html = txt(renderToString(createElement(ImportNotice, { status: { ...base, backfilling: true, total: 1248, inListflow: 400, remaining: 848 } })));
    expect(html).toContain("Importing your eBay listings… 400 / 1,248");
    expect(html).not.toContain("not in Listflow");
  });
  it("afterwards: a quiet, dismissible line linking to Inventory filtered to the imports", () => {
    const html = txt(renderToString(createElement(ImportNotice, { status: { ...base, unseen: 12, unseenSince: "2026-11-26T12:00:00.000Z" } })));
    expect(html).toContain("12 new listings from eBay imported");
    expect(html).toContain("/inventory?status=live&amp;filter=imported&amp;since=2026-11-26T12%3A00%3A00.000Z");
    expect(html).toContain('aria-label="Dismiss"');
    expect(html).not.toContain("Bring into Listflow");
  });
  it("failures only: one Retry button for all of them", () => {
    const failures = [1, 2, 3].map((n) => ({ listingId: String(256000000000 + n), title: `Item ${n}`, error: "eBay error" }));
    const html = txt(renderToString(createElement(ImportNotice, { status: { ...base, failures } })));
    expect(html).toContain("3 eBay listings couldn&#x27;t be imported");
    expect(html.match(/>Retry</g)).toHaveLength(1);
    expect(html).not.toContain("Bring into Listflow");
  });
  it("nothing to say -> renders nothing", () => {
    expect(renderToString(createElement(ImportNotice, { status: base }))).toBe("");
  });
  it("Settings switch: ON by default, labelled, hidden until the database has it", () => {
    const on = renderToString(createElement(AutoImportView, { status: base, onToggle: () => {} }));
    expect(on).toContain("Auto-import listings made in the eBay app");
    expect(on).toContain('aria-checked="true"');
    const off = renderToString(createElement(AutoImportView, { status: importStatusView(parseImportState(null), false), onToggle: () => {} }));
    expect(off).toContain('aria-checked="false"');
    expect(renderToString(createElement(AutoImportView, { status: { ...base, available: false }, onToggle: () => {} }))).toBe("");
  });
  it("Needs attention: the aging pile is a quiet line, not part of '… to do'", () => {
    const zero = { toShip: 0, offers: 0, questions: 0, failedListings: 0, draftsNeedPhoto: 0, draftsNeedPrice: 0, stale: 0 };
    const html = txt(renderToString(createElement(NeedsAttention, { counts: { ...zero, toShip: 2, stale: 18 }, aging: 1018 })));
    expect(html).toContain("20 to do");
    expect(html).toContain("Aging: 1,018 listings live 30+ days");
    expect(html).not.toContain("1031");
  });
});
