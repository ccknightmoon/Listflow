"use client";

// The hidden camera-roll input, the same everywhere photos are picked in bulk.
//  - copies the files out before clearing the input, so picking the same
//    photos again still counts as a pick;
//  - keeps the screen on while the photo screen is open: a phone that locks
//    before the iPhone is done copying loses the whole pick;
//  - leaves a trace of a pick that never arrives (pick-watch.ts);
//  - a long pick that comes back empty explains itself (when the iPhone can't
//    copy ONE photo it drops the whole pick and only fires "cancel").
// Keep accept="image/*": naming HEIC doesn't skip the iPhone's conversion and
// has made Safari turn JPEGs INTO HEIC.
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { showPickNote } from "@/lib/pending-photos";
import { EMPTY_PICK_NOTE, LONG_PICK_MS } from "@/lib/photo-intake";
import { keepAwake } from "@/lib/keep-awake";
import { pickClosed, pickOpened } from "@/lib/pick-watch";
import { reportClientError } from "@/lib/report-error";
import { describeFiles } from "@/lib/photo-intake";
import { pickTip, pickTipAgain, pickTipDue, wasSlowConversion } from "@/lib/pick-tip";

export default function PhotoPickerInput({ onFiles, onOpen, onClosed, inputRef, disabled, tip = true }: {
  onFiles: (files: File[]) => void;
  onOpen?: () => void;
  /** Picker closed, with or without photos. Not every iOS version tells us. */
  onClosed?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  disabled?: boolean;
  /** Explain the iPhone's photo screen first, once per phone (off for small picks). */
  tip?: boolean;
}) {
  const openedAt = useRef<number | null>(null);
  const awake = useRef<(() => void) | null>(null);
  const closed = useRef(onClosed);
  useEffect(() => { closed.current = onClosed; }, [onClosed]);
  // React has no onCancel for inputs: listen on the element itself.
  const attach = useCallback((el: HTMLInputElement | null) => {
    if (inputRef) inputRef.current = el;
    if (!el) return;
    const onCancel = () => {
      const waited = openedAt.current === null ? 0 : Date.now() - openedAt.current;
      openedAt.current = null;
      awake.current?.();
      pickClosed();
      if (waited >= LONG_PICK_MS) {
        showPickNote(EMPTY_PICK_NOTE);
        pickTipAgain();
        reportClientError("photos.pick_empty", new Error(`Photo screen open ${Math.round(waited / 1000)} s, no photos came back`), { waitedMs: waited }, "warning");
      }
      closed.current?.();
    };
    el.addEventListener("cancel", onCancel);
    return () => { el.removeEventListener("cancel", onCancel); if (inputRef) inputRef.current = null; };
  }, [inputRef]);
  return (
    <input
      ref={attach}
      type="file"
      accept="image/*"
      multiple
      disabled={disabled}
      className="hidden"
      onClick={(e) => {
        if (tip && pickTipDue()) {
          const el = e.currentTarget;
          e.preventDefault(); // the tip's own button opens the photo screen
          pickTip.open(() => el.click());
          return;
        }
        openedAt.current = Date.now();
        awake.current?.();
        awake.current = keepAwake();
        pickOpened(openedAt.current);
        showPickNote(null);
        onOpen?.();
      }}
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        const waited = openedAt.current === null ? null : Date.now() - openedAt.current;
        openedAt.current = null;
        awake.current?.();
        pickClosed();
        // Logged the moment they arrive: "photos.picked" comes only once every photo is ready.
        if (files.length >= 20) reportClientError("photos.handed_over", new Error(`${files.length} photos handed over after ${waited === null ? "?" : Math.round(waited / 1000)} s`), { files: files.length, waitedMs: waited, ...describeFiles(files) }, "warning");
        if (wasSlowConversion(files, waited)) pickTipAgain();
        onClosed?.();
        if (files.length) onFiles(files);
      }}
    />
  );
}
