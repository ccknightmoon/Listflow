import { beforeEach, describe, expect, it, vi } from "vitest";
import { _resetBackNav, goBack, notePath, safeReturnPath } from "./back-nav";

beforeEach(() => _resetBackNav());
const router = () => ({ back: vi.fn(), push: vi.fn() });

describe("back button", () => {
  it("opened straight on the page (link, new tab): goes to the fallback", () => {
    notePath("/offers");
    const r = router();
    goBack(r);
    expect(r.push).toHaveBeenCalledWith("/dashboard");
    expect(r.back).not.toHaveBeenCalled();
  });
  it("came from another screen in the app: goes back", () => {
    notePath("/dashboard");
    notePath("/offers");
    const r = router();
    goBack(r);
    expect(r.back).toHaveBeenCalled();
  });
});

describe("safeReturnPath", () => {
  it("keeps in-app paths only", () => {
    expect(safeReturnPath("/batches?batch=1&review=d")).toBe("/batches?batch=1&review=d");
    expect(safeReturnPath("/batch-upload")).toBe("/batch-upload");
    expect(safeReturnPath("//evil.com")).toBeNull();
    expect(safeReturnPath("https://evil.com")).toBeNull();
    expect(safeReturnPath("/\\evil.com")).toBeNull();
    expect(safeReturnPath(null)).toBeNull();
  });
});
