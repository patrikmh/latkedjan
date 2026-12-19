// ElevenLabs proxy: the API key stays on the server, the car only talks to us.

const API = "https://api.elevenlabs.io/v1";

function key(): string | undefined {
  return process.env.ELEVENLABS_API_KEY || undefined;
}

export function voiceConfig() {
  const enabled = Boolean(key());
  return { tts: enabled, stt: enabled };
}

const ttsCache = new Map<string, Buffer>();
const TTS_CACHE_MAX = 200;

export async function synthesize(text: string): Promise<Buffer> {
  const apiKey = key();
  if (!apiKey) throw new Error("elevenlabs_disabled");
  const clean = text.trim().slice(0, 600);
  const cached = ttsCache.get(clean);
  if (cached) {
    // Refresh the entry so frequent phrases ("Din tur, …") stay cached.
    ttsCache.delete(clean);
    ttsCache.set(clean, cached);
    return cached;
  }

  const voiceId = process.env.ELEVENLABS_VOICE_ID || "JBFqnCBsd6RMkjVDRZzb";
  const model = process.env.ELEVENLABS_TTS_MODEL || "eleven_flash_v2_5";
  const body: Record<string, unknown> = { text: clean, model_id: model };
  // Flash and Turbo v2.5 accept a language code; multilingual v2 ignores or rejects it.
  if (/v2_5|v3/.test(model)) body.language_code = "sv";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      `${API}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_64`,
      {
        method: "POST",
        signal: controller.signal,
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`elevenlabs_tts ${response.status}: ${detail.slice(0, 200)}`);
    }
    const audio = Buffer.from(await response.arrayBuffer());
    ttsCache.set(clean, audio);
    if (ttsCache.size > TTS_CACHE_MAX) {
      const oldest = ttsCache.keys().next().value;
      if (oldest !== undefined) ttsCache.delete(oldest);
    }
    return audio;
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribe(audio: Buffer, mimeType: string): Promise<string> {
  const apiKey = key();
  if (!apiKey) throw new Error("elevenlabs_disabled");
  const form = new FormData();
  const extension = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
  form.append("file", new Blob([new Uint8Array(audio)], { type: mimeType }), `svar.${extension}`);
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2");
  // Swedish by default; song titles in English still come through. Set to "auto" to let Scribe detect.
  const language = process.env.ELEVENLABS_STT_LANGUAGE ?? "sv";
  if (language && language !== "auto") form.append("language_code", language);
  form.append("tag_audio_events", "false");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${API}/speech-to-text`, {
      method: "POST",
      signal: controller.signal,
      headers: { "xi-api-key": apiKey },
      body: form,
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`elevenlabs_stt ${response.status}: ${detail.slice(0, 200)}`);
    }
    const data = (await response.json()) as { text?: string };
    return (data.text ?? "").trim();
  } finally {
    clearTimeout(timer);
  }
}
