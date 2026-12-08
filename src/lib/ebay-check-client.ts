"use client";
// "Check with eBay" without listing (VerifyAddFixedPriceItem through
// /api/ebay/list verifyOnly). Review & list runs it in the background for
// the card on screen and the next one, so eBay's objections show on the card
// before "List now" instead of as failed listings afterwards.

export interface EbayCheck {
  ok: boolean;
  text: string;
}

export async function ebayCheckDraft(draftId: string, fetchImpl: typeof fetch = fetch): Promise<EbayCheck | null> {
  try {
    const res = await fetchImpl("/api/ebay/list", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draftId, verifyOnly: true }),
    });
    const data = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string; connect?: boolean; reconnect?: boolean; missingRequiredAspects?: string[] };
    // Not connected / signed out / eBay busy: say nothing (List shows the real error).
    if (data.connect || data.reconnect || res.status === 401 || res.status === 429 || res.status >= 500) return null;
    if (data.success) {
      const empty = data.missingRequiredAspects?.length ? ` Recommended but empty: ${data.missingRequiredAspects.slice(0, 4).join(", ")}.` : "";
      return { ok: true, text: `eBay check passed.${empty}` };
    }
    return data.error ? { ok: false, text: data.error } : null;
  } catch {
    return null; // offline: no check, no noise
  }
}
