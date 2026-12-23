"use client";

// "Before you pick": once per phone, before its photo screen opens (pick-tip.ts).
import { useSyncExternalStore } from "react";
import Sheet from "@/components/Sheet";
import { pickTip, pickTipSeen } from "@/lib/pick-tip";

export default function PickTipSheet() {
  const go = useSyncExternalStore(pickTip.subscribe, pickTip.get, pickTip.server);
  return (
    <Sheet
      open={go !== null}
      onClose={pickTip.close}
      layer="confirm"
      title="Big batch? Make it faster"
      footer={
        <button
          type="button"
          data-testid="pick-tip-go"
          className="btn btn-primary w-full min-h-[48px]"
          onClick={() => {
            pickTipSeen();
            pickTip.close();
            go?.(); // inside this tap: Safari only opens the photo screen from one
          }}
        >
          Pick my photos
        </button>
      }
    >
      <ol className="space-y-4 text-sm list-decimal pl-5">
        <li><b>Tap Options on the photo screen, then Format, then Current.</b> Your iPhone can then skip converting every photo.</li>
        <li><b>Select all your photos and tap the check once.</b> Every extra tap starts the copying again and makes it slower.</li>
        <li><b>Keep the phone open until that screen closes by itself.</b> It shows no progress, but it is working. 200 photos can take around 2 minutes (a rough guess). Then Listflow opens and shows a progress bar.</li>
      </ol>
    </Sheet>
  );
}
