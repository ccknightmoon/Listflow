"use client";

import { EBAY_TITLE_MAX, ebayTitleLength, titleTone } from "@/lib/title-length";

const COLOR = { ok: "var(--text-tertiary)", near: "var(--warning, #b7791f)", over: "var(--danger, #dc2626)" } as const;

/** Live "x/80" under a title box: amber near the limit, red over it. */
export default function TitleCounter({ title, className = "" }: { title: string | null | undefined; className?: string }) {
  const n = ebayTitleLength(title);
  const tone = titleTone(n);
  return (
    <p
      className={`mt-1 text-right text-[11px] tabular-nums ${tone === "ok" ? "" : "font-semibold"} ${className}`}
      style={{ color: COLOR[tone] }}
      aria-live="polite"
      data-tone={tone}
    >
      {n}/{EBAY_TITLE_MAX}
      {tone === "over" ? " — too long for eBay" : ""}
    </p>
  );
}
