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
