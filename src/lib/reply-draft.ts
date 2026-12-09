// AI reply drafts for buyer messages (Phase 2). Builds the prompt from the
// listing's own facts; the seller edits and sends -- NEVER auto-sent.
export interface ReplyFacts {
  question: string;
  buyer?: string | null;
  title?: string | null;
  price?: number | null;
  size?: string | null;
  measurements?: string | null;
  flaws?: string | null;
  condition?: string | null;
  shippingNotes?: string | null;
  floor?: number | null;
}

export const REPLY_TEMPLATES: Array<{ id: string; label: string; text: string }> = [
  { id: "measurements", label: "Measurements", text: "Hi! Thanks for your interest. The measurements (laid flat) are in the photos and description. Happy to measure anything else for you!" },
  { id: "combined", label: "Combined shipping", text: "Hi! Yes, I'm happy to combine shipping. Add the items to your cart and request a total, or send me the list and I'll send you an offer." },
  { id: "offer", label: "Make an offer", text: "Hi! Thanks for asking. Feel free to send a Best Offer and I'll take a look right away." },
  { id: "shipping", label: "Ships fast", text: "Hi! I ship within 1 business day of payment, with tracking." },
  { id: "thanks", label: "Thanks", text: "Thank you so much! Let me know if you have any other questions." },
];

const clip = (s: string | null | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * Buyer text with personal details taken out before it goes to the AI
 * (eBay API License: personal information only as needed). Emails, phone
 * numbers, eBay order numbers, tracking-style numbers, street addresses and
 * the buyer's own user ID are replaced with a placeholder.
 */
export function redactBuyerText(text: string, buyer?: string | null): string {
  let t = text ?? "";
  t = t.replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "[email]");
  t = t.replace(/\b\d{2}-\d{5}-\d{5}\b/g, "[order number]");
  t = t.replace(/\b(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "[phone]");
  t = t.replace(/\b(?:9[2-5]\d{18,20}|1Z[0-9A-Z]{16}|\d{12,22})\b/g, "[number]");
  t = t.replace(/\b\d{1,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.' -]{2,40}\s(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Way|Pl|Place|Ter|Terrace|Cir|Circle|Hwy|Pkwy|Parkway)\b\.?/gi, "[address]");
  if (buyer && buyer.trim().length >= 3) {
    const esc = buyer.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(esc, "gi"), "[buyer]");
  }
  return t;
}

export function buildReplyPrompt(f: ReplyFacts): string {
  const facts = [
    f.title && `Item: ${clip(f.title, 100)}`,
    f.price != null && `Price: $${f.price.toFixed(2)}`,
    f.size && `Size: ${clip(f.size, 40)}`,
    f.condition && `Condition: ${clip(f.condition, 60)}`,
    f.measurements && `Measurements: ${clip(f.measurements, 400)}`,
    f.flaws && `Flaws: ${clip(f.flaws, 300)}`,
    f.shippingNotes && `Shipping/returns: ${clip(f.shippingNotes, 300)}`,
  ].filter(Boolean).join("\n");
  return `You help a small secondhand clothing seller on eBay answer a buyer's message.
Write a short, friendly, honest reply (2-4 sentences, plain text, no emojis, no signature).
Use ONLY the facts below. If the answer isn't in the facts, say you'll check and get back to them -- never invent measurements, materials or history.
Never promise a discount or a price; if they ask for a lower price, invite them to send a Best Offer.
Never ask the buyer to pay or talk outside eBay.

Listing facts:
${facts || "(none available)"}

Buyer's message:
"""${clip(redactBuyerText(f.question, f.buyer), 1500)}"""

Reply:`;
}

/** Final safety pass on the model output. */
export function cleanReply(text: string): string {
  let t = (text ?? "").replace(/^["'\s]+|["'\s]+$/g, "").replace(/\r/g, "");
  // Strip anything that looks like off-eBay contact info.
  t = t.replace(/\b[\w.+-]+@[\w-]+\.[\w.]+\b/g, "").replace(/\b(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, "");
  return t.slice(0, 2000).trim();
}
