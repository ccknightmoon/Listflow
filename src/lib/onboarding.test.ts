import { describe, expect, it } from "vitest";
import { onboardingComplete, onboardingSteps } from "./onboarding";

describe("onboarding checklist", () => {
  it("new account: nothing done", () => {
    const s = onboardingSteps({ ebayConnected: false, policiesPicked: false, draftCount: 0, listedCount: 0, storeIntroSet: false });
    expect(s.filter((x) => x.done)).toEqual([]);
    expect(onboardingComplete(s)).toBe(false);
  });
  it("complete once listed (store intro optional)", () => {
    const s = onboardingSteps({ ebayConnected: true, policiesPicked: true, draftCount: 3, listedCount: 1, storeIntroSet: false });
    expect(onboardingComplete(s)).toBe(true);
  });
});
