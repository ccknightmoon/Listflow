"use client";

// Hold to talk: "pit to pit 22, small hole left cuff, 1990s". The words are
// turned into suggested measurements / flaws; the seller taps to add them.
import { useRef, useState } from "react";
import { Loader2, Mic } from "lucide-react";
import { measurementsText, type VoiceFields } from "@/lib/voice-notes";

interface Props {
  onAddFlaws: (text: string) => void;
  onAddDescription: (text: string) => void;
  disabled?: boolean;
}

export function VoiceResult({ text, fields, onAddFlaws, onAddDescription }: { text: string; fields: VoiceFields } & Omit<Props, "disabled">) {
  const meas = measurementsText(fields.measurements);
  return (
    <div className="text-xs mt-2 flex flex-col gap-1" data-testid="voice-result">
      <p style={{ color: "var(--text-secondary)" }}>&ldquo;{text}&rdquo;</p>
      {meas && <button type="button" className="btn text-xs py-1 px-2 self-start" onClick={() => onAddDescription(meas)}>Add to description: {meas.replace("Measurements (taken flat): ", "")}</button>}
      {fields.flaws.length > 0 && <button type="button" className="btn text-xs py-1 px-2 self-start" onClick={() => onAddFlaws(fields.flaws.join("; "))}>Add to flaws: {fields.flaws.join("; ")}</button>}
      {(fields.era || fields.notes) && <button type="button" className="btn text-xs py-1 px-2 self-start" onClick={() => onAddDescription([fields.era ? `Era: ${fields.era}` : "", fields.notes].filter(Boolean).join(". "))}>Add note: {[fields.era, fields.notes].filter(Boolean).join(" · ")}</button>}
    </div>
  );
}

export default function VoiceNote({ onAddFlaws, onAddDescription, disabled }: Props) {
  const [state, setState] = useState<"idle" | "recording" | "sending">("idle");
  const [result, setResult] = useState<{ text: string; fields: VoiceFields } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const supported = typeof window !== "undefined" && typeof window.MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

  async function start() {
    setError(null);
    setResult(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      chunks.current = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
      r.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks.current, { type: r.mimeType || "audio/webm" });
        if (blob.size < 1000) { setState("idle"); setError("Too short — hold the button while you talk."); return; }
        setState("sending");
        try {
          const fd = new FormData();
          fd.append("audio", blob, "note");
          const res = await fetch("/api/ai/voice-note", { method: "POST", body: fd });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Couldn't transcribe");
          setResult({ text: data.text, fields: data.fields });
        } catch (e) {
          setError((e as Error).message);
        } finally {
          setState("idle");
        }
      };
      rec.current = r;
      r.start();
      setState("recording");
    } catch {
      setError("Microphone blocked — allow it for Listflow in the browser settings.");
    }
  }
  function stop() {
    if (rec.current && rec.current.state === "recording") rec.current.stop();
  }

  if (!supported) return null;
  return (
    <div className="mt-2" data-testid="voice-note">
      <button
        type="button"
        className="btn text-xs py-1.5 px-2.5 select-none"
        disabled={disabled || state === "sending"}
        onPointerDown={(e) => { e.preventDefault(); void start(); }}
        onPointerUp={stop}
        onPointerLeave={stop}
        aria-label="Hold to record a voice note"
        style={state === "recording" ? { background: "var(--danger)", color: "#fff" } : undefined}
      >
        {state === "sending" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mic className="w-3.5 h-3.5" />}
        {state === "recording" ? "Listening… release to finish" : state === "sending" ? "Writing it down…" : "Hold to talk (measurements, flaws)"}
      </button>
      {error && <p className="text-xs mt-1" style={{ color: "var(--danger)" }}>{error}</p>}
      {result && <VoiceResult text={result.text} fields={result.fields} onAddFlaws={onAddFlaws} onAddDescription={onAddDescription} />}
    </div>
  );
}
