"use client";

import { clearSnapshots } from "@/lib/persisted-snapshot";
import { clearOfflineCaches } from "@/lib/sw-register";
import { confirmAction } from "@/lib/confirm";
import { createContext, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { createBrowserClient } from "@supabase/ssr";
import {
  ArrowLeft,
  Check,
  Loader2,
  Sun,
  Moon,
  MonitorSmartphone,
  LogOut,
  Store,
  Truck,
  Palette,
  UserCircle,
  Trash2,
  FileText,
  ScanLine,
  Sparkles,
  MessageSquareText,
  Ruler,
  Tags,
  DollarSign,
  Mail,
  Images,
  Package,
  Activity,
  ChevronRight,
  AlertTriangle,
  Heart,
} from "lucide-react";
import AutomationSettings from "@/components/AutomationSettings";
import SpeedSettingsCard, { QuickSwitches } from "@/components/SpeedSettings";
import AppHealth from "@/components/AppHealth";
import StorageSettingsCard from "@/components/StorageSettings";
import ShippingPresetsCard from "@/components/ShippingPresets";
import EbayPermissionsCard from "@/components/EbayPermissionsCard";
import DisconnectEbay from "@/components/DisconnectEbay";
import { PhotoFixSettings, AiHistorySettings, SmartRelistSettings, WeeklySummarySettings } from "@/components/V3Settings";
import AutoImportSettings from "@/components/AutoImportSettings";
import PhotoCleanupSettings from "@/components/PhotoCleanupSettings";
import { setStoreIntroCache } from "@/components/StoreIntroHint";
import { STORE_INTRO_DEFAULT, STORE_INTRO_MAX, introTextToHtml } from "@/lib/store-intro";
import Sheet from "@/components/Sheet";
import { AutoGrowTextarea, EbayDescriptionMock, SaveRow } from "@/components/SettingsTextCard";
import { getStoredTheme, setStoredTheme, type Theme } from "@/lib/theme";
import { ACCENT_PRESETS, getStoredAccent, setStoredAccent, type AccentColor } from "@/lib/accent";
import { EBAY_STANDARD_FEE_PERCENT } from "@/lib/ebay-fees";
import NotificationsSettings from "@/components/NotificationsSettings";
import VolumeDiscountCard from "@/components/VolumeDiscountCard";
import CombinedShippingCard from "@/components/CombinedShippingCard";
import ShortcutCard from "@/components/ShortcutCard";
import { TopRatedPlusCard, OverseasBuyersCard } from "@/components/PolicyCheckCards";
import StorePlanCard from "@/components/StorePlanCard";
import RepeatCouponCard from "@/components/RepeatCouponCard";
import ThankYouCardSettings from "@/components/ThankYouCardSettings";

// Converts between the server's stored UTC hour (app_settings.
// notification_email_hour_utc, an integer 0-23) and an <input type="time">
// value in the browser's own local timezone. Rounds to the nearest UTC
// hour rather than truncating, since a half/quarter-hour-offset timezone
// (e.g. India, Nepal) can't be represented exactly by a whole-hour column
// -- see the state comment above where these are used.
function utcHourToLocalTimeString(hourUtc: number): string {
  const d = new Date();
  d.setUTCHours(hourUtc, 0, 0, 0);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function localTimeStringToUtcHour(time: string): number {
  const [h, m] = time.split(":").map(Number);
  const d = new Date();
  d.setHours(h, m || 0, 0, 0);
  const utcMinutes = d.getUTCHours() * 60 + d.getUTCMinutes();
  return Math.round(utcMinutes / 60) % 24;
}

// The daily digest runs from the hourly automation call (Dec 9, 2026), so
// the Email alerts card is live. (The free email sender can only email the
// account owner's own address.)
const EMAIL_DIGEST_LIVE = true;

interface EbayPolicy {
  id: string;
  name: string;
  costType?: string | null;
}

export default function SettingsPage() {
  // Settings opens to a short menu of groups; tapping one shows only that
  // group's cards. The open group lives in ?s= so the phone's back gesture
  // returns to the menu. Every card's state stays in this component, so
  // moving between groups never loses an unsaved edit.
  const [group, setGroup] = useState<GroupId | null>(null);

  useEffect(() => {
    const fromUrl = () => {
      const q = new URLSearchParams(window.location.search).get("s");
      if (window.location.hash === "#app-health") return "health" as GroupId;
      return GROUPS.some((g) => g.id === q) ? (q as GroupId) : null;
    };
    setGroup((cur) => cur ?? fromUrl());
    const onPop = () => setGroup(fromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // App health problem count, for the warning strip and the dot on the
  // App health link (same summary the Home alert uses).
  const [healthProblems, setHealthProblems] = useState(0);
  useEffect(() => {
    fetch("/api/app-health?summary=1")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d && typeof d.problems === "number") setHealthProblems(d.problems); })
      .catch(() => {});
  }, []);

  function openGroup(id: GroupId) {
    window.history.pushState({ lfSettings: id }, "", `/settings?s=${id}`);
    setGroup(id);
    window.scrollTo(0, 0);
  }

  function closeGroup() {
    if (window.history.state?.lfSettings && window.history.length > 1) {
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/settings");
      setGroup(null);
    }
    window.scrollTo(0, 0);
  }

  const [, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Store description footer — appended automatically to every listing's
  // description at publish time (never shown/stored on the item's own
  // description field, see upsertInventoryItem in src/lib/ebay-inventory.ts).
  const [footer, setFooter] = useState("");
  const [savedFooter, setSavedFooter] = useState(""); // last value confirmed saved, to know if there are unsaved edits
  const [footerSaving, setFooterSaving] = useState(false);
  const [footerSaved, setFooterSaved] = useState(false);
  const [footerError, setFooterError] = useState<string | null>(null);

  // Store intro (added to the bottom of every listing description at publish
  // time -- src/lib/store-intro.ts). Prefilled with a default only when the
  // seller has nothing saved; nothing is saved until they tap Save or On.
  const [introText, setIntroText] = useState("");
  const [savedIntroText, setSavedIntroText] = useState("");
  const [introEnabled, setIntroEnabled] = useState(false);
  const [introSaving, setIntroSaving] = useState(false);
  const [introSaved, setIntroSaved] = useState(false);
  const [introError, setIntroError] = useState<string | null>(null);
  const [introPreviewOpen, setIntroPreviewOpen] = useState(false);
  const [measSeePhotos, setMeasSeePhotos] = useState(false);
  // Shipping & returns notes → "Include in listings" (on unless turned off).
  const [footerOn, setFooterOn] = useState(true);
  const [footerToggleAvailable, setFooterToggleAvailable] = useState(true);
  const [footerToggleSaving, setFooterToggleSaving] = useState(false);
  const [measSaving, setMeasSaving] = useState(false);
  const [measError, setMeasError] = useState<string | null>(null);

  const [theme, setTheme] = useState<Theme>("system");
  const [accent, setAccent] = useState<AccentColor>("indigo");
  const [accentSaving, setAccentSaving] = useState(false);

  // Batch-upload item-divider grouping mode (Settings -> "Batch upload:
  // item dividers"). Off by default -- see supabase-migrations/013 and
  // src/app/api/detect-item-dividers/route.ts for what turning this on
  // actually changes in the batch-upload flow.
  const [autoDetectDividers, setAutoDetectDividers] = useState(false);
  const [autoDetectSaving, setAutoDetectSaving] = useState(false);
  const [autoDetectError, setAutoDetectError] = useState<string | null>(null);

  // Settings -> "Store category suggestions" -> AI suggestions. Off by
  // default -- the free keyword match (src/lib/store-category-match.ts)
  // always runs regardless of this toggle; this only adds an extra
  // per-item AI call on top of it. See supabase-migrations/015 and
  // src/app/api/ebay/store-categories/suggest/route.ts.
  const [aiStoreCategory, setAiStoreCategory] = useState(false);
  const [aiStoreCategorySaving, setAiStoreCategorySaving] = useState(false);
  const [aiStoreCategorySaved, setAiStoreCategorySaved] = useState(false);
  const [aiStoreCategoryError, setAiStoreCategoryError] = useState<string | null>(null);

  // Settings -> "Fee estimate" -- lets a seller override the percentage
  // used in the Sales page's estimated fee/net-profit calc. Kept as a
  // string while editing (so "13." or an empty field mid-type doesn't get
  // clobbered by a parsed-number round-trip); parsed to a number (or null
  // to reset to the standard rate) only on save. See src/lib/ebay-fees.ts.
  const [feePercentInput, setFeePercentInput] = useState("");
  const [savedFeePercentOverride, setSavedFeePercentOverride] = useState<number | null>(null);
  const [feePercentSaving, setFeePercentSaving] = useState(false);
  const [feePercentSaved, setFeePercentSaved] = useState(false);
  const [feePercentError, setFeePercentError] = useState<string | null>(null);

  // "Email alerts" -- once-a-day digest, see src/app/api/cron/daily-digest.
  // The hour is stored server-side as a plain UTC integer (0-23,
  // app_settings.notification_email_hour_utc); this page only ever
  // converts to/from the seller's own local clock for display, so an
  // <input type="time"> here always reads back as "about" the same local
  // time later, possibly off by up to 30 minutes for a handful of
  // half/quarter-hour-offset timezones (rounded to the nearest UTC hour),
  // and by exactly one hour across a DST transition (the stored UTC hour
  // never drifts, but its local-time meaning does) -- documented rather
  // than solved with a full IANA-timezone column, which felt like more
  // machinery than a single-seller app's "roughly this time of day" needs.
  const [notificationEmailEnabled, setNotificationEmailEnabled] = useState(true);
  const [notificationEmailHourUtc, setNotificationEmailHourUtc] = useState(13);
  const [notificationSaving, setNotificationSaving] = useState(false);
  const [notificationSaved, setNotificationSaved] = useState(false);
  const [notificationError, setNotificationError] = useState<string | null>(null);
  const [photoEditorLayout, setPhotoEditorLayout] = useState<"carousel" | "grid">("carousel");
  const [photoLayoutSaving, setPhotoLayoutSaving] = useState(false);
  const [photoLayoutSaved, setPhotoLayoutSaved] = useState(false);

  const [signingOut, setSigningOut] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // eBay Connection (Phase 2: per-user connections, replacing the old
  // shared env-var-based setup)
  const [ebayLoading, setEbayLoading] = useState(true);
  const [ebayConnected, setEbayConnected] = useState(false);
  const [ebayBanner, setEbayBanner] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [fulfillmentPolicies, setFulfillmentPolicies] = useState<EbayPolicy[]>([]);
  const [returnPolicies, setReturnPolicies] = useState<EbayPolicy[]>([]);
  const [needsPolicySetup, setNeedsPolicySetup] = useState(false);
  const [shippingFreeId, setShippingFreeId] = useState("");
  const [shippingHeavyId, setShippingHeavyId] = useState("");
  const [shippingCalculatedId, setShippingCalculatedId] = useState("");
  const [returnPolicyId, setReturnPolicyId] = useState("");
  const [savingPolicies, setSavingPolicies] = useState(false);

  useEffect(() => {
    setTheme(getStoredTheme());
    setAccent(getStoredAccent());
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        setFooterOn(data.storeFooterEnabled !== false);
        setFooterToggleAvailable(data.storeFooterToggleAvailable !== false);
        const f = data.storeDescriptionFooter ?? "";
        setFooter(f);
        setSavedFooter(f);
        const it = typeof data.storeIntroText === "string" ? data.storeIntroText : "";
        setSavedIntroText(it);
        setIntroText(it.trim() ? it : STORE_INTRO_DEFAULT);
        setIntroEnabled(data.storeIntroEnabled === true);
        setMeasSeePhotos(data.measurementsSeePhotos === true);
        // app_settings.accent_color is the source of truth (synced across
        // devices) — reconcile this device's cookie/attribute with it in
        // case another device changed it since our last visit here.
        const serverAccent = ACCENT_PRESETS.some((p) => p.value === data.accentColor)
          ? (data.accentColor as AccentColor)
          : "indigo";
        setAccent(serverAccent);
        setStoredAccent(serverAccent);
        setAutoDetectDividers(!!data.autoDetectItemDividers);
        setAiStoreCategory(!!data.aiStoreCategorySuggestions);
        const override = typeof data.ebayFeePercentOverride === "number" ? data.ebayFeePercentOverride : null;
        setSavedFeePercentOverride(override);
        setFeePercentInput(override !== null ? String(override) : "");
        setNotificationEmailEnabled(data.notificationEmailEnabled ?? true);
        setNotificationEmailHourUtc(typeof data.notificationEmailHourUtc === "number" ? data.notificationEmailHourUtc : 13);
        setPhotoEditorLayout(data.photoEditorLayout === "grid" ? "grid" : "carousel");
      })
      .catch(() => setError("Could not load settings"))
      .finally(() => setLoading(false));
  }, []);

  async function handlePhotoLayoutSelect(next: "carousel" | "grid") {
    if (next === photoEditorLayout || photoLayoutSaving) return;
    const previous = photoEditorLayout;
    setPhotoEditorLayout(next);
    setPhotoLayoutSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ photoEditorLayout: next }),
      });
      if (!res.ok) throw new Error("Failed to save");
      setPhotoLayoutSaved(true);
      setTimeout(() => setPhotoLayoutSaved(false), 2000);
    } catch {
      setPhotoEditorLayout(previous);
    } finally {
      setPhotoLayoutSaving(false);
    }
  }

  async function handleAutoDetectToggle(next: boolean) {
    if (next === autoDetectDividers || autoDetectSaving) return;
    const prev = autoDetectDividers;
    setAutoDetectDividers(next);
    setAutoDetectSaving(true);
    setAutoDetectError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoDetectItemDividers: next }),
      });
      if (!res.ok) throw new Error("Failed to save");
    } catch {
      setAutoDetectDividers(prev);
      setAutoDetectError("Could not save — try again.");
    } finally {
      setAutoDetectSaving(false);
    }
  }

  async function handleAiStoreCategoryToggle(next: boolean) {
    if (next === aiStoreCategory || aiStoreCategorySaving) return;
    const prev = aiStoreCategory;
    setAiStoreCategory(next);
    setAiStoreCategorySaving(true);
    setAiStoreCategorySaved(false);
    setAiStoreCategoryError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aiStoreCategorySuggestions: next }),
      });
      if (!res.ok) throw new Error("Failed to save");
      setAiStoreCategorySaved(true);
      setTimeout(() => setAiStoreCategorySaved(false), 2000);
    } catch {
      setAiStoreCategory(prev);
      setAiStoreCategoryError("Could not save — try again.");
    } finally {
      setAiStoreCategorySaving(false);
    }
  }

  async function handleNotificationToggle(next: boolean) {
    if (next === notificationEmailEnabled || notificationSaving) return;
    const prev = notificationEmailEnabled;
    setNotificationEmailEnabled(next);
    setNotificationSaving(true);
    setNotificationSaved(false);
    setNotificationError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationEmailEnabled: next }),
      });
      if (!res.ok) throw new Error("Failed to save");
      setNotificationSaved(true);
      setTimeout(() => setNotificationSaved(false), 2000);
    } catch {
      setNotificationEmailEnabled(prev);
      setNotificationError("Could not save -- try again.");
    } finally {
      setNotificationSaving(false);
    }
  }

  async function handleNotificationHourChange(nextHourUtc: number) {
    if (nextHourUtc === notificationEmailHourUtc || notificationSaving) return;
    const prev = notificationEmailHourUtc;
    setNotificationEmailHourUtc(nextHourUtc);
    setNotificationSaving(true);
    setNotificationSaved(false);
    setNotificationError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notificationEmailHourUtc: nextHourUtc }),
      });
      if (!res.ok) throw new Error("Failed to save");
      setNotificationSaved(true);
      setTimeout(() => setNotificationSaved(false), 2000);
    } catch {
      setNotificationEmailHourUtc(prev);
      setNotificationError("Could not save -- try again.");
    } finally {
      setNotificationSaving(false);
    }
  }

  async function handleSaveFeePercent(nextValue: number | null) {
    if (feePercentSaving) return;
    setFeePercentSaving(true);
    setFeePercentSaved(false);
    setFeePercentError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ebayFeePercentOverride: nextValue }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "Failed to save");
      }
      setSavedFeePercentOverride(nextValue);
      setFeePercentInput(nextValue !== null ? String(nextValue) : "");
      setFeePercentSaved(true);
      setTimeout(() => setFeePercentSaved(false), 2000);
    } catch (err) {
      setFeePercentError((err as Error).message || "Could not save — try again.");
    } finally {
      setFeePercentSaving(false);
    }
  }

  async function saveIntro(patch: { storeIntroEnabled?: boolean; storeIntroText?: string }): Promise<boolean> {
    setIntroSaving(true);
    setIntroSaved(false);
    setIntroError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save — try again.");
      const enabled = patch.storeIntroEnabled ?? introEnabled;
      const text = patch.storeIntroText ?? savedIntroText;
      if (patch.storeIntroText !== undefined) setSavedIntroText(patch.storeIntroText);
      if (patch.storeIntroEnabled !== undefined) setIntroEnabled(patch.storeIntroEnabled);
      setStoreIntroCache({ enabled, text });
      setIntroSaved(true);
      setTimeout(() => setIntroSaved(false), 2000);
      return true;
    } catch (err) {
      setIntroError((err as Error).message || "Could not save — try again.");
      return false;
    } finally {
      setIntroSaving(false);
    }
  }

  async function handleIntroToggle(next: boolean) {
    if (introSaving || next === introEnabled) return;
    // Flipping the switch also saves any unsaved text (e.g. the prefilled default).
    await saveIntro(introText !== savedIntroText ? { storeIntroEnabled: next, storeIntroText: introText } : { storeIntroEnabled: next });
  }

  async function handleFooterToggle(next: boolean) {
    if (footerToggleSaving || next === footerOn) return;
    const prev = footerOn;
    setFooterOn(next);
    setFooterToggleSaving(true);
    setFooterError(null);
    try {
      const res = await fetch("/api/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ storeFooterEnabled: next }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save — try again.");
    } catch (err) {
      setFooterOn(prev);
      setFooterError((err as Error).message || "Could not save — try again.");
    } finally {
      setFooterToggleSaving(false);
    }
  }

  async function handleMeasToggle(next: boolean) {
    if (measSaving || next === measSeePhotos) return;
    const prev = measSeePhotos;
    setMeasSeePhotos(next);
    setMeasSaving(true);
    setMeasError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ measurementsSeePhotos: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Could not save — try again.");
    } catch (err) {
      setMeasSeePhotos(prev);
      setMeasError((err as Error).message || "Could not save — try again.");
    } finally {
      setMeasSaving(false);
    }
  }

  async function handleSaveFooter() {
    if (footerSaving) return;
    setFooterSaving(true);
    setFooterSaved(false);
    setFooterError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeDescriptionFooter: footer }),
      });
      if (!res.ok) throw new Error();
      setSavedFooter(footer);
      setFooterSaved(true);
      setTimeout(() => setFooterSaved(false), 2000);
    } catch {
      setFooterError("Could not save — try again.");
    } finally {
      setFooterSaving(false);
    }
  }

  useEffect(() => {
    // The eBay OAuth callback redirects back here with ?ebay=connected or
    // ?ebay=error&message=... — surface that as a one-time banner, then
    // clean the URL so it doesn't reappear on refresh.
    const params = new URLSearchParams(window.location.search);
    const ebayResult = params.get("ebay");
    if (ebayResult === "connected") {
      setEbayBanner({ type: "success", message: "eBay connected!" });
      window.history.replaceState({ lfSettings: "ebay" }, "", "/settings?s=ebay");
      setGroup("ebay");
    } else if (ebayResult === "error") {
      setEbayBanner({ type: "error", message: params.get("message") || "Couldn't connect eBay — please try again." });
      window.history.replaceState({ lfSettings: "ebay" }, "", "/settings?s=ebay");
      setGroup("ebay");
    }

    fetch("/api/ebay/policies")
      .then((r) => r.json())
      .then((data) => {
        if (data.connect) {
          setEbayConnected(false);
          return;
        }
        setEbayConnected(true);
        setFulfillmentPolicies(data.fulfillmentPolicies ?? []);
        setReturnPolicies(data.returnPolicies ?? []);
        setNeedsPolicySetup(!!data.needsSetup);
        setShippingFreeId(data.selected?.shippingFreeId ?? "");
        setShippingHeavyId(data.selected?.shippingHeavyId ?? "");
        setShippingCalculatedId(data.selected?.shippingCalculatedId ?? "");
        setReturnPolicyId(data.selected?.returnPolicyId ?? "");
      })
      .catch(() => setEbayConnected(false))
      .finally(() => setEbayLoading(false));
  }, []);

  async function savePolicies(next: {
    shippingFreeId?: string;
    shippingHeavyId?: string;
    shippingCalculatedId?: string;
    returnPolicyId?: string;
  }) {
    setSavingPolicies(true);
    try {
      const res = await fetch("/api/ebay/policies", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          shippingFreeId: next.shippingFreeId ?? shippingFreeId,
          shippingHeavyId: next.shippingHeavyId ?? shippingHeavyId,
          shippingCalculatedId: next.shippingCalculatedId ?? shippingCalculatedId,
          returnPolicyId: next.returnPolicyId ?? returnPolicyId,
        }),
      });
      if (!res.ok) throw new Error("Failed to save");
    } catch {
      setEbayBanner({ type: "error", message: "Couldn't save your policy choice — try again." });
    } finally {
      setSavingPolicies(false);
    }
  }

  function handleThemeSelect(next: Theme) {
    if (next === theme) return;
    setTheme(next);
    setStoredTheme(next);
  }

  async function handleAccentSelect(next: AccentColor) {
    if (next === accent || accentSaving) return;
    const prev = accent;
    setAccent(next);
    setStoredAccent(next); // instant feedback — updates --accent on <html> right away
    setAccentSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accentColor: next }),
      });
      if (!res.ok) throw new Error("Failed to save");
    } catch {
      setAccent(prev);
      setStoredAccent(prev);
      setError("Could not save accent color — try again.");
    } finally {
      setAccentSaving(false);
    }
  }

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    const supabase = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
    );
    clearSnapshots();
    await clearOfflineCaches();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  // Soft delete: this only timestamps the request (see
  // src/lib/account-deletion.ts) so a daily cron can purge it 30 days from
  // now -- nothing is deleted on the spot. Logging back in any time before
  // then shows /account/pending-deletion with a one-click "Reactivate."
  async function handleDeleteAccount() {
    if (deletingAccount) return;
    const confirmed = await confirmAction({
      title: "Delete your account?",
      message: "Your drafts, photos, eBay connection and settings will be permanently deleted in 30 days. You can undo this any time before then by logging back in and choosing \"Reactivate\".",
      confirmLabel: "Delete account",
      destructive: true,
    });
    if (!confirmed) return;

    setDeletingAccount(true);
    setDeleteError(null);
    try {
      const res = await fetch("/api/account/delete", { method: "POST" });
      if (!res.ok) throw new Error();
      const supabase = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
      );
      clearSnapshots();
    await clearOfflineCaches();
    await supabase.auth.signOut();
      window.location.href = "/login";
    } catch {
      setDeleteError("Couldn't start account deletion -- please try again.");
      setDeletingAccount(false);
    }
  }

  return (
    <main className="relative min-h-screen max-w-md lg:max-w-4xl mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-10 overflow-hidden">
      <div
        className="bloom d1 stagger"
        style={{ width: 240, height: 240, top: -70, left: -60, background: "var(--glow-primary)" }}
      />
      <div
        className="bloom d1 stagger"
        style={{ width: 200, height: 200, top: 10, right: -70, background: "var(--glow-secondary)" }}
      />

      <div className="relative flex items-center gap-3 mb-6">
        {group ? (
          <button
            type="button"
            onClick={closeGroup}
            aria-label="Back to Settings"
            className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center flex-none"
            style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        ) : (
          <Link
            href="/dashboard"
            aria-label="Back to Home"
            className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center flex-none lg:hidden"
            style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
        )}
        <div className="min-w-0">
          {group && <p className="text-xs text-[var(--text-tertiary)] leading-none mb-1">Settings</p>}
          <h1 className="font-display text-xl font-bold leading-tight">
            {group ? GROUPS.find((g) => g.id === group)?.title : "Settings"}
          </h1>
        </div>
      </div>

      {error && <p className="text-xs mb-3" style={{ color: "var(--danger)" }} role="alert">{error}</p>}

      {!group && (
        <SettingsMenu
          onOpen={openGroup}
          ebay={ebayLoading ? "loading" : ebayConnected ? (needsPolicySetup ? "attention" : "connected") : "disconnected"}
          healthProblems={healthProblems}
        />
      )}

      <OpenGroupContext.Provider value={group}>

      <SettingsSection
        delay="d1"
        group="appearance" title="Appearance"
        description="Accent color follows you to every device. Theme is per device; System matches your phone."
        icon={Palette}
      >
        <p className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5">Accent color</p>
        <div className="flex items-center gap-2.5 mb-2">
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => handleAccentSelect(preset.value)}
              aria-label={preset.label}
              aria-pressed={accent === preset.value}
              title={preset.label}
              className="w-9 h-9 rounded-full flex-shrink-0 active:scale-90"
              style={{
                background: preset.hex,
                border: accent === preset.value ? "2px solid var(--text-primary)" : "2px solid transparent",
                boxShadow: "inset 0 0 0 1px rgba(255,255,255,0.15)",
                transition: "transform 0.2s var(--spring), border-color 0.15s ease",
              }}
            />
          ))}
          {accentSaving && <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--text-tertiary)] ml-1" />}
        </div>

        <div
          className="rounded-2xl p-3 mb-5 flex items-center gap-3"
          style={{ background: "var(--glass-strong)", border: "1px solid var(--glass-line)" }}
        >
          <div className="flex-1 rounded-xl px-3 py-2" style={{ background: "var(--accent-tint)" }}>
            <p className="text-[9px] font-bold uppercase tracking-wide" style={{ color: "var(--accent-soft)" }}>This week</p>
            <p className="font-display font-extrabold text-base mt-0.5" style={{ color: "var(--text-primary)" }}>$284</p>
          </div>
          <div
            className="text-xs font-bold rounded-xl px-3.5 py-2.5 whitespace-nowrap"
            style={{ background: "var(--accent)", color: "#fff" }}
          >
            + New listing
          </div>
        </div>

        <p className="text-xs font-semibold text-[var(--text-secondary)] mb-2.5">Theme</p>
        <div className="flex flex-col gap-3">
          <OptionCard
            icon={Sun}
            title="Light"
            description="The classic white background, all the time."
            selected={theme === "light"}
            onClick={() => handleThemeSelect("light")}
          />
          <OptionCard
            icon={Moon}
            title="Dark"
            description="A dark background, easier on the eyes in low light."
            selected={theme === "dark"}
            onClick={() => handleThemeSelect("dark")}
          />
          <OptionCard
            icon={MonitorSmartphone}
            title="System"
            description="Match this device's own setting, and switch automatically if it changes."
            selected={theme === "system"}
            onClick={() => handleThemeSelect("system")}
          />
        </div>
      </SettingsSection>

      {/* One Photos card (plan item 10, was three). */}
      <SettingsSection delay="d2b" group="photos" title="Photos" description="How new photos are prepared, how they show when you edit, and how storage is kept free." icon={Images}>
        <PhotoFixSettings />
        <h3 className="text-sm font-medium mt-5 mb-2">Editing layout</h3>
        <div className="flex flex-col gap-3">
          <OptionCard
            icon={Images}
            title="Carousel — swipe one row"
            description="Best for focused editing on a phone."
            selected={photoEditorLayout === "carousel"}
            onClick={() => void handlePhotoLayoutSelect("carousel")}
          />
          <OptionCard
            icon={Images}
            title="Overview — show all photos"
            description="See 2–3 rows at once and reorder, delete, or undo."
            selected={photoEditorLayout === "grid"}
            onClick={() => void handlePhotoLayoutSelect("grid")}
          />
        </div>
        {photoLayoutSaving && <p className="text-xs mt-2 text-[var(--text-secondary)]"><Loader2 className="inline w-3 h-3 animate-spin" /> Saving...</p>}
        {photoLayoutSaved && <p className="text-xs mt-2" style={{ color: "var(--success)" }}><Check className="inline w-3 h-3" /> Saved</p>}
        <h3 className="text-sm font-medium mt-5 mb-1">Storage</h3>
        <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>Free storage is 1 GB. Listed items&apos; photos can be cleared from Listflow&apos;s storage after a while, since eBay hosts its own copies.</p>
        <PhotoCleanupSettings />
      </SettingsSection>

      <SettingsSection delay="d2b" group="photos" title="iPhone shortcut" description="Take photos with the normal Camera app, tap one shortcut, and drafts build by themselves." icon={Images}>
        <ShortcutCard />
      </SettingsSection>

      <SettingsSection
        delay="d3"
        group="listing" title="Listing speed"
        description="SKU cards, starting by itself, default lowest offer, auto-listing and costs."
        icon={ScanLine}
      >
        <SpeedSettingsCard onSkuModeChange={(m) => { if (m === "off" && autoDetectDividers) handleAutoDetectToggle(false); }} />
        {autoDetectError && <p className="text-xs mt-2" style={{ color: "var(--danger)" }}>{autoDetectError}</p>}
      </SettingsSection>

      <GroupHeading group="listing">Descriptions</GroupHeading>
      <SettingsSection
        delay="d4"
        group="listing" title="Store intro"
        description="Shown at the bottom of every eBay description, after the item details."
        icon={MessageSquareText}
        action={<Switch checked={introEnabled} disabled={introSaving} onChange={handleIntroToggle} label="Store intro on" />}
      >
        <AutoGrowTextarea
          aria-label="Store intro text"
          minRows={4}
          maxLength={STORE_INTRO_MAX}
          value={introText}
          dimmed={!introEnabled}
          onChange={(e) => { setIntroText(e.target.value); setIntroSaved(false); }}
        />
        <SaveRow
          dirty={introText !== savedIntroText}
          saving={introSaving}
          saved={introSaved}
          error={introError}
          onSave={() => void saveIntro({ storeIntroText: introText })}
          length={introText.length}
          max={STORE_INTRO_MAX}
        />
        <EbayDescriptionMock highlight="intro" dimmed={!introEnabled} onPreview={introText.trim() ? () => setIntroPreviewOpen(true) : undefined} />
        <Sheet open={introPreviewOpen} onClose={() => setIntroPreviewOpen(false)} title="Description preview">
          <p className="text-xs mb-2" style={{ color: "var(--text-secondary)" }}>
            {introEnabled ? "How the end of each listing&apos;s description reads on eBay." : "Store intro is Off — listings won't include it."}
          </p>
          <div className="rounded-xl p-3 text-[15px] leading-normal" style={{ background: "#fff", color: "#111", fontFamily: "Arial, Helvetica, sans-serif" }}>
            {/* introTextToHtml escapes the text: same markup eBay receives. */}
            <div style={{ background: "#f6f6f6", borderRadius: 6, padding: "10px 12px", marginBottom: 14 }} dangerouslySetInnerHTML={{ __html: introTextToHtml(introText) }} />
            <p style={{ color: "#888", fontSize: 13 }}>Item title, details, measurements and condition…</p>
            {footerOn && footer.trim() && (
              <>
                <p style={{ fontWeight: 700, fontSize: 16, margin: "14px 0 6px" }}>Shipping &amp; returns</p>
                <p className="whitespace-pre-line">{footer.trim()}</p>
              </>
            )}
          </div>
        </Sheet>
      </SettingsSection>

      <SettingsSection
        delay="d4"
        group="listing" title="Measurements: see photos"
        description="Say “See photos for measurements.” instead of listing them."
        icon={Ruler}
        action={<Switch checked={measSeePhotos} disabled={measSaving} onChange={handleMeasToggle} label="Measurements: see photos" />}
      >
        {measError && <p className="text-xs" style={{ color: "var(--danger)" }} role="alert">{measError}</p>}
      </SettingsSection>

      <SettingsSection
        delay="d4"
        group="listing" title="Shipping & returns notes"
        description="Added at the bottom of every eBay description, under “Shipping & returns”. Leave it empty or turn it off to leave that section out."
        icon={FileText}
        action={footerToggleAvailable ? <Switch checked={footerOn} disabled={footerToggleSaving} onChange={handleFooterToggle} label="Include in listings" /> : undefined}
      >
        <p className="text-xs mb-2" style={{ color: footerOn && footer.trim() ? "var(--text-secondary)" : "var(--text-tertiary)" }} data-testid="footer-status">
          {!footer.trim() ? "Empty — no Shipping & returns section is added." : footerOn ? "Included in listings (bottom of the description). Sentences your Store intro already says are left out automatically." : "Off — saved here but not added to listings."}
        </p>
        <AutoGrowTextarea
          aria-label="Shipping and returns notes"
          minRows={3}
          placeholder={'Ships within 1 business day, carefully packed.\n30-day returns accepted.'}
          value={footer}
          onChange={(e) => { setFooter(e.target.value); setFooterSaved(false); }}
        />
        <SaveRow
          dirty={footer !== savedFooter}
          saving={footerSaving}
          saved={footerSaved}
          error={footerError}
          onSave={() => void handleSaveFooter()}
          length={footer.length}
          max={4000}
        />
      </SettingsSection>

      <SettingsSection
        delay="d5"
        group="ebay" title="eBay Connection"
        description="Your eBay seller account and the policies new listings use."
        icon={Store}
      >
        {ebayBanner && (
          <div
            className="card p-3 mb-3 text-xs"
            style={
              ebayBanner.type === "success"
                ? { color: "var(--success)" }
                : { color: "var(--danger)", background: "var(--warning-bg)", borderColor: "var(--warning-border)" }
            }
          >
            {ebayBanner.message}
          </div>
        )}

        {ebayLoading ? (
          <div className="card p-8 text-center">
            <Loader2 className="w-5 h-5 mx-auto animate-spin text-[var(--text-secondary)]" />
          </div>
        ) : !ebayConnected ? (
          <div className="card p-4 flex items-center gap-3">
            <Store className="w-5 h-5 flex-shrink-0 text-[var(--text-secondary)]" />
            <div className="flex-1">
              <p className="text-sm font-medium">Not connected</p>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Connect your eBay account to start listing.
              </p>
            </div>
            <a href="/api/ebay/connect" className="btn btn-primary text-xs px-3 py-1.5">Connect</a>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="card p-4 flex items-center gap-3">
              <Store className="w-5 h-5 flex-shrink-0" style={{ color: "var(--success)" }} />
              <div className="flex-1">
                <p className="text-sm font-medium">Connected</p>
              </div>
              <a href="/api/ebay/connect" className="btn text-xs px-3 py-1.5">Reconnect</a>
            </div>
            <EbayPermissionsCard />
            <AutoImportSettings />
            <DisconnectEbay onDone={() => setEbayConnected(false)} />

            {needsPolicySetup ? (
              <div
                className="card p-3 text-xs text-[var(--text-secondary)]"
                style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}
              >
                No shipping or return policies found on your eBay account yet.
                Set those up in eBay Seller Hub (Account → Business Policies),
                then come back here to pick them.
              </div>
            ) : (
              <>
                <PolicyPicker
                  label="Calculated shipping policy"
                  value={shippingCalculatedId}
                  options={fulfillmentPolicies}
                  expectedCostType="CALCULATED"
                  onChange={(v) => { setShippingCalculatedId(v); savePolicies({ shippingCalculatedId: v }); }}
                />
                <p className="text-xs text-[var(--text-tertiary)] -mt-1">
                  Listflow always uses calculated shipping (the buyer pays their real rate). If you leave this on
                  Automatic, it uses your default calculated policy.
                </p>
                {fulfillmentPolicies.length > 0 && !fulfillmentPolicies.some((p) => (p.costType ?? "").toUpperCase() === "CALCULATED") && (
                  <div
                    className="card p-3 text-xs"
                    style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}
                  >
                    None of your eBay shipping policies use calculated shipping, so listing will fail.
                    In eBay Seller Hub go to Account &rarr; Business policies &rarr; Create policy &rarr;
                    Shipping, choose &ldquo;Calculated: cost varies by buyer location&rdquo;, tick
                    &ldquo;Set as default&rdquo;, and save. Then reload this page.
                  </div>
                )}
                <PolicyPicker
                  label="Return policy"
                  value={returnPolicyId}
                  options={returnPolicies}
                  onChange={(v) => { setReturnPolicyId(v); savePolicies({ returnPolicyId: v }); }}
                />
                {savingPolicies && (
                  <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1">
                    <Loader2 className="w-3 h-3 animate-spin" /> Saving...
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </SettingsSection>

      <SettingsSection delay="d5" group="ebay" title="eBay Store plan" description="Read from eBay by itself. Used to work out listing fees." icon={Store}>
        <StorePlanCard />
      </SettingsSection>

      <SettingsSection
        delay="d6"
        group="listing" title="Store category suggestions"
        description="Every item gets a free keyword-match suggestion from your store shelves. AI adds a smarter pick for one extra AI call per item. You can always tap the category chip to change it."
        icon={Tags}
      >
        <div className="flex flex-col gap-3">
          <OptionCard
            icon={Tags}
            title="Off — keyword match only"
            description="Default. Every item still gets a free suggestion by matching its title against your category names -- no AI usage spent. You can always pick a different category yourself."
            selected={!aiStoreCategory}
            onClick={() => handleAiStoreCategoryToggle(false)}
          />
          <OptionCard
            icon={Sparkles}
            title="On — AI suggestions too"
            description="Adds one AI call per item that picks from your real category list based on the item's full details, replacing the keyword guess when it finds a better fit."
            selected={aiStoreCategory}
            onClick={() => handleAiStoreCategoryToggle(true)}
          />
        </div>

        {aiStoreCategoryError && (
          <p className="text-xs mt-2" style={{ color: "var(--danger)" }}>{aiStoreCategoryError}</p>
        )}
        {aiStoreCategorySaving && (
          <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1 mt-2">
            <Loader2 className="w-3 h-3 animate-spin" /> Saving...
          </p>
        )}
        {aiStoreCategorySaved && (
          <p className="text-xs flex items-center gap-1 mt-2" style={{ color: "var(--success)" }}>
            <Check className="w-3 h-3" /> Saved
          </p>
        )}
      </SettingsSection>

      <SettingsSection
        delay="d7"
        group="health" title="Backup fee estimate"
        description={`Used only when eBay hasn't reported a sale's real fee. Standard is ${EBAY_STANDARD_FEE_PERCENT}% plus the per-order fee; enter your own rate if yours differs.`}
        icon={DollarSign}
      >
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              max="100"
              className="input"
              placeholder={`${EBAY_STANDARD_FEE_PERCENT} (standard)`}
              value={feePercentInput}
              onChange={(e) => { setFeePercentInput(e.target.value); setFeePercentSaved(false); }}
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-[var(--text-tertiary)] pointer-events-none">%</span>
          </div>
          <button
            onClick={() => {
              const trimmed = feePercentInput.trim();
              if (trimmed === "") { handleSaveFeePercent(null); return; }
              const parsed = Number(trimmed);
              if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
                setFeePercentError("Enter a percentage between 0 and 100.");
                return;
              }
              handleSaveFeePercent(parsed);
            }}
            disabled={feePercentSaving || (feePercentInput.trim() === "" ? savedFeePercentOverride === null : Number(feePercentInput) === savedFeePercentOverride)}
            className="btn btn-primary text-xs px-3 py-2 flex-none"
          >
            {feePercentSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Save"}
          </button>
        </div>
        {savedFeePercentOverride !== null && (
          <button
            onClick={() => handleSaveFeePercent(null)}
            disabled={feePercentSaving}
            className="text-xs mt-2 underline text-[var(--text-secondary)]"
          >
            Reset to standard ({EBAY_STANDARD_FEE_PERCENT}%)
          </button>
        )}
        {feePercentError && (
          <p className="text-xs mt-2" style={{ color: "var(--danger)" }}>{feePercentError}</p>
        )}
        {feePercentSaved && (
          <p className="text-xs flex items-center gap-1 mt-2" style={{ color: "var(--success)" }}>
            <Check className="w-3 h-3" /> Saved
          </p>
        )}
      </SettingsSection>

      <SettingsSection
        delay="d8"
        group={EMAIL_DIGEST_LIVE ? "alerts" : "hidden"} title="Email alerts"
        description="One email a day when something needs you: an order to ship, an offer, a buyer question or a stale listing."
        icon={Mail}
      >
        {!EMAIL_DIGEST_LIVE ? (
          <p className="text-xs text-[var(--text-secondary)]">
            Coming soon. Daily emails aren&apos;t being sent yet, so there&apos;s nothing to turn on here for now.
          </p>
        ) : (<>
        <div className="flex flex-col gap-3">
          <OptionCard
            icon={Mail}
            title="Off"
            description="No email digest."
            selected={!notificationEmailEnabled}
            onClick={() => handleNotificationToggle(false)}
          />
          <OptionCard
            icon={Mail}
            title="On"
            description="Send me a daily digest when something needs my attention."
            selected={notificationEmailEnabled}
            onClick={() => handleNotificationToggle(true)}
          />
        </div>

        {notificationEmailEnabled && (
          <div className="mt-3">
            <label className="text-xs text-[var(--text-secondary)] block mb-1.5">Send around this time</label>
            <input
              type="time"
              className="input w-auto"
              value={utcHourToLocalTimeString(notificationEmailHourUtc)}
              onChange={(e) => {
                if (!e.target.value) return;
                handleNotificationHourChange(localTimeStringToUtcHour(e.target.value));
                // Also saved as a local hour in your time zone, so the email
                // doesn't move an hour at daylight-saving changes.
                const localHour = Number(e.target.value.split(":")[0]);
                void fetch("/api/settings/automation", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ schedule: { digestHour: localHour } }) }).catch(() => {});
              }}
            />
          </div>
        )}

        {notificationError && (
          <p className="text-xs mt-2" style={{ color: "var(--danger)" }}>{notificationError}</p>
        )}
        {notificationSaving && (
          <p className="text-xs text-[var(--text-secondary)] flex items-center gap-1 mt-2">
            <Loader2 className="w-3 h-3 animate-spin" /> Saving...
          </p>
        )}
        {notificationSaved && (
          <p className="text-xs flex items-center gap-1 mt-2" style={{ color: "var(--success)" }}>
            <Check className="w-3 h-3" /> Saved
          </p>
        )}
        </>)}
      </SettingsSection>

      <SettingsSection delay="d8" group="health" title="App health" description="Is everything working? Last eBay sync, imports, today's self-check and any recent problems — in plain English." icon={Activity}>
        <AppHealth />
      </SettingsSection>

      <SettingsSection delay="d8" group="shipping" title="Shipping presets" description="Weight and package by item type, filled in on new items. On by default; anything you type on an item wins." icon={Package}>
        <ShippingPresetsCard />
      </SettingsSection>

      <SettingsSection delay="d8" group="shipping" title="Combined shipping" description="Buy 2 / Buy 3 only works if a buyer of 2+ items pays shipping once. This checks your eBay setting." icon={Package}>
        <CombinedShippingCard />
      </SettingsSection>

      <SettingsSection delay="d8" group="shipping" title="Top Rated Plus check" description="Listings with 1-day handling and 30-day free returns get a badge in search and 10% off fees. This checks your eBay policies." icon={Package}>
        <TopRatedPlusCard />
      </SettingsSection>

      <SettingsSection delay="d8" group="shipping" title="Overseas buyers" description="Sell to buyers in other countries through eBay International Shipping. Buyers always pay the shipping." icon={Package}>
        <OverseasBuyersCard />
      </SettingsSection>

      <SettingsSection delay="d8" group="shipping" title="Thank-you card" description="A 4x6 card with your logo, a note and your coupon. Print it right after the shipping label from To ship." icon={Heart}>
        <ThankYouCardSettings />
      </SettingsSection>

      <SettingsSection delay="d8" group="shipping" title="Storage & pick list" description="Where your items live, so To-ship can tell you where to grab each one. Off by default." icon={Package}>
        <StorageSettingsCard />
      </SettingsSection>

      <SettingsSection delay="d8" group="automation" title="Automation" description="Things Listflow can do for you on a schedule. All off until you turn them on." icon={Sparkles}>
        <AutomationSettings />
        <div className="mt-4 border-t pt-3" style={{ borderColor: "var(--glass-line)" }}>
          <SmartRelistSettings />
        </div>
        <div className="mt-4 border-t pt-3" style={{ borderColor: "var(--glass-line)" }}>
          <VolumeDiscountCard />
        </div>
        <div className="mt-4 border-t pt-3" style={{ borderColor: "var(--glass-line)" }}>
          <RepeatCouponCard />
        </div>
      </SettingsSection>

      <SettingsSection delay="d8" group="alerts" title="Weekly summary" description="Your week in one look." icon={Activity}>
        <WeeklySummarySettings />
      </SettingsSection>

      <SettingsSection delay="d8" group="alerts" title="Phone alerts" description="Pick what alerts you, and when. Your daily roundup sends the rest as one alert." icon={Activity}>
        <NotificationsSettings />
      </SettingsSection>

      <SettingsSection delay="d8" group="listing" title="AI" description="How the AI fills new items." icon={Sparkles}>
        <AiHistorySettings />
      </SettingsSection>

      <SettingsSection delay="d8" group="health" title="Listing accuracy" description="Test the listing AI against your own live listings (read-only — nothing on eBay changes)." icon={Sparkles}>
        <Link href="/benchmark" className="btn text-sm">Open the accuracy benchmark</Link>
      </SettingsSection>

      {process.env.NEXT_PUBLIC_BILLING_ENABLED === "1" && (
        <SettingsSection delay="d8" group="account" title="Membership" description="Your plan, helper seats and billing (coming soon)." icon={Sparkles}>
          <Link href="/membership" className="btn text-sm">Plans &amp; billing</Link>
        </SettingsSection>
      )}

      <SettingsSection delay="d8" group="account" title="Account" icon={UserCircle}>
        <button
          onClick={handleSignOut}
          disabled={signingOut}
          className="btn w-full flex items-center justify-center gap-2"
        >
          {signingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
          Sign out
        </button>

        <div className="mt-4 pt-4" style={{ borderTop: "1px solid var(--border)" }}>
          <p className="text-xs font-medium mb-1" style={{ color: "var(--danger)" }}>Danger zone</p>
          <p className="text-xs text-[var(--text-tertiary)] mb-3 leading-relaxed">
            Deleting your account starts a 30-day countdown, not an instant
            wipe. Everything -- drafts, photos, your eBay connection, settings
            -- is permanently deleted after that unless you log back in and
            reactivate first.
          </p>
          {deleteError && (
            <p className="text-xs mb-2" style={{ color: "var(--danger)" }}>{deleteError}</p>
          )}
          <button
            onClick={handleDeleteAccount}
            disabled={deletingAccount}
            className="btn w-full flex items-center justify-center gap-2"
            style={{ color: "var(--danger)" }}
          >
            {deletingAccount ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            Delete account
          </button>
        </div>
      </SettingsSection>

      </OpenGroupContext.Provider>

      {!group && <footer className="flex items-center justify-center gap-3 text-xs text-[var(--text-tertiary)] mt-2 mb-4">
        <Link href="/terms" className="underline">Terms</Link>
        <span>&middot;</span>
        <Link href="/privacy" className="underline">Privacy</Link>
      </footer>}
    </main>
  );
}

type GroupId = "ebay" | "listing" | "photos" | "shipping" | "automation" | "alerts" | "appearance" | "health" | "account" | "hidden";

const GROUPS: { id: GroupId; title: string; summary: string; icon: React.ElementType }[] = [
  { id: "ebay", title: "eBay", summary: "Connection, policies, imports", icon: Store },
  { id: "listing", title: "Listing", summary: "SKU cards, lowest offer, descriptions, categories", icon: ScanLine },
  { id: "photos", title: "Photos", summary: "Auto-fix, editing layout, storage", icon: Images },
  { id: "shipping", title: "Shipping & storage", summary: "Weight presets, pick list, thank-you card", icon: Truck },
  { id: "automation", title: "Automation", summary: "Offers, price drops, relisting, multi-buy", icon: Sparkles },
  { id: "alerts", title: "Notifications", summary: "Phone alerts, daily roundup, weekly summary", icon: Mail },
  { id: "appearance", title: "Appearance", summary: "Accent color, light or dark", icon: Palette },
  { id: "health", title: "App health & advanced", summary: "Problems, speed, accuracy test, backup fee estimate", icon: Activity },
  { id: "account", title: "Account", summary: "", icon: UserCircle },
];

const OpenGroupContext = createContext<GroupId | null>(null);

/** A small label between cards inside one group (e.g. "Descriptions"). */
function GroupHeading({ group, children }: { group: GroupId; children: React.ReactNode }) {
  const open = useContext(OpenGroupContext);
  if (open !== group) return null;
  return <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)] mt-6 mb-2 px-1">{children}</p>;
}

type EbayState = "loading" | "connected" | "attention" | "disconnected";

function SettingsMenu({ onOpen, ebay, healthProblems }: { onOpen: (id: GroupId) => void; ebay: EbayState; healthProblems: number }) {
  // Warning strip: only when something needs fixing, each tap goes to the fix.
  const alerts: { text: string; to: GroupId }[] = [];
  if (ebay === "disconnected") alerts.push({ text: "eBay isn't connected. Tap to connect.", to: "ebay" });
  if (ebay === "attention") alerts.push({ text: "No shipping or return policy found on eBay.", to: "ebay" });
  if (healthProblems > 0) alerts.push({ text: `Listflow found ${healthProblems === 1 ? "a problem" : `${healthProblems} problems`}. Tap to see.`, to: "health" });

  const row = (id: GroupId, first: boolean) => {
    const g = GROUPS.find((x) => x.id === id)!;
    const Icon = g.icon;
    let summary: React.ReactNode = g.summary;
    if (id === "health" && healthProblems > 0) {
      summary = <span style={{ color: "var(--danger)" }}>{healthProblems === 1 ? "1 problem to look at" : `${healthProblems} problems to look at`}</span>;
    }
    if (id === "ebay" && ebay !== "loading") {
      summary = ebay === "disconnected" ? <span style={{ color: "var(--danger)" }}>Not connected</span> : "Connected · policies, imports";
    }
    return (
      <button
        key={id}
        type="button"
        onClick={() => onOpen(id)}
        className="w-full flex items-center gap-3 px-4 py-3 min-h-[60px] text-left active:opacity-70"
        style={first ? undefined : { borderTop: "1px solid var(--glass-line)" }}
      >
        <span
          className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
          style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--bg-surface))" }}
        >
          <Icon className="w-[18px] h-[18px]" style={{ color: "var(--accent)" }} />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-[15px] font-semibold text-[var(--text-primary)]">{g.title}</span>
          <span className="block text-xs text-[var(--text-tertiary)] mt-0.5 truncate">{summary}</span>
        </span>
        {id === "health" && healthProblems > 0 && <span aria-label="has problems" className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: "var(--danger)" }} />}
        <ChevronRight className="w-4 h-4 flex-shrink-0 text-[var(--text-tertiary)]" />
      </button>
    );
  };

  return (
    <div className="relative">
      {alerts.map((a) => (
        <button
          key={a.text}
          type="button"
          onClick={() => onOpen(a.to)}
          className="card w-full p-3 mb-3 flex items-center gap-2 text-sm text-left"
          style={{ background: "var(--warning-bg)", borderColor: "var(--warning-border)" }}
          role="status"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: "var(--danger)" }} />
          <span className="flex-1">{a.text}</span>
          <ChevronRight className="w-4 h-4 flex-shrink-0 text-[var(--text-tertiary)]" />
        </button>
      ))}

      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--text-tertiary)] mb-2 px-1">Quick switches</p>
      <section className="card stagger px-4 py-1 mb-5">
        <QuickSwitches />
      </section>

      <nav className="card stagger p-0 mb-5 overflow-hidden" aria-label="Settings groups">
        {(["ebay", "listing", "photos", "shipping", "automation", "alerts", "appearance"] as GroupId[]).map((id, i) => row(id, i === 0))}
      </nav>

      <nav className="card stagger p-0 mb-5 overflow-hidden" aria-label="App health">
        {row("health", true)}
      </nav>

      <div className="flex items-center justify-center gap-5 text-sm mb-3">
        <button type="button" onClick={() => onOpen("account")} className="text-[var(--text-secondary)] underline-offset-2 hover:underline">
          Account &amp; sign out
        </button>
      </div>
    </div>
  );
}

function SettingsSection({
  group,
  title,
  description,
  icon: Icon,
  children,
  delay,
  action,
}: {
  group: GroupId;
  title: string;
  description?: string;
  icon: React.ElementType;
  children?: React.ReactNode;
  delay?: string;
  /** Right side of the title row (e.g. an On/Off switch). */
  action?: React.ReactNode;
}) {
  const open = useContext(OpenGroupContext);
  if (open !== group) return null;
  return (
    <section id={title === "App health" ? "app-health" : undefined} className={`card stagger p-4 mb-4 ${delay ?? ""}`}>
      <div className={`flex items-start gap-3 ${children ? "mb-3" : ""}`}>
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
          style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--bg-surface))" }}
        >
          <Icon className="w-[18px] h-[18px]" style={{ color: "var(--accent)" }} />
        </div>
        <div className="flex-1 pt-1 min-w-0">
          <p className="text-sm font-semibold text-[var(--text-primary)]">{title}</p>
          {description && (
            <p className="text-xs text-[var(--text-tertiary)] mt-1 leading-relaxed">{description}</p>
          )}
        </div>
        {action && <div className="pt-1.5 flex-shrink-0">{action}</div>}
      </div>
      {children}
    </section>
  );
}

function policyCostTypeLabel(costType?: string | null): string {
  if (costType === "CALCULATED") return "Calculated";
  if (costType === "FLAT_RATE") return "Flat rate";
  return "";
}

function PolicyPicker({
  label,
  value,
  options,
  onChange,
  expectedCostType,
}: {
  label: string;
  value: string;
  options: EbayPolicy[];
  onChange: (value: string) => void;
  // When set, this slot only makes sense with a policy of this eBay
  // shipping cost type -- e.g. the Calculated slot needs a real
  // "cost varies by buyer location" policy, not a flat-rate one, or
  // eBay rejects the listing with a generic error at publish time
  // instead of here, where the seller can actually see why.
  expectedCostType?: "FLAT_RATE" | "CALCULATED";
}) {
  const selected = options.find((p) => p.id === value);
  const mismatch =
    Boolean(expectedCostType) && Boolean(selected?.costType) && selected?.costType !== expectedCostType;
  return (
    <label className="card p-3 flex flex-col gap-1">
      <span className="text-xs font-medium text-[var(--text-secondary)]">{label}</span>
      <select
        className="input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">— Not set —</option>
        {options.map((p) => {
          const typeLabel = policyCostTypeLabel(p.costType);
          return (
            <option key={p.id} value={p.id}>{typeLabel ? `${p.name} (${typeLabel})` : p.name}</option>
          );
        })}
      </select>
      {mismatch && (
        <span className="text-xs" style={{ color: "var(--danger)" }}>
          This is a {policyCostTypeLabel(selected?.costType).toLowerCase()} policy — eBay will reject a{" "}
          {expectedCostType === "CALCULATED" ? "Calculated" : "flat-rate"} listing using it.
        </span>
      )}
    </label>
  );
}

function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60"
      style={{ background: checked ? "var(--accent)" : "var(--border)" }}
    >
      <span
        className="inline-block h-5 w-5 rounded-full bg-white shadow transition-transform"
        style={{ transform: checked ? "translateX(22px)" : "translateX(2px)" }}
      />
      <span className="sr-only">{checked ? "On" : "Off"}</span>
    </button>
  );
}

function OptionCard({
  icon: Icon,
  title,
  description,
  selected,
  onClick,
}: {
  icon: React.ElementType;
  title: string;
  description: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="card p-4 text-left flex gap-3 items-start active:scale-[.98]"
      style={{ border: selected ? "2px solid var(--accent)" : undefined, transitionTimingFunction: "var(--spring)" }}
    >
      <Icon className="w-5 h-5 mt-0.5 flex-shrink-0" style={{ color: selected ? "var(--accent)" : "var(--text-secondary)" }} />
      <div className="flex-1">
        <div className="flex items-center gap-2">
          <p className="text-sm font-medium">{title}</p>
          {selected && <Check className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />}
        </div>
        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{description}</p>
      </div>
    </button>
  );
}
