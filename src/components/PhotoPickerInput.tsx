"use client";

// The hidden camera-roll input, the same everywhere photos are picked in bulk.
//  - copies the files out before clearing the input, so picking the same
//    photos again still counts as a pick;
//  - a long pick that comes back empty explains itself (when the iPhone can't
//    copy ONE photo it drops the whole pick and only fires "cancel").
// Keep accept="image/*": naming HEIC doesn't skip the iPhone's conversion and
// has made Safari turn JPEGs INTO HEIC.
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { showPickNote } from "@/lib/pending-photos";
import { EMPTY_PICK_NOTE, LONG_PICK_MS } from "@/lib/photo-intake";

export default function PhotoPickerInput({ onFiles, onOpen, onClosed, inputRef, disabled }: {
  onFiles: (files: File[]) => void;
  onOpen?: () => void;
  /** Picker closed, with or without photos. Not every iOS version tells us. */
  onClosed?: () => void;
  inputRef?: RefObject<HTMLInputElement | null>;
  disabled?: boolean;
}) {
  const openedAt = useRef<number | null>(null);
  const closed = useRef(onClosed);
  useEffect(() => { closed.current = onClosed; }, [onClosed]);
  // React has no onCancel for inputs: listen on the element itself.
  const attach = useCallback((el: HTMLInputElement | null) => {
    if (inputRef) inputRef.current = el;
    if (!el) return;
    const onCancel = () => {
      const waited = openedAt.current === null ? 0 : Date.now() - openedAt.current;
      openedAt.current = null;
      if (waited >= LONG_PICK_MS) showPickNote(EMPTY_PICK_NOTE);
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
      onClick={() => { openedAt.current = Date.now(); showPickNote(null); onOpen?.(); }}
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        openedAt.current = null;
        onClosed?.();
        if (files.length) onFiles(files);
      }}
    />
  );
}
