import { beforeEach, describe, expect, it, vi } from "vitest";
import { _resetBackNav, goBack, notePath } from "./back-nav";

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
