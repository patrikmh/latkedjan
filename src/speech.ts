import type { ListenMode } from "../shared/types.ts";
import { CloudSpeechInput, cloudStt } from "./voice.ts";

type RecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
};

interface SpeechRecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
    length: number;
    [index: number]: { transcript: string };
  }>;
}

export interface SpeechHandlers {
  onInterim: (text: string) => void;
  onFinal: (text: string, alternatives: string[]) => void;
  onSpeechStart: () => void;
  onError: (code: string) => void;
  onEnd: () => void;
}

function recognitionCtor(): (new () => RecognitionLike) | null {
  const scope = window as Window & {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function speechAvailable(): boolean {
  return cloudStt() || recognitionCtor() != null;
}

export function speechEngine(): "elevenlabs" | "browser" | "none" {
  if (cloudStt()) return "elevenlabs";
  return recognitionCtor() ? "browser" : "none";
}

export class WebSpeechInput {
  private recognition: RecognitionLike | null = null;
  private mode: ListenMode | null = null;
  private handlers: SpeechHandlers | null = null;
  private stopped = true;

  start(mode: ListenMode, handlers: SpeechHandlers): void {
    this.stop();
    const Ctor = recognitionCtor();
    if (!Ctor) {
      handlers.onError("unavailable");
      return;
    }
    this.mode = mode;
    this.handlers = handlers;
    this.stopped = false;
    const recognition = new Ctor();
    recognition.lang = "sv-SE";
    recognition.interimResults = true;
    recognition.maxAlternatives = 3;
    recognition.continuous = mode === "playing";
    recognition.onspeechstart = () => handlers.onSpeechStart();
    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const alternatives = Array.from({ length: result.length }, (_, index) => result[index].transcript);
        const text = alternatives[0] ?? "";
        if (!result.isFinal) interim += text;
        else handlers.onFinal(text, alternatives);
        if (mode === "playing" && /spelar/i.test(text)) handlers.onFinal(text, alternatives);
      }
      if (interim) handlers.onInterim(interim);
    };
    recognition.onerror = (event) => handlers.onError(event.error);
    recognition.onend = () => {
      if (!this.stopped && this.mode === "playing") {
        try {
          recognition.start();
          return;
        } catch {
          // Restart can fail if the browser is already starting again.
        }
      }
      handlers.onEnd();
    };
    this.recognition = recognition;
    recognition.start();
  }

  stop(): void {
    this.stopped = true;
    try {
      this.recognition?.abort();
    } catch {
      // The recognition session may already have ended.
    }
    this.recognition = null;
  }
}

/** Uses ElevenLabs when the server has a key, otherwise the browser's recognition. */
export class SpeechInput {
  private web = new WebSpeechInput();
  private cloud = new CloudSpeechInput();

  set onLevel(handler: ((level: number) => void) | null) {
    this.cloud.onLevel = handler;
  }

  start(mode: ListenMode, handlers: SpeechHandlers, maxMs?: number): void {
    this.stop();
    if (cloudStt()) this.cloud.start(mode, handlers, maxMs);
    else this.web.start(mode, handlers);
  }

  stop(): void {
    this.web.stop();
    this.cloud.stop();
  }
}
