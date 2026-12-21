import type { SoundName } from "../shared/types.ts";
import { cloudSpeak, cloudTts, stopCloudSpeech } from "./voice.ts";

let ctx: AudioContext | null = null;
let effectsVolume = 0.7;
let voiceVolume = 1;
let effectsEnabled = true;

export function unlockAudio(): void {
  if (!ctx) ctx = new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}

export function setVolumes(next: { effects?: number; voice?: number; effectsEnabled?: boolean }): void {
  if (next.effects != null) effectsVolume = next.effects;
  if (next.voice != null) voiceVolume = next.voice;
  if (next.effectsEnabled != null) effectsEnabled = next.effectsEnabled;
}

export function getVoiceVolume(): number {
  return voiceVolume;
}

function tone(frequency: number, duration: number, type: OscillatorType, gainValue: number, delay = 0): void {
  if (!ctx || !effectsEnabled) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = frequency;
  gain.gain.value = 0;
  osc.connect(gain);
  gain.connect(ctx.destination);
  const start = ctx.currentTime + delay;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(gainValue * effectsVolume, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function playSound(name: SoundName): void {
  if (!ctx) return;
  switch (name) {
    case "tick":
      tone(420, 0.05, "square", 0.04);
      break;
    case "beep":
      tone(880, 0.08, "triangle", 0.06);
      break;
    case "buzzer":
      tone(140, 0.28, "sawtooth", 0.05);
      break;
    case "approved":
      tone(660, 0.12, "triangle", 0.07);
      tone(990, 0.18, "sine", 0.05, 0.1);
      break;
    case "rejected":
      tone(320, 0.16, "triangle", 0.06);
      tone(220, 0.22, "triangle", 0.05, 0.14);
      break;
    case "star":
      tone(784, 0.1, "sine", 0.05);
      tone(988, 0.1, "sine", 0.05, 0.08);
      tone(1318, 0.16, "sine", 0.05, 0.16);
      break;
    case "theme":
      tone(392, 0.12, "triangle", 0.05);
      tone(523, 0.16, "triangle", 0.05, 0.1);
      break;
    case "broken":
      tone(180, 0.4, "sawtooth", 0.04);
      break;
    case "record":
      tone(523, 0.12, "square", 0.04);
      tone(659, 0.12, "square", 0.04, 0.12);
      tone(784, 0.2, "square", 0.05, 0.24);
      break;
    default: {
      const exhaustive: never = name;
      return exhaustive;
    }
  }
}

export async function speak(text: string): Promise<void> {
  if (cloudTts() && (await cloudSpeak(text, voiceVolume))) return;
  return browserSpeak(text);
}

function browserSpeak(text: string): Promise<void> {
  return new Promise((resolve) => {
    if (!("speechSynthesis" in window)) {
      resolve();
      return;
    }
    // Voices load late in some browsers (the car's among them): speak anyway, in Swedish if there is
    // a Swedish voice, otherwise with the default voice told the text is Swedish.
    const voices = window.speechSynthesis.getVoices();
    const swedish = voices.find((voice) => voice.lang.toLowerCase().startsWith("sv"));
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    if (swedish) utterance.voice = swedish;
    utterance.lang = swedish?.lang ?? "sv-SE";
    utterance.volume = voiceVolume;
    const done = () => {
      window.clearTimeout(guard);
      resolve();
    };
    // Never let a silent engine hold the game up.
    const guard = window.setTimeout(done, 1500 + text.length * 90);
    utterance.onend = done;
    utterance.onerror = done;
    window.speechSynthesis.speak(utterance);
  });
}

export function cancelSpeech(): void {
  stopCloudSpeech();
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}
