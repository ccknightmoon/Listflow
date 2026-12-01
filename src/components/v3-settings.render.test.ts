import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { PhotoFixSettingsView } from "./V3Settings";

describe("Settings → Photos", () => {
  it("explains what auto-fix does and that originals are kept", () => {
    const html = renderToString(createElement(PhotoFixSettingsView, { enabled: true, onChange: () => {} }));
    expect(html).toContain("Auto-fix new photos");
    expect(html).toContain("original is kept");
    expect(html).toContain('aria-checked="true"');
  });
});

import { ReadyRowsView } from "./ListAllReady";
describe("List all ready progress list", () => {
  it("shows per-item results and a retry for the ones eBay refused", () => {
    const html = renderToString(createElement(ReadyRowsView, { rows: [
      { id: "a", title: "Nike Hoodie", thumbnail: null, status: "queued", message: "eBay accepted it — listing now" },
      { id: "b", title: "Polo", thumbnail: null, status: "rejected", message: "Size is missing" },
    ], onRetry: () => {} }));
    expect(html).toContain("Nike Hoodie");
    expect(html).toContain("Size is missing");
    expect(html).toContain("Check again");
  });
});
