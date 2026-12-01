// eBay's title limit, counted the way eBay counts it: 80 characters of the
// title as the buyer sees it (surrounding spaces trimmed, an emoji or
// accented letter is one character, "&" is one character -- the XML escaping
// we send isn't counted). Shared by every title box, the server and publish.
export const EBAY_TITLE_MAX = 80;
/** From here on the counter turns amber. */
export const TITLE_NEAR = 72;

export function ebayTitleLength(title: string | null | undefined): number {
  return [...(title ?? "").normalize("NFC").trim()].length;
}

export type TitleTone = "ok" | "near" | "over";

export function titleTone(len: number): TitleTone {
  return len > EBAY_TITLE_MAX ? "over" : len >= TITLE_NEAR ? "near" : "ok";
}

/** Server check: null when fine. */
export function titleLengthError(title: unknown): string | null {
  if (typeof title !== "string") return null;
  const n = ebayTitleLength(title);
  return n > EBAY_TITLE_MAX ? `Title is ${n} characters — eBay allows ${EBAY_TITLE_MAX}. Shorten it and save again.` : null;
}
