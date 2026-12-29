// Home's to-do list: problems found by Listflow or eBay, as plain rows in the
// same list as orders and offers (each used to be a card of its own). Pure;
// src/lib/use-home-notices.ts loads the answers.
import type { StandardsSummary } from "@/lib/seller-standards";

export interface HomeNotice {
  key: "health" | "storage" | "level" | "import" | "permission";
  label: string;
  detail: string;
  href: string;
  tone: "danger" | "warning" | "accent";
  /** Can be hidden from the list (comes back when a newer problem appears). */
  dismissible?: boolean;
}

export interface NoticeSources {
  health?: { problems: number; latest: string | null } | null;
  storage?: { hidden?: boolean; warnings?: string[]; storage?: { level: string }; downloads?: { level: string } } | null;
  level?: { available: boolean; summary?: Pick<StandardsSummary, "tone" | "headline" | "warnings"> } | null;
  /** eBay listings that couldn't be brought into Listflow. */
  importFailures?: number;
  /** Listed in the eBay app and not in Listflow, when auto-import is off. */
  unlinked?: number;
  /** eBay access the newer connection needs. */
  missingPermissions?: string[];
}

export function homeNotices(s: NoticeSources): HomeNotice[] {
  const out: HomeNotice[] = [];
  if (s.level?.available && s.level.summary && s.level.summary.tone !== "good") {
    const { tone, headline, warnings } = s.level.summary;
    out.push({ key: "level", label: "Check your eBay seller level", detail: warnings[0] ?? headline, href: "/business", tone: tone === "bad" ? "danger" : "warning" });
  }
  if (s.missingPermissions?.length) {
    out.push({ key: "permission", label: "Reconnect eBay", detail: "eBay needs one more permission. One tap.", href: "/api/ebay/connect?scopes=modern", tone: "warning" });
  }
  if (s.importFailures) {
    out.push({ key: "import", label: s.importFailures === 1 ? "1 eBay listing couldn't be brought in" : `${s.importFailures} eBay listings couldn't be brought in`, detail: "See why and retry", href: "/inventory?status=live", tone: "warning" });
  } else if (s.unlinked) {
    out.push({ key: "import", label: s.unlinked === 1 ? "1 eBay listing isn't in Listflow" : `${s.unlinked} eBay listings aren't in Listflow`, detail: "Bring it in to track it", href: "/inventory?status=live", tone: "accent" });
  }
  if (s.storage && !s.storage.hidden && s.storage.warnings?.length) {
    const full = s.storage.storage?.level === "full" || s.storage.downloads?.level === "full";
    out.push({ key: "storage", label: full ? "Photo space is full" : "Photo space is filling up", detail: s.storage.warnings.join(" "), href: "/settings?s=photos&open=photo-storage", tone: full ? "danger" : "warning" });
  }
  if (s.health && s.health.problems > 0) {
    out.push({ key: "health", label: s.health.problems === 1 ? "Listflow found a problem" : `Listflow found ${s.health.problems} problems`, detail: "See what it is and fix it", href: "/settings#app-health", tone: "warning", dismissible: true });
  }
  return out;
}
