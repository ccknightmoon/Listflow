"use client";

import CurrencyInput from "@/components/CurrencyInput";
import PriceFloorFields from "@/components/PriceFloorFields";
import StoreIntroHint from "@/components/StoreIntroHint";
import { checkPriceAndFloor, defaultFloorFor, moneyText } from "@/lib/offer-floor";
import Sheet from "@/components/Sheet";
import { takePendingPhotos } from "@/lib/pending-photos";
import PhotoDropZone from "@/components/PhotoDropZone";
import PhotoViewer from "@/components/PhotoViewer";
import { useIsDesktop } from "@/lib/use-is-desktop";
import { publishInBackground } from "@/lib/publish-durable";
import { formatMoney } from "@/lib/format";
import { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Camera,
  Sparkles,
  Upload,
  FileText,
  Loader2,
  Check,
  Plus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Undo2,
  GripVertical,
} from "lucide-react";

import { Condition, PriceSuggestion } from "@/lib/pricing";
import { uploadThumbnail } from "@/lib/storage";
import { apiFetch } from "@/lib/api";
import { AiResult, formatMeasurements, storedSpecificsFrom, currentConfidence, type StoredSpecifics } from "@/lib/ai-result";
import ConfidenceBadge from "@/components/ConfidenceBadge";
import SpecificsEditor from "@/components/SpecificsEditor";
import { matchStoreCategoryByKeyword, StoreCategoryLite } from "@/lib/store-category-match";
import { estimateShipping, type ShippingMode } from "@/lib/shipping";
import AIDisclaimer from "@/components/AIDisclaimer";
import { getListingReadiness } from "@/lib/listing-readiness";
import { afterListedOnEbay } from "@/lib/listed-local";
import TitleCounter from "@/components/TitleCounter";

const CONDITIONS: Condition[] = [
  "New with tags",
  "New without tags",
  "Excellent used",
  "Good - minor flaws",
  "Fair - notable flaws",
];

interface PhotoItem {
  id: string;
  data: string;
  mediaType: string;
  previewUrl: string;
  label?: "front" | "measure" | "flaw";
  uploadedUrl?: string;
}

const MAX_DIMENSION = 1568;

function resizeImage(file: File): Promise<{ dataUrl: string; mediaType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;

        if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
          if (width > height) {
            height = Math.round((height * MAX_DIMENSION) / width);
            width = MAX_DIMENSION;
          } else {
            width = Math.round((width * MAX_DIMENSION) / height);
            height = MAX_DIMENSION;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("Could not get canvas context"));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
        resolve({ dataUrl, mediaType: "image/jpeg" });
      };
      img.onerror = () => reject(new Error("Could not load image"));
      img.src = reader.result as string;
    };
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

export default function NewListingPage() {
  const router = useRouter();
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [photoUndo, setPhotoUndo] = useState<PhotoItem[] | null>(null);
  const [photoUndoLabel, setPhotoUndoLabel] = useState("");
  const [title, setTitle] = useState("");
  const [condition, setCondition] = useState<Condition>("Excellent used");
  const [flaws, setFlaws] = useState("");
  const [result, setResult] = useState<PriceSuggestion | null>(null);
  const [aiResult, setAiResult] = useState<AiResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [pricingLoading, setPricingLoading] = useState(false);
  // Fast path: "Analyze & list" opens the publish review as soon as the AI
  // and pricing are done; "List & snap next" publishes in the background.
  const [autoList, setAutoList] = useState(false);
  const handingOff = useRef(false);
  // Photos start uploading the moment they're added, so saving/publishing
  // doesn't wait on uploads later.
  const preUploads = useRef(new Map<string, Promise<string | null>>());
  const heldFiles = useRef<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const draftUpdatedAt = useRef<string | null>(null);
  const [photoUploadWarning, setPhotoUploadWarning] = useState<string | null>(null);
  const [listStatus, setListStatus] = useState<"idle" | "listing" | "listed" | "error">("idle");
  const [showPublishReview, setShowPublishReview] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [missingAspectsWarning, setMissingAspectsWarning] = useState<string[] | null>(null);
  const [storeCategoryWarning, setStoreCategoryWarning] = useState<string | null>(null);
  // Public eBay item URL for the listing that was just published — lets the
  // "eBay wants these fields" warning link straight to the live listing
  // instead of leaving the seller to go find it themselves. Comes straight
  // from /api/ebay/list's existing `url` field (already computed there from
  // the same listingId), not rebuilt here.
  const [listedUrl, setListedUrl] = useState<string | null>(null);
  const [needsConnect, setNeedsConnect] = useState(false);
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [isHeavy, setIsHeavy] = useState(false);
  const [shippingCost, setShippingCost] = useState("");
  // Calculated shipping only (Nov 15, 2026) -- kept as state so the existing
  // autosave/publish payloads don't change shape.
  const [shippingMode, setShippingMode] = useState<ShippingMode>("calculated");
  // Price + Best Offer floor as typed; null = the AI's suggestion.
  const [customPrice, setCustomPrice] = useState<string | null>(null);
  const [customFloor, setCustomFloor] = useState<string | null>(null);
  // Cost basis -- what the seller paid to acquire this item. Purely
  // manual (nothing in the app can infer it), optional, used only by the
  // Sales page's "true profit" figure once this item sells. See
  // supabase-migrations/017 and src/lib/profit.ts.
  const [cost, setCost] = useState("");
  const [brand, setBrand] = useState("");
  const [size, setSize] = useState("");
  const [color, setColor] = useState("");
  // Store category: same pattern as batch-upload/drafts[id] -- a free
  // keyword match against the seller's real Store Categories runs on every
  // analysis automatically, upgraded by an AI pass if Settings -> "Store
  // category suggestions" -> AI suggestions is on. See
  // src/lib/store-category-match.ts.
  const [storeCategories, setStoreCategories] = useState<StoreCategoryLite[]>([]);
  const [storeCategoryId, setStoreCategoryId] = useState<string | null>(null);
  const [storeCategoryName, setStoreCategoryName] = useState<string | null>(null);
  const [storeCategoryPickerOpen, setStoreCategoryPickerOpen] = useState(false);
  const [aiStoreCategorySuggestions, setAiStoreCategorySuggestions] = useState(false);
  const [photoEditorLayout, setPhotoEditorLayout] = useState<"carousel" | "grid">("carousel");
  const [suggestingStoreCategory, setSuggestingStoreCategory] = useState(false);
  const autosaveTimer = useRef<number | null>(null);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        setAiStoreCategorySuggestions(!!data.aiStoreCategorySuggestions);
        setPhotoEditorLayout(data.photoEditorLayout === "grid" ? "grid" : "carousel");
        if (data.defaultShippingMode === "calculated") setShippingMode("calculated");
      })
      .catch(() => {});
    fetch("/api/ebay/store-categories")
      .then((r) => r.json())
      .then((data) => setStoreCategories(Array.isArray(data.categories) ? data.categories : []))
      .catch(() => {});
  }, []);

  const suggestedListPrice = result && !result.noData && result.suggestedPrice > 0 ? result.suggestedPrice : null;
  const suggestedFloor = defaultFloorFor(suggestedListPrice, result?.floorPrice);
  const priceText = customPrice ?? moneyText(suggestedListPrice);
  const floorText = customFloor ?? moneyText(suggestedFloor);
  const priceCheck = checkPriceAndFloor(priceText, floorText);

  const newListingSignature = JSON.stringify({
    photos: photos.map((photo) => ({ id: photo.id, uploadedUrl: photo.uploadedUrl, label: photo.label })),
    title, condition, flaws, customPrice, customFloor, cost, brand, size, color,
    storeCategoryId, storeCategoryName, isHeavy, shippingCost, shippingMode,
    aiResult, result,
  });

  useEffect(() => {
    if (!savedDraftId || loading || listStatus === "listing") return;
    if (autosaveTimer.current !== null) window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = window.setTimeout(() => {
      autosaveTimer.current = null;
      void handleSaveDraft();
    }, 900);
    return () => {
      if (autosaveTimer.current !== null) window.clearTimeout(autosaveTimer.current);
    };
  }, [newListingSignature, savedDraftId, loading, listStatus]);

  // No work lost (Dec 2026): the item becomes a draft the moment the AI
  // answers -- before, nothing reached the server until Save / List, so a
  // closed tab or dead phone lost the photos, the AI answer (already paid
  // for) and every edit. The autosave above keeps it current after that.
  const autoSavedAnalysis = useRef<unknown>(null);
  useEffect(() => {
    if (!aiResult || savedDraftId || loading || pricingLoading || listStatus === "listing") return;
    if (autoSavedAnalysis.current === aiResult) return;
    autoSavedAnalysis.current = aiResult;
    void handleSaveDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per AI answer
  }, [aiResult, savedDraftId, loading, pricingLoading, listStatus]);

  // An edit typed just before the app is hidden / the tab closes is saved
  // now instead of being lost with the 0.9 s autosave wait; a save that
  // failed offline is retried when the connection is back.
  const saveNowRef = useRef<() => void>(() => {});
  saveNowRef.current = () => {
    if (autosaveTimer.current === null) return;
    window.clearTimeout(autosaveTimer.current);
    autosaveTimer.current = null;
    void handleSaveDraft();
  };
  const retryRef = useRef<() => void>(() => {});
  retryRef.current = () => { if (saveStatus === "error" && savedIdRef.current) void handleSaveDraft(); };
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === "hidden") saveNowRef.current(); };
    const onLeave = () => saveNowRef.current();
    const onOnline = () => retryRef.current();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("online", onOnline);
      saveNowRef.current(); // leaving the page inside the app
    };
  }, []);

  async function requestStoreCategoryAi(item: {
    title: string | null;
    itemType?: string | null;
    brand: string | null;
    color: string | null;
    description?: string | null;
  }): Promise<StoreCategoryLite | null> {
    const data = await apiFetch<{ categoryId: string | null; categoryPath: string | null }>(
      "/api/ebay/store-categories/suggest",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: item.title,
          itemType: item.itemType,
          brand: item.brand,
          color: item.color,
          description: item.description,
        }),
      }
    );
    if (!data.categoryId) return null;
    return (
      storeCategories.find((c) => c.id === data.categoryId) ??
      (data.categoryPath ? { id: data.categoryId, name: data.categoryPath, path: data.categoryPath } : null)
    );
  }

  const fileInput = useRef<HTMLInputElement | null>(null);
  const isDesktop = useIsDesktop();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // eBay item specifics for the chosen category (AI-filled, seller-editable)
  // and which required ones are still empty -- see SpecificsEditor.
  const [specifics, setSpecifics] = useState<StoredSpecifics | null>(null);
  const [missingSpecifics, setMissingSpecifics] = useState<string[]>([]);
  const draggedPhoto = useRef<number | null>(null);
  const photoEditorRef = useRef<HTMLDivElement | null>(null);
  const dragPointer = useRef<{ x: number; y: number } | null>(null);
  const dragScrollFrame = useRef<number | null>(null);

  // Photos taken from the bottom-nav "+" sheet start immediately.
  useEffect(() => {
    const files = takePendingPhotos("single");
    if (files.length === 0) return;
    void (async () => {
      for (const f of files) await handleFileChange(f);
    })();
  }, []); // run once on arrival

  useEffect(() => {
    if (!autoList || loading || pricingLoading) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot trigger
    setAutoList(false);
    if (!aiResult) return;
    // One tap only when the item is Ready; otherwise stop on the review
    // screen with the exact fields to check.
    const c = currentConfidence({ ...aiResult, suggestedTitle: title, itemSpecifics: specifics?.aspects ?? aiResult.itemSpecifics, missingRequired: missingSpecifics }, photos.length);
    if (c.ready || !aiResult.confidence) void handleListOnEbay({ direct: true });
    else {
      setListError(`Needs a look before listing: ${c.reasons.filter((r) => r.blocking || r.points >= 15).map((r) => `${r.field} — ${r.message}`).join(" • ")}`);
      setListStatus("error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fires when analysis + pricing settle
  }, [autoList, loading, pricingLoading, aiResult]);

  useEffect(() => {
    for (const photo of photos) {
      if (photo.uploadedUrl || preUploads.current.has(photo.id)) continue;
      const id = photo.id;
      preUploads.current.set(id, uploadThumbnail(photo.previewUrl).then(
        (url) => {
          setPhotos((prev) => prev.map((p) => (p.id === id && !p.uploadedUrl ? { ...p, uploadedUrl: url } : p)));
          return url;
        },
        () => { preUploads.current.delete(id); return null; }, // retried at save time
      ));
    }
  }, [photos]);

  async function handleFileChange(file: File | undefined) {
    if (!file) return;

    try {
      const { dataUrl, mediaType } = await resizeImage(file);
      const base64 = dataUrl.split(",")[1];

      setPhotos((prev) => [
        ...prev,
        {
          id: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          data: base64,
          mediaType,
          previewUrl: dataUrl,
          label: prev.length === 0 ? "front" : prev.length === 1 ? "measure" : prev.length === 2 ? "flaw" : undefined,
        },
      ]);
    } catch (err) {
      setError(`Could not process image: ${(err as Error).message}`);
    }
  }

  function rememberPhotoChange(label: string) {
      setPhotoUndo(photos.map((photo) => ({ ...photo })));
      setPhotoUndoLabel(label);
    }

  function removePhoto(index: number) {
      rememberPhotoChange("Photo removed");
      setPhotos((prev) => prev.filter((_, i) => i !== index));
    }

  function movePhoto(from: number, to: number) {
      if (to < 0 || to >= photos.length || from === to) return;
      rememberPhotoChange("Photo reordered");
      setPhotos((prev) => {
        const next = [...prev];
        const [photo] = next.splice(from, 1);
        next.splice(to, 0, photo);
        return next;
      });
    }

    function movePhotoDuringDrag(slot: number) {
      const from = draggedPhoto.current;
      if (from == null) return;
      const to = slot > from ? slot - 1 : slot;
      if (to === from || to < 0 || to >= photos.length) return;
      setPhotos((prev) => {
        const next = [...prev];
        const [photo] = next.splice(from, 1);
        next.splice(to, 0, photo);
        return next;
      });
      draggedPhoto.current = to;
    }

    function movePhotoAtPointer(x: number, y: number) {
      const cards = Array.from(photoEditorRef.current?.querySelectorAll<HTMLElement>("[data-photo-index]") ?? []);
      if (!cards.length) return;
      const target = cards.find((card) => {
        const rect = card.getBoundingClientRect();
        return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
      }) ?? cards.reduce((closest, card) => {
        const rect = card.getBoundingClientRect();
        const closestRect = closest.getBoundingClientRect();
        const distance = Math.hypot(x - (rect.left + rect.width / 2), y - (rect.top + rect.height / 2));
        const closestDistance = Math.hypot(x - (closestRect.left + closestRect.width / 2), y - (closestRect.top + closestRect.height / 2));
        return distance < closestDistance ? card : closest;
      });
      const index = Number(target.dataset.photoIndex);
      const rect = target.getBoundingClientRect();
      const slot = photoEditorLayout === "grid"
        ? (x < rect.left + rect.width / 2 ? index : index + 1)
        : (x < rect.left + rect.width / 2 ? index : index + 1);
      movePhotoDuringDrag(slot);
    }

    function stopPhotoAutoScroll() {
      if (dragScrollFrame.current !== null) cancelAnimationFrame(dragScrollFrame.current);
      dragScrollFrame.current = null;
      dragPointer.current = null;
    }

    function runPhotoAutoScroll() {
      const pointer = dragPointer.current;
      const scroller = photoEditorRef.current;
      if (!pointer || !scroller || photoEditorLayout !== "carousel") {
        dragScrollFrame.current = null;
        return;
      }
      const rect = scroller.getBoundingClientRect();
      const edge = 72;
      const distance = pointer.x < rect.left + edge
        ? pointer.x - (rect.left + edge)
        : pointer.x > rect.right - edge
          ? pointer.x - (rect.right - edge)
          : 0;
      if (distance !== 0) {
        scroller.scrollLeft += Math.sign(distance) * Math.min(18, Math.max(3, Math.abs(distance) / 3));
        movePhotoAtPointer(pointer.x, pointer.y);
      }
      dragScrollFrame.current = requestAnimationFrame(runPhotoAutoScroll);
    }

    function startPhotoAutoScroll(x: number, y: number) {
      dragPointer.current = { x, y };
      if (dragScrollFrame.current === null) dragScrollFrame.current = requestAnimationFrame(runPhotoAutoScroll);
    }

  function undoPhotoChange() {
      if (!photoUndo) return;
      setPhotos(photoUndo);
      setPhotoUndo(null);
      setPhotoUndoLabel("");
    }

  function setPhotoLabel(index: number, label: PhotoItem["label"]) {
      setPhotos((prev) => prev.map((photo, i) => (i === index ? { ...photo, label } : photo)));
  }

  async function fetchPricing(pTitle: string, pBrand: string | undefined, pCondition: Condition, pImage?: string, pIsHeavy?: boolean, pItemType?: string, pSize?: string) {
    setPricingLoading(true);
    setResult(null);
    try {
      const data = await apiFetch<PriceSuggestion>("/api/pricing/suggest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: pTitle, brand: pBrand, condition: pCondition, image: pImage, isHeavy: pIsHeavy, shippingMode, itemType: pItemType, size: pSize }),
      });
      setResult(data as PriceSuggestion);
    } catch {
      setResult({ noData: true } as PriceSuggestion);
    } finally {
      setPricingLoading(false);
    }
  }

  async function handleAnalyze() {
    setError(null);
    const images = photos.map((p) => ({
      data: p.data,
      mediaType: p.mediaType,
    }));

    if (images.length === 0) {
      fetchPricing(title, undefined, condition, photos.find((p) => p.label === "front")?.data ?? photos[0]?.data);
      return;
    }

    setLoading(true);
    const frontPhoto = photos.find((p) => p.label === "front")?.data ?? photos[0]?.data;

    try {
      // Run AI analysis and pricing in parallel — pricing uses the image for visual search
      // so it doesn't need to wait for the AI title. This first pricing call
      // still uses whatever title happens to be on screen (usually empty on
      // a first analysis), so it's treated as a best-effort first pass below.
      const [data] = await Promise.all([
        apiFetch<AiResult>("/api/analyze-item", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ images }),
        }),
        fetchPricing(title, undefined, condition, frontPhoto),
      ]);

      // Prepend measurements before storing in state so description is correct on first render
      const measLine = formatMeasurements(data);
      if (measLine && data.description) {
        data.description = `${measLine}\n\n${data.description}`;
      } else if (measLine) {
        data.description = measLine;
      }
      setAiResult(data);
      setSpecifics(storedSpecificsFrom(data));
      setMissingSpecifics(data.missingRequired ?? []);
      setTitle(data.suggestedTitle ?? title);
      setCondition(data.condition ?? condition);
      setFlaws(data.flaws ?? flaws);
      setBrand(data.brand ?? "");
      setSize(data.size ?? "");
      setColor(data.color ?? "");
      // Auto-fill shipping tier AND an actual estimated cost from the
      // AI-detected item type/size/material instead of leaving both blank —
      // still fully overridable below.
      const shipEstimate = estimateShipping(data.itemType, data.size, data.material);

      // Store category: re-suggest fresh on every analysis, same as
      // brand/color/size above -- re-running Analyze is expected to
      // refresh the AI-derived fields, this is one of them.
      const keywordMatch =
        storeCategories.length > 0
          ? matchStoreCategoryByKeyword(
              { title: data.suggestedTitle, itemType: data.itemType, brand: data.brand },
              storeCategories
            )
          : null;
      setStoreCategoryId(keywordMatch?.id ?? null);
      setStoreCategoryName(keywordMatch?.path ?? null);
      if (aiStoreCategorySuggestions && storeCategories.length > 0) {
        setSuggestingStoreCategory(true);
        requestStoreCategoryAi({
          title: data.suggestedTitle,
          itemType: data.itemType,
          brand: data.brand,
          color: data.color,
          description: data.description,
        })
          .then((match) => {
            if (match) {
              setStoreCategoryId(match.id);
              setStoreCategoryName(match.path);
            }
          })
          .catch(() => {})
          .finally(() => setSuggestingStoreCategory(false));
      }

      // The first pricing call above almost always ran with an empty title
      // (the AI hadn't determined it yet). Now that we actually know the
      // real title and brand, re-run pricing with the real data instead of
      // silently keeping whatever the empty-title call returned.
      fetchPricing(data.suggestedTitle ?? title, data.brand, data.condition ?? condition, frontPhoto, shipEstimate.isHeavy, data.itemType, data.size);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  // One save at a time (no work lost, Dec 2026): the automatic first save
  // after analysis, the autosave and List can overlap; overlapping saves made
  // two drafts (both POSTed) or conflicted on the draft's version.
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const savedIdRef = useRef<string | null>(null);
  useEffect(() => { savedIdRef.current = savedDraftId; }, [savedDraftId]);
  async function handleSaveDraft(): Promise<string | null> {
    const run = saveChain.current.catch(() => {}).then(() => saveDraftNow());
    saveChain.current = run;
    return run;
  }
  async function saveDraftNow(): Promise<string | null> {
    // NOTE: this used to short-circuit with `if (savedDraftId) return
    // savedDraftId;` — meaning a second save (or the re-save that
    // handleListOnEbay does before listing) was a silent no-op that threw
    // away any edits made since the first save: re-running Analyze, adding
    // a photo, or fixing a typo after an initial save all got dropped, and
    // /api/ebay/list reads the draft straight from the database, so a
    // stale draft meant a stale live eBay listing. Now every call does a
    // real, full sync — POST once to create, PATCH every time after to
    // keep the stored draft caught up with the current on-screen state.
    setSaveStatus("saving");
    setPhotoUploadWarning(null);
    try {
      const uploadOutcomes = await Promise.all(
        photos.map(async (photo) => {
          if (photo.uploadedUrl) return photo.uploadedUrl;
          const early = await preUploads.current.get(photo.id);
          if (early) return early;
          try {
            return await uploadThumbnail(photo.previewUrl);
          } catch (err) {
            console.error(`Photo upload failed (${photo.id}):`, (err as Error).message);
            return { failedId: photo.id };
          }
        })
      );
      const allPhotoUrls: string[] = [];
      const failedKeys: string[] = [];
      const uploadedById = new Map<string, string>();
      uploadOutcomes.forEach((outcome, i) => {
        if (typeof outcome === "string") {
          allPhotoUrls.push(outcome);
          uploadedById.set(photos[i].id, outcome);
        } else if (outcome) {
          failedKeys.push(photos[i].label ?? `photo ${i + 1}`);
        }
      });
      if (uploadedById.size > 0) {
        setPhotos((prev) => prev.map((photo) => {
          const uploadedUrl = uploadedById.get(photo.id);
          return uploadedUrl ? { ...photo, uploadedUrl } : photo;
        }));
      }
      if (failedKeys.length > 0) {
        setPhotoUploadWarning(
          `Saved, but ${failedKeys.length} photo${failedKeys.length > 1 ? "s" : ""} (${failedKeys.join(", ")}) failed to upload. Re-add ${failedKeys.length > 1 ? "them" : "it"} before listing.`
        );
      } else {
        setPhotoUploadWarning(null);
      }

      const { suggestedPrice, avgSold, activeRangeLow, activeRangeHigh, sellOdds } = result ?? {};
      void suggestedPrice;
      // Invalid values aren't saved (the inline error shows instead).
      const priceOk = !priceCheck.priceError && priceCheck.price !== null;

      const payload = {
        title,
        brand: brand || aiResult?.brand || null,
        color: color || aiResult?.color || null,
        size: size || aiResult?.size || null,
        condition,
        flaws,
        ...(priceOk ? { suggestedPrice: priceCheck.price } : {}),
        ...(priceCheck.ok ? { bestOfferFloor: priceCheck.floor } : {}),
        avgSold: avgSold ?? null,
        activeRangeLow: activeRangeLow ?? null,
        activeRangeHigh: activeRangeHigh ?? null,
        sellOdds: sellOdds ?? null,
        // Send the complete ordered list every time. URLs are cached on each
        // local photo, so saving/listing again never uploads the same image.
        photoUrls: allPhotoUrls,
        thumbnailUrl: allPhotoUrls[0] ?? null,
        itemType: aiResult?.itemType ?? null,
        style: aiResult?.style ?? null,
        material: aiResult?.material ?? null,
        sleeveLength: aiResult?.sleeveLength ?? null,
        neckline: aiResult?.neckline ?? null,
        fit: aiResult?.fit ?? null,
        pattern: aiResult?.pattern ?? null,
        description: aiResult?.description ?? null,
        vintage: aiResult?.vintage ?? null,
        theme: aiResult?.theme ?? null,
        character: aiResult?.character ?? null,
        characterFamily: aiResult?.characterFamily ?? null,
        yearManufactured: aiResult?.yearManufactured ?? null,
        season: aiResult?.season ?? null,
        ...(specifics ? { itemSpecifics: specifics } : {}),
        storeCategoryId,
        storeCategoryName,
        costBasis: cost ? Number(cost) : null,
        isHeavy,
        shippingMode,
        shippingCost: shippingMode === "buyer_pays" && shippingCost ? Number(shippingCost) : null,
      };

      let id = savedDraftId ?? savedIdRef.current;
      if (id) {
        const data = await apiFetch<{ draft?: { updated_at?: string } }>(`/api/drafts/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...payload, expectedUpdatedAt: draftUpdatedAt.current }),
        });
        draftUpdatedAt.current = data.draft?.updated_at ?? draftUpdatedAt.current;
      } else {
        const data = await apiFetch<{ draft?: { id?: string | null; updated_at?: string } }>("/api/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        id = data.draft?.id ?? null;
        draftUpdatedAt.current = data.draft?.updated_at ?? null;
      }

      savedIdRef.current = id;
      setSavedDraftId(id);
      setSaveStatus("saved");
      return id;
    } catch {
      setSaveStatus("error");
      return null;
    }
  }

  async function handleListOnEbay(opts: { direct?: boolean } = {}) {
    if (photoUploadWarning) {
      setListError("Some photos have not uploaded yet. Retry saving until all photos finish uploading before listing.");
      setListStatus("error");
      return;
    }
    const readiness = getListingReadiness({
      photoCount: photos.length,
      title,
      price: priceCheck.price,
      bestOfferFloor: floorText,
      condition,
      shippingMode,
      missingRequiredSpecifics: missingSpecifics,
      categoryNeedsReview: specifics?.categoryNeedsReview,
      categoryIssues: aiResult?.issues,
    });
    if (!readiness.ready) {
      setListError(`Before listing: ${readiness.blockers.join(" • ")}`);
      setListStatus("error");
      return;
    }
    // Every check passed after a one-tap "List": no extra review sheet.
    if (opts.direct) { void handlePublish(); return; }
    setShowPublishReview(true);
  }

  async function handlePublish() {
    setShowPublishReview(false);
    setListStatus("listing");
    setListError(null);
    setNeedsConnect(false);
    setNeedsReconnect(false);
    try {
      const draftId = await handleSaveDraft();
      if (!draftId) throw new Error("Could not save draft before listing");
      const data = await apiFetch<{ connect?: boolean; reconnect?: boolean; error?: string; missingRequiredAspects?: string[]; storeCategoryWarning?: string; url?: string | null }>("/api/ebay/list", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draftId, shippingMode, isHeavy, shippingCost: shippingMode === "buyer_pays" && shippingCost ? parseFloat(shippingCost) : undefined }),
      });
      if (data.connect) { setNeedsConnect(true); throw new Error(data.error ?? "Failed to list on eBay"); }
      if (data.reconnect) { setNeedsReconnect(true); throw new Error(data.error ?? "Failed to list on eBay"); }
      setListStatus("listed");
      const missingRequiredAspects = data.missingRequiredAspects ?? [];
      setMissingAspectsWarning(missingRequiredAspects.length > 0 ? missingRequiredAspects : null);
      setStoreCategoryWarning(data.storeCategoryWarning ?? null);
      setListedUrl(data.url ?? null);
      afterListedOnEbay([draftId]);
      // No auto-redirect here anymore — a seller doing several items in a
      // row in this single-item flow needs a way to stay put and start the
      // next one instead of being bounced to /store after every listing.
      // The success panel below offers both "List another item" (reset,
      // below) and "Go to Store" explicitly.
    } catch (err) {
      setListStatus("error");
      setListError((err as Error).message);
    }
  }

  // One tap: publish this item in the background and open the camera for
  // the next one. The camera has to open inside the tap (browser rule), so
  // any photo taken before the form has reset is held, then added to the
  // fresh form.
  async function handleListAndNext() {
    handingOff.current = true;
    fileInput.current?.click();
    setShowPublishReview(false);
    try {
      const draftId = await handleSaveDraft();
      if (!draftId) throw new Error("Couldn't save this item — check your connection and try again.");
      void publishInBackground({ draftId, title, thumbnail: photos[0]?.uploadedUrl ?? photos[0]?.previewUrl ?? null });
      resetForOtherItem();
    } catch (err) {
      setListStatus("error");
      setListError((err as Error).message);
    } finally {
      handingOff.current = false;
      const held = heldFiles.current.splice(0);
      for (const f of held) await handleFileChange(f);
    }
  }

  async function handleSaveDraftAndRedirect() {
    const id = await handleSaveDraft();
    if (id) setTimeout(() => router.push("/inventory?status=draft"), 1200);
  }

  // Clears every per-item field back to a blank form so a seller can go
  // straight into the next item after a successful listing, without
  // navigating away and losing the page (see handleListOnEbay above).
  // Deliberately does NOT touch storeCategories/aiStoreCategorySuggestions —
  // those are account-level settings fetched once on mount, not per-item.
  function resetForOtherItem() {
    setPhotos([]);
    if (fileInput.current) fileInput.current.value = "";
    setPhotoUndo(null);
    setPhotoUndoLabel("");
    setTitle("");
    setCondition("Excellent used");
    setFlaws("");
    setResult(null);
    setAiResult(null);
    setSpecifics(null);
    setMissingSpecifics([]);
    setError(null);
    setSaveStatus("idle");
    setSavedDraftId(null);
    savedIdRef.current = null;
    autoSavedAnalysis.current = null;
    setPhotoUploadWarning(null);
    setListStatus("idle");
    setListError(null);
    setMissingAspectsWarning(null);
    setStoreCategoryWarning(null);
    setListedUrl(null);
    setNeedsConnect(false);
    setNeedsReconnect(false);
    setIsHeavy(false);
    setShippingCost("");
    setShippingMode("calculated");
    setCustomPrice(null);
    setCustomFloor(null);
    setCost("");
    setBrand("");
    setSize("");
    setColor("");
    setStoreCategoryId(null);
    setStoreCategoryName(null);
    setStoreCategoryPickerOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Every way photos arrive (camera/file picker, drag-and-drop, paste)
  // goes through here, so the hand-off guard below applies to all of them.
  function addPhotoFiles(files: File[]) {
    if (files.length === 0) return;
    if (handingOff.current) {
      heldFiles.current.push(...files);
      return;
    }
    void (async () => { for (const f of files) await handleFileChange(f); })();
  }

  return (
    <main className="min-h-screen max-w-md lg:max-w-[1360px] mx-auto px-5 lg:px-8 pt-6 lg:pt-8 pb-24">
      <div className="flex items-center gap-3 mb-6">
        <Link
          href="/dashboard"
          aria-label="Back to Home"
          className="w-[34px] h-[34px] rounded-[11px] flex items-center justify-center flex-none lg:hidden"
          style={{ background: "var(--glass)", border: "1px solid var(--glass-line)" }}
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <h1 className="text-xl font-medium">New listing</h1>
      </div>

      {/* Desktop (lg): photos on the left (sticky), the form on the right. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-8 lg:items-start">
      <PhotoDropZone className="mb-4 lg:sticky lg:top-6" onFiles={addPhotoFiles} disabled={photos.length >= 24}>
        <div className="flex items-center justify-between mb-2">
          <p className="text-xs text-[var(--text-secondary)]">Photos ({photos.length})<span className="hidden lg:inline"> · drag photos here or paste with ⌘V / Ctrl+V</span></p>
          <button type="button" className="btn text-xs py-1.5 px-2.5" onClick={() => fileInput.current?.click()}>
            <Plus className="w-3.5 h-3.5" /> Add photo
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            // Phones open the camera; computers get the normal file picker
            // (multi-select) instead of relying on `capture`.
            capture={isDesktop ? undefined : "environment"}
            className="hidden"
            multiple
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.currentTarget.value = "";
              addPhotoFiles(files);
            }}
          />
        </div>
        {photos.length === 0 ? (
          <button type="button" onClick={() => fileInput.current?.click()} className="card border-dashed w-full py-8 flex flex-col items-center gap-2">
            <Camera className="w-6 h-6 text-accent" />
            <span className="text-sm text-[var(--text-secondary)]">{isDesktop ? "Choose photos, drag them here, or paste" : "Add your first photo"}</span>
          </button>
        ) : (
          <div
            ref={photoEditorRef}
            className={photoEditorLayout === "grid" ? "grid grid-cols-3 gap-3" : "flex gap-3 overflow-x-auto pb-2 snap-x"}
          >
            {photos.map((photo, index) => (
              <PhotoCard
                key={photo.id}
                photo={photo}
                index={index}
                count={photos.length}
                onRemove={() => removePhoto(index)}
                onMove={(to) => movePhoto(index, to)}
                onOpen={() => setViewerIndex(index)}
                onLabelChange={(label) => setPhotoLabel(index, label)}
                onDragStart={() => { rememberPhotoChange("Photo reordered"); draggedPhoto.current = index; }}
                onPreviewReorder={(x, y) => {
                  startPhotoAutoScroll(x, y);
                  movePhotoAtPointer(x, y);
                }}
                onDrop={() => {
                  draggedPhoto.current = null;
                  stopPhotoAutoScroll();
                }}
              />
            ))}
          </div>
        )}
        {/* Camera loop: one big tap per extra photo (front -> measurements -> flaws). */}
        <button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={photos.length >= 24}
          className="tap w-full mt-3 min-h-[52px] rounded-2xl flex items-center justify-center gap-2 text-sm font-semibold"
          style={photos.length === 0
            ? { background: "var(--accent)", color: "white" }
            : { background: "var(--accent-tint)", color: "var(--accent)", border: "1px solid color-mix(in srgb, var(--accent) 40%, transparent)" }}
        >
          <Camera className="w-5 h-5" />
          {isDesktop ? (photos.length === 0 ? "Choose photos…" : "Add more photos…") : photos.length === 0 ? "Take photos" : photos.length === 1 ? "Next photo (measurements)" : photos.length === 2 ? "Next photo (flaws / tag)" : `Next photo (${photos.length + 1})`}
        </button>
        {photoUndo && (
          <button type="button" onClick={undoPhotoChange} className="mt-1 text-xs flex items-center gap-1 text-[var(--accent)]">
            <Undo2 className="w-3.5 h-3.5" /> Undo {photoUndoLabel.toLowerCase()}
          </button>
        )}
      </PhotoDropZone>
      <PhotoViewer photos={photos.map((p) => p.previewUrl)} index={viewerIndex} onClose={() => setViewerIndex(null)} alt={title || "Photo"} />

      <div className="min-w-0">
      <AIDisclaimer className="mb-4" />

      <div className="flex flex-col gap-3 mb-4">
        <div>
          <input
            className="input"
            maxLength={80}
            enterKeyHint="done"
            autoCapitalize="words"
            placeholder="Title (auto-filled by AI)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <TitleCounter title={title} />
        </div>

        <select
          className="input"
          value={condition}
          onChange={(e) => setCondition(e.target.value as Condition)}
        >
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <div>
          <label className="text-xs text-[var(--text-secondary)] mb-1 block">Shipping</label>
          <p className="input w-full bg-transparent" aria-live="polite">
            Calculated shipping — buyer pays the real rate for their location
          </p>
        </div>

        <textarea
          className="input"
          rows={2}
          placeholder="Flaw notes (e.g. small stain on left cuff)"
          value={flaws}
          onChange={(e) => setFlaws(e.target.value)}
        />
      </div>

      <div className="flex gap-2 mb-4">
        <button
          onClick={handleAnalyze}
          disabled={loading}
          className={`btn w-full ${photos.length > 0 ? "flex-1" : "btn-primary"}`}
        >
          {loading && !autoList ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {loading && !autoList ? "Filling in…" : "Fill in details"}
        </button>
        {photos.length > 0 && (
          <button
            onClick={() => { setAutoList(true); void handleAnalyze(); }}
            disabled={loading || pricingLoading}
            className="btn btn-primary flex-1"
          >
            {autoList ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            {autoList ? "Getting it ready…" : "List"}
          </button>
        )}
      </div>

      {error && (
        <div className="card p-3 mb-4 text-sm" style={{ color: "var(--danger)" }}>
          {error}
        </div>
      )}

      <Sheet
        open={showPublishReview}
        onClose={() => setShowPublishReview(false)}
        title="List on eBay?"
        footer={
          <>
            <button type="button" onClick={() => void handleListAndNext()} disabled={listStatus === "listing"} className="btn btn-primary w-full mb-2">
              <Camera className="w-4 h-4" /> List &amp; shoot the next item
            </button>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShowPublishReview(false)} className="btn flex-1">Back to edit</button>
              <button type="button" onClick={() => void handlePublish()} disabled={listStatus === "listing"} className="btn flex-1">
                {listStatus === "listing" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                {listStatus === "listing" ? "Listing…" : "List"}
              </button>
            </div>
            <p className="text-[11px] mt-2 text-center" style={{ color: "var(--text-tertiary)" }}>
              &ldquo;List &amp; shoot next&rdquo; lists in the background — progress shows at the bottom of every page.
            </p>
          </>
        }
      >
            <div className="flex gap-3 mb-4">
              {photos[0]?.previewUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photos[0].previewUrl} alt="" className="w-20 h-20 rounded-lg object-cover" />
              )}
              <div className="min-w-0">
                <p className="font-medium truncate">{title || "Untitled listing"}</p>
                <p className="text-sm text-[var(--text-secondary)]">{photos.length} photo{photos.length === 1 ? "" : "s"}</p>
                <p className="text-sm font-medium">{priceCheck.price == null ? "No price" : formatMoney(priceCheck.price)}
                  {priceCheck.floor != null && <span className="text-xs font-normal text-[var(--text-secondary)]"> · offers from {formatMoney(priceCheck.floor)}</span>}</p>
              </div>
            </div>
            <div className="rounded-lg p-3 mb-4 text-sm" style={{ background: "var(--glass)" }}>
              <p><strong>Condition:</strong> {condition || "Not set"}</p>
              <p><strong>Shipping:</strong> Calculated (buyer pays by location)</p>
              {cost && <p><strong>Cost basis:</strong> {formatMoney(Number(cost))}</p>}
              {missingAspectsWarning?.length ? <p className="mt-2" style={{ color: "var(--warning-border)" }}><strong>Warning:</strong> missing eBay specifics may be requested after publishing.</p> : null}
            </div>
      </Sheet>

      {aiResult && (
        <div className="card p-4 mb-4">
          <p className="text-xs text-[var(--text-secondary)] mb-2 flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-accent" />
            AI detected
          </p>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <DetectedField label="Item type" value={aiResult.itemType} />
            <div>
              <p className="text-[11px] text-[var(--text-tertiary)]">Brand</p>
              <input
                className="input w-full text-sm py-0.5 px-1.5 mt-0.5"
                value={brand}
                onChange={(e) => setBrand(e.target.value)}
                placeholder="Brand"
              />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-tertiary)]">Color</p>
              <input
                className="input w-full text-sm py-0.5 px-1.5 mt-0.5"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                placeholder="Color"
              />
            </div>
            <div>
              <p className="text-[11px] text-[var(--text-tertiary)]">Size</p>
              <input
                className="input w-full text-sm py-0.5 px-1.5 mt-0.5"
                value={size}
                onChange={(e) => setSize(e.target.value)}
                placeholder="Size"
              />
            </div>
            {aiResult.material && <DetectedField label="Material" value={aiResult.material} />}
            {aiResult.style && <DetectedField label="Style" value={aiResult.style} />}
            {aiResult.pattern && <DetectedField label="Pattern" value={aiResult.pattern} />}
            {aiResult.sleeveLength && <DetectedField label="Sleeve" value={aiResult.sleeveLength} />}
            {aiResult.vintage === "Yes" && <DetectedField label="Vintage" value="Yes" />}
            {aiResult.theme && <DetectedField label="Theme" value={aiResult.theme} />}
            {aiResult.pitToPit && <DetectedField label="Pit to pit" value={aiResult.pitToPit} />}
            {aiResult.length && <DetectedField label="Length" value={aiResult.length} />}
            {aiResult.waist && <DetectedField label="Waist" value={aiResult.waist} />}
            {aiResult.inseam && <DetectedField label="Inseam" value={aiResult.inseam} />}
          </div>
          {storeCategories.length > 0 && (
            <div className="relative mt-3 pt-3 border-t border-[var(--border)]">
              <p className="text-[11px] text-[var(--text-tertiary)] mb-1">
                Store category{suggestingStoreCategory ? " (getting AI suggestion...)" : ""}
              </p>
              <button
                type="button"
                onClick={() => setStoreCategoryPickerOpen((prev) => !prev)}
                className="tap text-xs font-semibold rounded-lg px-3 py-2 border w-full text-left truncate"
                style={
                  storeCategoryId
                    ? { background: "var(--accent-tint)", borderColor: "var(--accent)", color: "var(--accent)" }
                    : { background: "var(--glass)", borderColor: "var(--glass-line)", color: "var(--text-secondary)" }
                }
              >
                {storeCategoryName ?? "No store category — tap to pick"}
              </button>
              {storeCategoryPickerOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setStoreCategoryPickerOpen(false)} />
                  <div
                    className="absolute z-20 mt-1 w-full max-h-56 overflow-y-auto card p-1"
                    style={{ background: "var(--bg-surface)" }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setStoreCategoryId(null);
                        setStoreCategoryName(null);
                        setStoreCategoryPickerOpen(false);
                      }}
                      className="tap w-full text-left text-xs px-2 py-1.5 rounded"
                    >
                      — None —
                    </button>
                    {storeCategories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setStoreCategoryId(c.id);
                          setStoreCategoryName(c.path);
                          setStoreCategoryPickerOpen(false);
                        }}
                        className="tap w-full text-left text-xs px-2 py-1.5 rounded truncate"
                        style={storeCategoryId === c.id ? { background: "var(--accent-tint)", color: "var(--accent)" } : undefined}
                      >
                        {c.path}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
          {aiResult.description && (
            <p className="text-xs text-[var(--text-secondary)] mt-3 pt-3 border-t border-[var(--border)] leading-relaxed">
              {aiResult.description}
            </p>
          )}
          <StoreIntroHint className="mt-2" />
        </div>
      )}

      {aiResult?.confidence && (
        <ConfidenceBadge className="mb-3" confidence={currentConfidence({ ...aiResult, suggestedTitle: title, itemSpecifics: specifics?.aspects ?? aiResult.itemSpecifics, missingRequired: missingSpecifics }, photos.length)} />
      )}
      {aiResult && (specifics || aiResult.aspectDefs?.length) ? (
        <SpecificsEditor
          aspects={specifics?.aspects ?? {}}
          defs={aiResult.aspectDefs ?? null}
          categoryId={specifics?.categoryId ?? aiResult.categoryId ?? null}
          categoryPath={specifics?.categoryPath ?? aiResult.categoryPath ?? null}
          categoryNeedsReview={specifics?.categoryNeedsReview ?? aiResult.categoryNeedsReview}
          issues={aiResult.issues}
          onCategoryChange={(r) => {
            setAiResult((prev) => (prev ? { ...prev, aspectDefs: r.defs, issues: r.issues, categoryId: r.categoryId, categoryPath: r.categoryPath, categoryNeedsReview: false } : prev));
            setSpecifics((prev) => ({ categoryId: r.categoryId, categoryPath: r.categoryPath, categoryNeedsReview: false, aspects: r.aspects, measurements: prev?.measurements ?? [] }));
            setMissingSpecifics(r.missingRequired);
          }}
          title={title}
          itemType={aiResult.itemType}
          onMeta={(m) => setMissingSpecifics([...new Set([...m.missingRequired, ...m.invalid.map((x) => x.name)])])}
        onChange={(aspects, meta) => {
            setSpecifics((prev) => ({ ...prev, categoryId: meta.categoryId ?? prev?.categoryId ?? null, aspects, measurements: prev?.measurements ?? [] }));
            setMissingSpecifics(meta.missingRequired);
          }}
        />
      ) : null}

      {(pricingLoading || result) && (
        <div className="card p-4">
          <p className="text-xs text-[var(--text-secondary)] mb-1">
            Suggested listing price
          </p>

          {pricingLoading ? (
            <div className="flex items-center gap-2 py-4">
              <Loader2 className="w-5 h-5 animate-spin text-[var(--text-secondary)]" />
              <p className="text-sm text-[var(--text-secondary)]">Fetching live prices from eBay...</p>
            </div>
          ) : result ? (
            <>
              {result.noData && (
                <p className="text-sm text-[var(--text-secondary)] mb-2">No eBay comps found. Set your own price:</p>
              )}
              <PriceFloorFields
                idPrefix="new-listing"
                className="mb-3"
                price={priceText}
                floor={floorText}
                onPriceChange={setCustomPrice}
                onFloorChange={setCustomFloor}
                suggestedPrice={suggestedListPrice}
                suggestedFloor={suggestedFloor}
                disabled={listStatus === "listing" || listStatus === "listed"}
              />
              {result.noData ? null : (
                <>

                  <div className="grid grid-cols-3 gap-2 mb-3">
                    <MiniStat label="Active median" value={`$${result.avgSold}`} />
                    <MiniStat
                      label="Active range"
                      value={`$${result.activeRangeLow}–${result.activeRangeHigh}`}
                    />
                    <MiniStat
                      label="Sell odds"
                      value={result.sellOdds}
                      highlight={result.sellOdds === "High"}
                    />
                  </div>

                  <p className="text-xs text-[var(--text-tertiary)] mb-3">
                    Based on {result.comparableActiveCount} active eBay listings — list price includes est. shipping and eBay fees
                  </p>
                </>
              )}

              <div className="mb-3">
                <label className="text-xs text-[var(--text-secondary)] mb-1 block">
                  Cost (what you paid) — optional
                </label>
                <CurrencyInput value={cost} onChange={setCost} placeholder="0.00" aria-label="What you paid" />
              </div>

              {listError && (
                <p className="text-xs mb-2" style={{ color: "var(--danger)" }}>
                  {listError}
                  {needsConnect && (
                    <a href="/api/ebay/connect" className="underline ml-2 font-medium">Connect eBay →</a>
                  )}
                  {needsReconnect && (
                    <a href="/api/ebay/connect" className="underline ml-2 font-medium">Reconnect eBay →</a>
                  )}
                </p>
              )}
              {photoUploadWarning && (
                <p className="text-xs mb-2" style={{ color: "var(--danger)" }}>{photoUploadWarning}</p>
              )}
              {missingAspectsWarning && missingAspectsWarning.length > 0 && (
                <p className="text-xs mb-2" style={{ color: "var(--warning-border)" }}>
                  Listed, but eBay wants these fields for this category and the AI
                  couldn&apos;t tell: <strong>{missingAspectsWarning.join(", ")}</strong>.
                  {listedUrl && (
                    <>
                      {" "}
                      <a href={listedUrl} target="_blank" rel="noopener noreferrer" className="underline font-medium">
                        Open the listing on eBay to add them →
                      </a>
                    </>
                  )}
                </p>
              )}
              {storeCategoryWarning && (
                <p className="text-xs mb-2" style={{ color: "var(--warning-border)" }}>{storeCategoryWarning}</p>
              )}
              {listStatus === "listed" ? (
                <div className="flex gap-2">
                  <button className="btn flex-1" onClick={resetForOtherItem}>
                    <Sparkles className="w-4 h-4" />
                    List another item
                  </button>
                  <button className="btn btn-primary flex-1" onClick={() => router.push("/inventory?status=live")}>
                    <Check className="w-4 h-4" />
                    Done — go to Store
                  </button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <button
                    className="btn flex-1"
                    onClick={handleSaveDraftAndRedirect}
                    disabled={saveStatus === "saving" || listStatus === "listing"}
                  >
                    {saveStatus === "saving" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : saveStatus === "saved" ? (
                      <Check className="w-4 h-4" />
                    ) : (
                      <FileText className="w-4 h-4" />
                    )}
                    {saveStatus === "saved" ? "Saved · open Drafts" : saveStatus === "saving" ? "Saving..." : "Save draft"}
                  </button>
                  <button
                    className="btn btn-primary flex-1"
                    onClick={() => void handleListOnEbay()}
                    disabled={listStatus === "listing"}
                  >
                    {listStatus === "listing" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                    {listStatus === "listing" ? "Listing..." : "List on eBay"}
                  </button>
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
      </div>
      </div>
    </main>
  );
}

function PhotoCard({
  photo,
  index,
  count,
  onRemove,
  onMove,
  onOpen,
  onPreviewReorder,
  onLabelChange,
  onDragStart,
  onDrop,
}: {
  photo: PhotoItem;
  index: number;
  count: number;
  onRemove: () => void;
  onMove: (to: number) => void;
  onOpen: () => void;
  onPreviewReorder: (x: number, y: number) => void;
  onLabelChange: (label: PhotoItem["label"]) => void;
  onDragStart: () => void;
  onDrop: (slot: number) => void;
}) {
  const dragTimer = useRef<number | null>(null);
  const dragTarget = useRef<HTMLDivElement | null>(null);
  const startPoint = useRef<{ x: number; y: number } | null>(null);
  const dropIndex = useRef<number | null>(null);
  const [touchDragging, setTouchDragging] = useState(false);
  const justDragged = useRef(false);

  // The grip handle: a mouse grabs it straight away (no press-and-hold);
  // touch keeps the hold-to-drag so scrolling the strip still works.
  function onGripPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.pointerType !== "mouse") { onPointerDown(e); return; }
    startPoint.current = { x: e.clientX, y: e.clientY };
    dragTarget.current = e.currentTarget;
    dropIndex.current = index;
    setTouchDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    startPoint.current = { x: e.clientX, y: e.clientY };
    dragTarget.current = e.currentTarget;
    dropIndex.current = index;
    dragTimer.current = window.setTimeout(() => {
      setTouchDragging(true);
      dragTarget.current?.setPointerCapture(e.pointerId);
    }, 350);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (dragTimer.current !== null && startPoint.current) {
      const moved = Math.abs(e.clientX - startPoint.current.x) > 8 || Math.abs(e.clientY - startPoint.current.y) > 8;
      if (moved) {
        window.clearTimeout(dragTimer.current);
        dragTimer.current = null;
      }
    }
    if (!touchDragging) return;
    e.preventDefault();
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-photo-index]");
    if (target) {
      const targetIndex = Number(target.dataset.photoIndex);
      dropIndex.current = targetIndex;
      onPreviewReorder(e.clientX, e.clientY);
    }
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    if (dragTimer.current !== null) window.clearTimeout(dragTimer.current);
    if (touchDragging) { justDragged.current = true; window.setTimeout(() => { justDragged.current = false; }, 350); }
    if (touchDragging && dropIndex.current !== null) onDrop(dropIndex.current);
    if (dragTarget.current?.hasPointerCapture(e.pointerId)) dragTarget.current.releasePointerCapture(e.pointerId);
    dragTimer.current = null;
    dragTarget.current = null;
    startPoint.current = null;
    dropIndex.current = null;
    setTouchDragging(false);
  }

  return (
    <div
      data-photo-index={index}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className={`card flex-none w-44 snap-start overflow-hidden relative${touchDragging ? " opacity-60 scale-95" : ""}`}
      style={{ touchAction: touchDragging ? "none" : "pan-x" }}
    >
      <div className="aspect-square relative">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo.previewUrl}
          alt={photo.label ?? `Photo ${index + 1}`}
          className="absolute inset-0 w-full h-full object-cover cursor-zoom-in"
          draggable={false}
          // Tap/click opens the full-screen viewer — but not right after a
          // drag-to-reorder (buttons and the grip keep their own actions).
          onClick={() => { if (!justDragged.current) onOpen(); }}
        />
        <div
          role="button"
          tabIndex={0}
          aria-label={`Drag photo ${index + 1} to reorder (or use the arrow keys)`}
          title="Hold and drag to reorder"
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/65 p-3 text-white cursor-grab touch-none"
          onPointerDown={(e) => { e.stopPropagation(); onDragStart(); onGripPointerDown(e); }}
          onPointerMove={(e) => { e.stopPropagation(); onPointerMove(e); }}
          onPointerUp={(e) => { e.stopPropagation(); onPointerUp(e); }}
          onPointerCancel={(e) => { e.stopPropagation(); onPointerUp(e); }}
          onKeyDown={(e) => {
            // Keyboard reorder: ←/→ move this photo.
            if (e.key === "ArrowLeft" && index > 0) { e.preventDefault(); onMove(index - 1); }
            if (e.key === "ArrowRight" && index < count - 1) { e.preventDefault(); onMove(index + 1); }
          }}
        >
          <GripVertical className="w-5 h-5" />
        </div>
        <span className="absolute top-1 left-1 rounded bg-black/60 text-white text-[10px] px-1.5 py-0.5">
          {index + 1}
        </span>
        <button type="button" aria-label="Delete photo" onClick={onRemove} className="absolute top-1 right-1 rounded-full bg-white/90 p-1">
          <Trash2 className="w-3.5 h-3.5 text-red-600" />
        </button>
      </div>
      <div className="p-2">
        <select
          aria-label={`Label photo ${index + 1}`}
          className="input text-xs py-1 w-full"
          value={photo.label ?? ""}
          onChange={(e) => onLabelChange((e.target.value || undefined) as PhotoItem["label"])}
        >
          <option value="">No label</option>
          <option value="front">Front</option>
          <option value="measure">Measure</option>
          <option value="flaw">Flaw</option>
        </select>
        <div className="flex justify-between mt-2">
          <button type="button" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label="Move photo left" className="p-1 disabled:opacity-30">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-[10px] text-[var(--text-tertiary)] self-center">drag to reorder</span>
          <button type="button" disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label="Move photo right" className="p-1 disabled:opacity-30">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function DetectedField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[11px] text-[var(--text-tertiary)]">{label}</p>
      <p className="font-medium">{value || "—"}</p>
    </div>
  );
}

function MiniStat({
  label,
  value,
  highlight,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div
      className="rounded-md p-2 text-center"
      style={{
        background: highlight ? "color-mix(in srgb, var(--success) 14%, var(--bg-page))" : "var(--bg-page)",
      }}
    >
      <p
        className="text-[11px]"
        style={{ color: highlight ? "var(--success)" : "var(--text-secondary)" }}
      >
        {label}
      </p>
      <p
        className="text-sm font-medium"
        style={{ color: highlight ? "var(--success)" : "var(--text-primary)" }}
      >
        {value}
      </p>
    </div>
  );
}
