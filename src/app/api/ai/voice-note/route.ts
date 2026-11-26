import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { checkAndConsumeAiUsage } from "@/lib/ai-usage";
import { MAX_AUDIO_BYTES, parseVoiceNote } from "@/lib/voice-notes";

export const runtime = "nodejs";
export const maxDuration = 30;

const MODEL = () => (process.env.OPENAI_TRANSCRIBE_MODEL && /^[a-z0-9.\-]{2,40}$/i.test(process.env.OPENAI_TRANSCRIBE_MODEL) ? process.env.OPENAI_TRANSCRIBE_MODEL : "whisper-1");

// POST multipart { audio } -> { text, fields } (transcript + measurements,
// flaws, era). Suggestions only; the editor shows them for the seller to add.
export async function POST(req: Request) {
  const auth = await requireUser();
  if (!auth.user) return auth.unauthorized;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "AI isn't configured on the server." }, { status: 503 });
  const form = await req.formData().catch(() => null);
  const audio = form?.get("audio");
  if (!(audio instanceof Blob) || audio.size === 0) return NextResponse.json({ error: "No recording." }, { status: 400 });
  if (audio.size > MAX_AUDIO_BYTES) return NextResponse.json({ error: "Recording is too long (keep it under ~2 minutes)." }, { status: 413 });
  if (!/^audio\//.test(audio.type || "audio/webm")) return NextResponse.json({ error: "That isn't an audio recording." }, { status: 400 });
  const usage = await checkAndConsumeAiUsage(auth.user.id, 1);
  if (!usage.allowed) return NextResponse.json({ error: usage.message }, { status: 429 });

  const out = new FormData();
  const ext = /mp4|m4a|aac/.test(audio.type) ? "m4a" : /ogg/.test(audio.type) ? "ogg" : /wav/.test(audio.type) ? "wav" : "webm";
  out.append("file", audio, `note.${ext}`);
  out.append("model", MODEL());
  out.append("language", "en");
  out.append("prompt", "Clothing reseller notes: pit to pit, length, sleeve, waist, inseam, inches, stain, hole, vintage, 1990s.");
  try {
    const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: out,
      signal: AbortSignal.timeout(25_000),
    });
    const data = (await res.json().catch(() => ({}))) as { text?: string; error?: { message?: string } };
    if (!res.ok) return NextResponse.json({ error: data.error?.message ?? `Transcription failed (${res.status}).` }, { status: 502 });
    const text = (data.text ?? "").slice(0, 2000);
    return NextResponse.json({ text, fields: parseVoiceNote(text) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message || "Transcription failed." }, { status: 502 });
  }
}
