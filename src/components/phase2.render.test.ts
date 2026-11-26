import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import AgingPanel from "./business/AgingPanel";

describe("Phase 2 screens", () => {
  it("Aging board renders a loading state first", () => {
    expect(renderToString(createElement(AgingPanel))).toContain("Loading your live listings");
  });
});
