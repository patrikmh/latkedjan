// ElevenLabs voice for the car: the browser records one utterance at a time,
// cut by silence, and the server transcribes it. Speech out is mp3 from /api/tts.
import type { ListenMode } from "../shared/types.ts";
import type { SpeechHandlers } from "./speech.ts";

let config = { tts: false, stt: false };
let loaded = false;

export async function loadVoiceConfig(): Promise<void> {
  try {
    const response = await fetch("/api/voice/config", { credentials: "include" });
    if (response.ok) config = (await response.json()) as typeof config;
  } catch {
    // Without the config the browser voice is used.
  }
  loaded = true;
}

export function cloudTts(): boolean {
  return loaded && config.tts;
}

export function cloudStt(): boolean {
  return loaded && config.stt && typeof MediaRecorder !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

/* ---------- Speech out ---------- */

const audioCache = new Map<string, string>();
let current: HTMLAudioElement | null = null;

export async function cloudSpeak(text: string, volume: number): Promise<boolean> {
  try {
    let url = audioCache.get(text);
    if (!url) {
      const response = await fetch("/api/tts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!response.ok) return false;
      url = URL.createObjectURL(await response.blob());
      audioCache.set(text, url);
    }
    stopCloudSpeech();
    const audio = new Audio(url);
    audio.volume = volume;
    current = audio;
    // If the browser refuses to play, say so, so the browser voice can take over.
    const played = await new Promise<boolean>((resolve) => {
      audio.onended = () => resolve(true);
      audio.onerror = () => resolve(false);
      audio.onpause = () => resolve(true);
      void audio.play().catch(() => resolve(false));
    });
    if (current === audio) current = null;
    return played;
  } catch {
    return false;
  }
}

export function stopCloudSpeech(): void {
  if (current) {
    current.pause();
    current = null;
  }
}

/* ---------- Speech in ---------- */

let sharedStream: MediaStream | null = null;

async function micStream(): Promise<MediaStream> {
  if (sharedStream && sharedStream.getAudioTracks().some((track) => track.readyState === "live")) return sharedStream;
  sharedStream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  return sharedStream;
}

function pickMime(): string {
  const options = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
  return options.find((type) => MediaRecorder.isTypeSupported?.(type)) ?? "";
}

const SPEECH_LEVEL = 0.035; // RMS above the cabin's road noise
const SILENCE_AFTER_MS = 1100;

export class CloudSpeechInput {
  private session = 0;
  private raf = 0;

  /** Level 0–1 of the microphone, for the meter in the answer button. */
  onLevel: ((level: number) => void) | null = null;

  start(mode: ListenMode, handlers: SpeechHandlers, maxMs = 12_000): void {
    this.stop();
    const session = ++this.session;
    void this.run(session, mode, handlers, maxMs);
  }

  private async run(session: number, mode: ListenMode, handlers: SpeechHandlers, maxMs: number): Promise<void> {
    let stream: MediaStream;
    try {
      stream = await micStream();
    } catch {
      handlers.onError("not-allowed");
      return;
    }
    // "playing" waits for the word "spelar" while music plays: short clips, a few at most.
    const clipMax = mode === "playing" ? 2500 : maxMs;
    const rounds = mode === "playing" ? 12 : 1;
    for (let round = 0; round < rounds && session === this.session; round += 1) {
      const clip = await this.recordUtterance(session, stream, handlers, clipMax, mode !== "playing");
      if (session !== this.session) return;
      if (!clip) {
        if (mode === "playing") continue;
        handlers.onError("no-speech");
        handlers.onEnd();
        return;
      }
      handlers.onInterim("…");
      const text = await this.upload(clip);
      if (session !== this.session) return;
      handlers.onInterim("");
      if (text === null) {
        handlers.onError("network");
        if (mode !== "playing") {
          handlers.onEnd();
          return;
        }
        continue;
      }
      if (!text) {
        if (mode === "playing") continue;
        handlers.onError("no-speech");
        handlers.onEnd();
        return;
      }
      handlers.onFinal(text, [text]);
      if (mode !== "playing" || /spelar/i.test(text)) break;
    }
    handlers.onEnd();
  }

  private recordUtterance(
    session: number,
    stream: MediaStream,
    handlers: SpeechHandlers,
    maxMs: number,
    reportStart: boolean,
  ): Promise<Blob | null> {
    return new Promise((resolve) => {
      const mime = pickMime();
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];

      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const samples = new Float32Array(analyser.fftSize);

      let heard = false;
      let lastLoud = 0;
      let finished = false;
      const started = performance.now();

      const finish = (keep: boolean) => {
        if (finished) return;
        finished = true;
        cancelAnimationFrame(this.raf);
        this.onLevel?.(0);
        const done = () => {
          void ctx.close().catch(() => undefined);
          if (!keep || !heard || session !== this.session) resolve(null);
          else resolve(new Blob(chunks, { type: recorder.mimeType || mime || "audio/webm" }));
        };
        if (recorder.state !== "inactive") {
          recorder.onstop = done;
          recorder.stop();
        } else {
          done();
        }
      };

      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.start(250);

      const tick = () => {
        if (session !== this.session) {
          finish(false);
          return;
        }
        analyser.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        const rms = Math.sqrt(sum / samples.length);
        this.onLevel?.(Math.min(1, rms / 0.2));
        const now = performance.now();
        if (rms > SPEECH_LEVEL) {
          if (!heard && reportStart) handlers.onSpeechStart();
          heard = true;
          lastLoud = now;
        }
        if (heard && now - lastLoud > SILENCE_AFTER_MS) return finish(true);
        if (now - started > maxMs) return finish(true);
        this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    });
  }

  private async upload(clip: Blob): Promise<string | null> {
    try {
      const response = await fetch("/api/stt", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": clip.type || "audio/webm" },
        body: clip,
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { text?: string };
      return (data.text ?? "").trim();
    } catch {
      return null;
    }
  }

  stop(): void {
    // The running recording notices the new session on its next frame,
    // stops its recorder and drops the clip.
    this.session += 1;
    this.onLevel?.(0);
  }
}
