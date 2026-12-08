/**
 * eBay refusing a price change because of the listing's Best Offer
 * auto-decline (minimum) price. Deliberately narrow: an auto-ACCEPT problem
 * or "Best Offer not allowed" isn't fixed by a new floor, so those never
 * trigger the set-a-floor-and-retry path.
 */
export const OFFER_FLOOR_ERROR = /auto.?decline|minimum ?best ?offer/i;
