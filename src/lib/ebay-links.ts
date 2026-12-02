// Every link from Listflow out to ebay.com (US) is built here, so the
// formats live in one place and are tested (ebay-links.test.ts).
//
// Formats (checked Dec 1, 2026):
// - View listing:  https://www.ebay.com/itm/<itemId>
//   Public item page; on iPhone a universal link that opens the eBay app
//   when it's installed.
// - Edit listing:  https://www.ebay.com/sl/list?mode=ReviseItem&itemId=<itemId>
//   eBay's "Revise your item" page (eBay forwards it to its current listing
//   form). Works for live AND scheduled listings. eBay shows its 404 ("We
//   looked everywhere!") when the browser is signed in to a different eBay
//   account than the one that owns the item -- hence the "signed in as"
//   note next to these buttons. (Before Dec 1, 2026 the app linked to
//   /sh/edit-item/<id>, which isn't an eBay page and always 404'd.)
// - Order / label: https://www.ebay.com/sh/ord/details?orderid=<orderId>
//   Seller Hub order details ("Print shipping label" is there). Uses the
//   real eBay order number when we have it; otherwise eBay's legacy
//   "<itemId>-<transactionId>" order key.
//
// Each builder returns null when the id is missing or malformed: callers
// hide the button instead of opening a broken eBay page.

const BASE = "https://www.ebay.com";

/** eBay item numbers are all digits (12 today; allow 9–19). */
export function cleanItemId(id: string | number | null | undefined): string | null {
  if (id == null) return null;
  const s = String(id).trim();
  return /^\d{9,19}$/.test(s) ? s : null;
}

export function ebayItemUrl(itemId: string | number | null | undefined): string | null {
  const id = cleanItemId(itemId);
  return id ? `${BASE}/itm/${id}` : null;
}

export function ebayReviseUrl(itemId: string | number | null | undefined): string | null {
  const id = cleanItemId(itemId);
  return id ? `${BASE}/sl/list?mode=ReviseItem&itemId=${id}` : null;
}

/** New-style "12-34567-89012" or legacy "<itemId>-<transactionId>". */
function cleanOrderId(id: string | null | undefined): string | null {
  if (!id) return null;
  // Old ExtendedOrderIDs carry a "!<suffix>"; the order number is the part before it.
  const s = String(id).trim().split("!")[0];
  return /^\d[\d-]{4,40}\d$/.test(s) ? s : null;
}

export function ebayOrderUrl(order: {
  orderId?: string | null;
  listingId?: string | number | null;
  transactionId?: string | number | null;
}): string | null {
  let id = cleanOrderId(order.orderId ?? null);
  if (!id) {
    const item = cleanItemId(order.listingId);
    const tx = order.transactionId == null ? "" : String(order.transactionId).trim();
    // TransactionID is "0" for auction-style sales; still a valid legacy key.
    if (item && /^\d{1,19}$/.test(tx)) id = `${item}-${tx}`;
  }
  return id ? `${BASE}/sh/ord/details?orderid=${encodeURIComponent(id)}` : null;
}

/** Helper line under "Edit on eBay"-style buttons; null when the username is unknown. */
export function signedInAsNote(ebayUsername: string | null | undefined): string | null {
  const u = (ebayUsername ?? "").trim();
  return u ? `Opens eBay — make sure you're signed in as ${u}` : null;
}
