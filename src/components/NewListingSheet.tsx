"use client";

import { useRouter } from "next/navigation";
import { Camera, Images, FileText } from "lucide-react";
import Sheet from "@/components/Sheet";
import { setPendingPhotos } from "@/lib/pending-photos";
import PhotoPickerInput from "@/components/PhotoPickerInput";
import PhotoDropZone from "@/components/PhotoDropZone";
import { useIsDesktop } from "@/lib/use-is-desktop";

// Opened from the "+" in the bottom nav. Two ways in, both through Batch
// Upload (one item is just a batch of one): "Take photos" opens the in-app
// camera (iPhone Camera per shot, items drafted while shooting); "Upload
// from camera roll" opens the picker inside this tap and hands the photos
// over, so work starts immediately.
export default function NewListingSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const isDesktop = useIsDesktop();
  function go(target: "batch", files: FileList | File[] | null, path: string) {
    if (!files || files.length === 0) return;
    setPendingPhotos(target, Array.from(files));
    onClose();
    router.push(path);
  }

  // The rows are <label>s around hidden file inputs (so a tap opens the
  // camera/picker directly); make them reachable and usable by keyboard.
  const openPickerOnKey = (e: React.KeyboardEvent<HTMLLabelElement>) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.currentTarget.querySelector("input")?.click();
  };
  const row = "tap flex items-center gap-3 w-full rounded-2xl px-4 py-3.5 text-left cursor-pointer";
  const rowStyle = { background: "var(--glass)", border: "1px solid var(--glass-line)" } as const;

  return (
    <Sheet open={open} onClose={onClose} title="Start a listing">
        {/* Computers: drop or paste photos straight in. One photo = one
            item; several = batch (AI groups them). Same as picking files. */}
        <PhotoDropZone
          pasteEnabled={open && isDesktop}
          disabled={!isDesktop}
          label="Drop photos to start"
          onFiles={(files) => go("batch", files, "/batch-upload")}
        >
        {isDesktop && (
          <div className="mb-3 rounded-2xl px-4 py-5 text-center text-sm" style={{ border: "2px dashed var(--glass-line)", color: "var(--text-secondary)" }}>
            Drag photos here, or paste with ⌘V / Ctrl+V
          </div>
        )}
        <div className="flex flex-col gap-2">
          {!isDesktop && (
            <button type="button" className={`${row} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]`} style={{ background: "var(--accent)", color: "#fff" }} onClick={() => { onClose(); router.push("/batch-upload?camera=1"); }}>
              <span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: "rgba(255,255,255,0.18)" }}>
                <Camera className="w-5 h-5" />
              </span>
              <span className="flex-1">
                <span className="block text-sm font-semibold">Take photos</span>
                <span className="block text-xs opacity-85">iPhone camera · items are drafted while you shoot</span>
              </span>
            </button>
          )}
          <label className={`${row} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]`} style={rowStyle} tabIndex={0} role="button" onKeyDown={openPickerOnKey}>
            <span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: "var(--accent-tint)", color: "var(--accent-text)" }}>
              <Images className="w-5 h-5" />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-semibold">{isDesktop ? "Choose photos" : "Upload from camera roll"}</span>
              <span className="block text-xs" style={{ color: "var(--text-secondary)" }}>One item or many · split by SKU photos or AI</span>
            </span>
            <PhotoPickerInput onFiles={(files) => go("batch", files, "/batch-upload")} />
          </label>
          <button type="button" className={row} style={rowStyle} onClick={() => { onClose(); router.push("/inventory?status=draft"); }}>
            <span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: "var(--glass)", color: "var(--text-secondary)" }}>
              <FileText className="w-5 h-5" />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-semibold">Drafts</span>
              <span className="block text-xs" style={{ color: "var(--text-secondary)" }}>Finish and list saved items</span>
            </span>
          </button>
        </div>
        </PhotoDropZone>
    </Sheet>
  );
}
