import { useEffect, useMemo, useRef, useState } from "react";
import gameConfig from "../config/game.json";
import { initialState, reduce } from "../shared/engine.ts";
import type { Effect, GameConfig, GameEvent, GameState, SongRef } from "../shared/types.ts";
import { api } from "./api.ts";
import { cancelSpeech, playSound, setVolumes, speak, unlockAudio } from "./audio.ts";
import { ConfirmButton } from "./ConfirmButton.tsx";
import { SpeechInput, speechAvailable, speechEngine } from "./speech.ts";
import { loadVoiceConfig } from "./voice.ts";
import { splitTitleArtist } from "../shared/normalize.ts";
import { Spike } from "./Spike.tsx";
import {
  clearTrip,
  loadNames,
  loadSettings,
  loadStats,
  loadTrip,
  saveNames,
  saveSettings,
  saveStats,
  saveTrip,
  type Settings,
} from "./storage.ts";

const config = gameConfig as GameConfig;

interface AnswerResponse {
  status: "verdict" | "confirm" | "repeat" | "not_found";
  song?: SongRef;
  answerId?: string;
  candidate?: { title: string; artist: string };
  verdict?: { verdict: "approved" | "rejected"; reason: string; reason_short: string; star: boolean };
}

interface ThemeResponse {
  theme: string;
  definition: string;
  warning?: boolean;
  playable?: string;
}

function fallbackSong(text: string | undefined): SongRef {
  const { title, artist } = splitTitleArtist(text ?? "");
  return { title: title || "Okänd låt", artist: artist ?? "Okänd artist", lengthMs: null };
}

export function App() {
  if (window.location.pathname === "/spike") return <SpikeGate />;
  return <Game />;
}

function SpikeGate() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void api("/api/stats")
      .then(() => setReady(true))
      .catch(() => setReady(false));
  }, []);
  if (!ready) return <PinScreen onReady={() => setReady(true)} />;
  return <Spike />;
}

function PinScreen({ onReady }: { onReady: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const [opening, setOpening] = useState(false);
  async function submit() {
    if (!pin.trim()) {
      setError("Skriv PIN-koden först");
      setTries((count) => count + 1);
      return;
    }
    try {
      await api("/api/session", { method: "POST", body: JSON.stringify({ pin }) });
      setOpening(true);
      window.setTimeout(onReady, prefersReducedMotion() ? 0 : 650);
    } catch {
      setError("Fel PIN, försök igen");
      setPin("");
      setTries((count) => count + 1);
    }
  }
  return (
    <main className={`app menu pin-screen ${opening ? "opening" : ""}`}>
      <form
        key={tries}
        className={`stack panel narrow ${tries ? "shake" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <h1 className="logo">LÅTKEDJAN</h1>
        <p className="lead">Ange PIN för att öppna jukeboxen.</p>
        <input
          className="pin-input"
          value={pin}
          onChange={(event) => {
            setPin(event.target.value);
            if (error) setError("");
          }}
          inputMode="numeric"
          aria-label="PIN"
          autoComplete="off"
          autoFocus
          type="password"
        />
        {error ? <p className="stamp bad" role="alert">{error}</p> : null}
        <button className="big primary" type="submit">Öppna</button>
      </form>
    </main>
  );
}

function Hearts({ lives, max }: { lives: number; max: number }) {
  const previous = useRef(lives);
  const [breaking, setBreaking] = useState<number | null>(null);
  const [gained, setGained] = useState<number | null>(null);
  useEffect(() => {
    if (lives < previous.current) setBreaking(lives);
    if (lives > previous.current) setGained(lives - 1);
    previous.current = lives;
    const id = window.setTimeout(() => {
      setBreaking(null);
      setGained(null);
    }, 900);
    return () => window.clearTimeout(id);
  }, [lives]);
  return (
    <div className="hearts" aria-label={`${lives} liv kvar`}>
      {Array.from({ length: max }, (_, index) => (
        <svg
          key={index}
          className={`heart ${index < lives ? "" : "off"} ${breaking === index ? "breaking" : ""} ${gained === index ? "gained" : ""}`}
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path d="M12 21s-7.2-4.6-9.6-8.4C.2 9.2 2.1 4.8 6.3 4.8c2.1 0 3.6 1.2 4.5 2.6.9-1.4 2.4-2.6 4.5-2.6 4.2 0 6.1 4.4 3.9 7.8C19.2 16.4 12 21 12 21z" />
        </svg>
      ))}
    </div>
  );
}

function Tonearm({ lifted }: { lifted: boolean }) {
  return (
    <svg className={`tonearm ${lifted ? "lifted" : ""}`} viewBox="0 0 120 200" aria-hidden="true">
      <path d="M86 30 L40 148" fill="none" stroke="#8a6730" strokeWidth="12" strokeLinecap="round" />
      <path d="M86 30 L40 148" fill="none" stroke="#f6e7c4" strokeWidth="4" strokeLinecap="round" />
      <circle cx="86" cy="28" r="16" fill="#f0ddb0" stroke="#6d5224" strokeWidth="3" />
      <circle cx="86" cy="28" r="5" fill="#2a1c0c" />
      <g transform="translate(40 148) rotate(32)">
        <rect x="-18" y="-9" width="36" height="18" rx="3" fill="#d7b56a" stroke="#6d5224" strokeWidth="2" />
        <circle cx="0" cy="16" r="3.2" fill="#1a1208" />
      </g>
    </svg>
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Counts up to the value, so the summary tallies like a jukebox counter. */
function CountUp({ value, delay = 0 }: { value: number; delay?: number }) {
  const [shown, setShown] = useState(prefersReducedMotion() ? value : 0);
  useEffect(() => {
    if (prefersReducedMotion() || value === 0) {
      setShown(value);
      return;
    }
    let raf = 0;
    const startAt = performance.now() + delay;
    const duration = Math.min(1200, 260 + value * 120);
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - startAt) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(eased * value));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, delay]);
  return <>{shown}</>;
}

/** Shown while the first request wakes the server, instead of flashing the PIN screen. */
function BootScreen() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 2500);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <main className="app menu boot">
      <div className="boot-deck" aria-hidden="true">
        <div className="vinyl"><div className="label" /></div>
      </div>
      <p className="lead boot-text" role="status">
        {slow ? "Jukeboxen värms upp. Första starten kan ta en halv minut." : "Startar jukeboxen…"}
      </p>
    </main>
  );
}

/** Keeps the car's screen awake while a trip is running, where the browser allows it. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const request = () => {
      void (navigator as Navigator & { wakeLock: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } })
        .wakeLock.request("screen")
        .then((sentinel) => {
          if (cancelled) void sentinel.release();
          else lock = sentinel;
        })
        .catch(() => undefined);
    };
    request();
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

/** Eighth notes that fly out when a song is approved. */
function NoteBurst({ star }: { star: boolean }) {
  const notes = ["♪", "♫", "♪", "♬", "♩", "♫", "♪", "♬"];
  return (
    <div className="burst" aria-hidden="true">
      {notes.map((note, index) => (
        <span
          key={index}
          style={{
            ["--a" as string]: `${index * 45 + 12}deg`,
            ["--d" as string]: `${90 + (index % 3) * 34}px`,
            ["--delay" as string]: `${index * 28}ms`,
          }}
        >
          {star && index % 2 === 0 ? "★" : note}
        </span>
      ))}
    </div>
  );
}

/** The chain itself: every approved song is a small record that rolls in. */
function ChainStrip({ songs }: { songs: SongRef[] }) {
  if (!songs.length) return <span className="chain-empty">Kedjan är tom. Första låten startar den.</span>;
  const visible = songs.slice(-8);
  const offset = songs.length - visible.length;
  return (
    <ol className="chain-strip" aria-label={`Kedjan: ${songs.length} ${songs.length === 1 ? "låt" : "låtar"}`}>
      {offset > 0 ? <li className="chain-more">+{offset}</li> : null}
      {visible.map((song, index) => (
        <li key={`${offset + index}-${song.title}`} className="chain-link" title={`${song.title} – ${song.artist}`}>
          <span className="chain-disc" aria-hidden="true" />
          <span className="chain-text">
            <b>{song.title}</b>
            <small>{song.artist}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

function countLabel(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function turnLabel(phase: GameState["phase"]): string {
  switch (phase) {
    case "judging":
      return "Domaren funderar";
    case "listening":
      return "Lyssnar";
    case "waiting_playing":
      return "Spela låten";
    case "confirming":
      return "Bekräfta";
    case "paused":
      return "Paus";
    case "theme_reveal":
      return "Nytt tema";
    case "turn":
    case "start":
    case "theme":
    case "chain_broken":
    case "summary":
      return "Din tur";
    default: {
      const exhaustive: never = phase;
      return exhaustive;
    }
  }
}

function ThemeSign({ name, reveal }: { name: string; reveal: boolean }) {
  const [lit, setLit] = useState(reveal ? 0 : name.length);
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!reveal || reduce) {
      setLit(name.length);
      return;
    }
    setLit(0);
    const id = window.setInterval(() => {
      setLit((count) => {
        if (count >= name.length) {
          window.clearInterval(id);
          return count;
        }
        return count + 1;
      });
    }, 70);
    return () => window.clearInterval(id);
  }, [name, reveal]);
  let cursor = 0;
  return (
    <p className="theme-name" aria-label={name}>
      {name.split(/(\s+)/).map((part, partIndex) => {
        const start = cursor;
        cursor += part.length;
        if (/^\s+$/.test(part)) return <span key={`space-${partIndex}`}>{"\u00a0"}</span>;
        return (
          <span key={`word-${partIndex}`} className="word">
            {[...part].map((letter, letterIndex) => (
              <span key={`${letter}-${letterIndex}`} className={`glyph ${start + letterIndex < lit ? "on" : ""}`}>
                {letter}
              </span>
            ))}
          </span>
        );
      })}
    </p>
  );
}

function Game() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [names, setNames] = useState<[string, string]>(loadNames);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [state, setState] = useState<GameState>(() => initialState(loadStats()?.record ?? null));
  const [interim, setInterim] = useState("");
  const [typed, setTyped] = useState("");
  const [themeDraft, setThemeDraft] = useState("");
  const [themeWarning, setThemeWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const stateRef = useRef(state);
  const speechRef = useRef(new SpeechInput());
  const confirmRef = useRef<{ answerId: string; candidate: { title: string; artist: string } } | null>(null);
  const judgeTimer = useRef<number | null>(null);

  stateRef.current = state;

  useWakeLock(state.phase !== "start" && state.phase !== "summary");

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(id);
  }, [notice]);

  useEffect(() => {
    setVolumes({ effects: settings.effectsVolume, voice: settings.voiceVolume, effectsEnabled: settings.effectsEnabled });
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    void api("/api/stats")
      .then(() => setAuthed(true))
      .catch(() => setAuthed(false));
  }, []);

  useEffect(() => {
    if (!authed) return;
    void loadVoiceConfig().then(() => setVoiceReady(true));
    speechRef.current.onLevel = (level) => document.documentElement.style.setProperty("--mic", level.toFixed(3));
  }, [authed]);

  useEffect(() => {
    const saved = loadTrip();
    if (saved && saved.phase !== "start" && saved.phase !== "summary") {
      const restored = reduce(initialState(), { type: "RESTORE", state: saved, now: Date.now() }, config).state;
      setState(restored);
    }
  }, []);

  useEffect(() => {
    if (state.phase !== "start") saveTrip(state);
    if (state.phase === "summary" || state.phase === "start") {
      if (state.phase === "summary") clearTrip();
    }
  }, [state]);

  useEffect(() => {
    const id = window.setInterval(() => dispatch({ type: "TICK", now: Date.now() }), 250);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (state.phase === "start" || state.phase === "summary") return;
    const id = window.setInterval(() => {
      void fetch("/api/health");
    }, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [state.phase]);

  function dispatch(event: GameEvent) {
    const result = reduce(stateRef.current, event, config);
    stateRef.current = result.state;
    setState(result.state);
    void runEffects(result.effects);
  }

  async function runEffects(effects: Effect[]) {
    for (const effect of effects) {
      switch (effect.type) {
        case "sound":
          if (stateRef.current.phase !== "listening") playSound(effect.name);
          break;
        case "speak":
          speechRef.current.stop();
          await speak(effect.text);
          if (stateRef.current.phase === "waiting_playing") startListening("playing");
          if (stateRef.current.phase === "confirming") startListening("confirm");
          if (stateRef.current.phase === "theme_reveal") {
            window.setTimeout(() => dispatch({ type: "REVEAL_DONE", now: Date.now() }), config.THEME_REVEAL_DELAY_S * 1000);
          }
          break;
        case "listen":
          startListening(effect.mode);
          break;
        case "stopListen":
          speechRef.current.stop();
          setInterim("");
          break;
        case "log":
          console.info(effect.message);
          break;
        default: {
          const exhaustive: never = effect;
          return exhaustive;
        }
      }
    }
  }

  function startListening(mode: "answer" | "playing" | "confirm" | "theme") {
    if (!speechAvailable()) return;
    speechRef.current.start(mode, {
      onInterim: setInterim,
      onSpeechStart: () => dispatch({ type: "SPEECH_STARTED", now: Date.now() }),
      onError: (code) => {
        if (code === "not-allowed" || code === "service-not-allowed") {
          setNotice("Mikrofonen är blockerad. Tillåt den i webbläsaren eller skriv låten.");
        } else if (code === "network") {
          setNotice("Rösttjänsten svarade inte. Försök igen eller skriv låten.");
        } else if (mode === "answer" && code === "no-speech") {
          setNotice("Jag hörde inget. Tryck Svara och säg låten igen.");
        }
        if (mode === "answer") dispatch({ type: "SPEECH_FAILED", now: Date.now() });
      },
      onEnd: () => undefined,
      onFinal: (text, alternatives) => {
        setInterim("");
        if (mode === "playing" && /spelar/i.test(text)) {
          dispatch({ type: "PLAYING", now: Date.now() });
          return;
        }
        if (mode === "confirm") {
          if (/^\s*nej\b/i.test(text)) void confirmAnswer(false);
          else void confirmAnswer(true);
          return;
        }
        if (mode === "theme") {
          setThemeDraft(text);
          void submitCustomTheme(text);
          return;
        }
        void submitAnswer(alternatives.length ? alternatives : [text]);
      },
    }, config.ANSWER_LISTEN_S * 1000);
    if (mode === "answer" || mode === "theme") {
      window.setTimeout(() => {
        if (stateRef.current.phase === "listening" || mode === "theme") speechRef.current.stop();
      }, config.ANSWER_LISTEN_S * 1000);
    }
    if (mode === "confirm") {
      window.setTimeout(() => {
        if (stateRef.current.phase === "confirming") void confirmAnswer(true);
      }, config.CONFIRM_SILENCE_S * 1000);
    }
  }

  async function submitAnswer(alternatives: string[]) {
    const current = stateRef.current;
    if (!current.theme || busy) return;
    setBusy(true);
    dispatch({ type: "JUDGE_BEGIN", now: Date.now() });
    const started = Date.now();
    judgeTimer.current = window.setTimeout(() => {
      const song = fallbackSong(alternatives[0]);
      dispatch({ type: "JUDGE_TIMEOUT", song, now: Date.now() });
    }, config.JUDGE_PAUSE_MAX_S * 1000);
    try {
      const result = await api<AnswerResponse>("/api/answer", {
        method: "POST",
        body: JSON.stringify({
          alternatives,
          theme: current.theme.name,
          definition: current.theme.definition,
          chain: current.chainSongs,
        }),
      });
      if (judgeTimer.current) window.clearTimeout(judgeTimer.current);
      if (Date.now() - started > config.JUDGE_PAUSE_MAX_S * 1000) return;
      applyAnswer(result);
    } catch {
      if (judgeTimer.current) window.clearTimeout(judgeTimer.current);
      dispatch({
        type: "JUDGE_TIMEOUT",
        song: fallbackSong(alternatives[0]),
        now: Date.now(),
      });
    } finally {
      setBusy(false);
    }
  }

  function applyAnswer(result: AnswerResponse) {
    if (result.status === "not_found") {
      dispatch({ type: "NOT_FOUND", now: Date.now() });
      return;
    }
    if (result.status === "repeat" && result.song) {
      dispatch({ type: "REPEAT", song: result.song, now: Date.now() });
      return;
    }
    if (result.status === "confirm" && result.answerId && result.candidate) {
      confirmRef.current = { answerId: result.answerId, candidate: result.candidate };
      dispatch({
        type: "CONFIRM",
        prompt: `Menar du ${result.candidate.title} med ${result.candidate.artist}?`,
        now: Date.now(),
      });
      return;
    }
    if (result.status === "verdict" && result.song && result.verdict) {
      dispatch({
        type: "VERDICT",
        song: result.song,
        approved: result.verdict.verdict === "approved",
        star: result.verdict.star,
        reason: result.verdict.reason_short || result.verdict.reason,
        now: Date.now(),
      });
    }
  }

  async function confirmAnswer(accept: boolean) {
    const pending = confirmRef.current;
    if (!pending) return;
    dispatch({ type: accept ? "CONFIRM_YES" : "CONFIRM_NO", now: Date.now(), moreCandidates: !accept });
    const result = await api<AnswerResponse>(`/api/answer/${pending.answerId}/confirm`, {
      method: "POST",
      body: JSON.stringify({ accept }),
    });
    if (!accept && result.status === "confirm" && result.candidate && result.answerId) {
      confirmRef.current = { answerId: result.answerId, candidate: result.candidate };
      dispatch({
        type: "CONFIRM",
        prompt: `Menar du ${result.candidate.title} med ${result.candidate.artist}?`,
        now: Date.now(),
      });
      return;
    }
    confirmRef.current = null;
    applyAnswer(result);
  }

  async function startTrip() {
    unlockAudio();
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      // The permission screen explains the microphone; the trip can still start.
    }
    saveNames(names);
    const stats = loadStats();
    dispatch({ type: "START_TRIP", players: names, now: Date.now(), record: stats?.record ?? state.record });
  }

  async function chooseRandomTheme() {
    setBusy(true);
    try {
      const theme = await api<ThemeResponse>("/api/theme/random", {
        method: "POST",
        body: JSON.stringify({ difficulty: settings.difficulty }),
      });
      dispatch({
        type: "THEME_READY",
        theme: { name: theme.theme, definition: theme.definition },
        now: Date.now(),
      });
    } finally {
      setBusy(false);
    }
  }

  async function submitCustomTheme(theme: string) {
    const checked = await api<ThemeResponse>("/api/theme/validate", {
      method: "POST",
      body: JSON.stringify({ theme }),
    });
    if (checked.warning) {
      setThemeWarning(theme);
      return;
    }
    dispatch({
      type: "THEME_READY",
      theme: { name: theme, definition: checked.definition },
      now: Date.now(),
    });
  }

  async function finishTrip() {
    dispatch({ type: "ARRIVED", now: Date.now() });
    const summary = stateRef.current;
    const payload = {
      names: summary.players,
      record: summary.record,
      players: summary.tripStats.map((stats, index) => ({ name: summary.players[index], ...stats })) as [
        { name: string; approved: number; rejected: number; timeouts: number; repeats: number; stars: number },
        { name: string; approved: number; rejected: number; timeouts: number; repeats: number; stars: number },
      ],
    };
    const previous = loadStats();
    saveStats({
      record: summary.record,
      players: payload.players.map((player, index) => ({
        ...player,
        approved: player.approved + (previous?.players[index]?.approved ?? 0),
        rejected: player.rejected + (previous?.players[index]?.rejected ?? 0),
        timeouts: player.timeouts + (previous?.players[index]?.timeouts ?? 0),
        repeats: player.repeats + (previous?.players[index]?.repeats ?? 0),
        stars: player.stars + (previous?.players[index]?.stars ?? 0),
      })) as typeof payload.players,
    });
    try {
      await api("/api/stats/trip", { method: "POST", body: JSON.stringify(payload) });
    } catch {
      // Free hosting can lose the server copy; the browser copy remains.
    }
  }

  const playerColor = state.currentPlayer === 0 ? "var(--player-a)" : "var(--player-b)";
  const seconds = Math.ceil(state.clockRemainingMs / 1000);
  const warn = state.clockRemainingMs <= config.COUNTDOWN_WARN_S * 1000 && state.clockRunning;
  const clockRatio = state.clockDurationMs > 0 ? Math.max(0, Math.min(1, state.clockRemainingMs / state.clockDurationMs)) : 1;
  const [flash, setFlash] = useState<"ok" | "bad" | null>(null);
  const [flashId, setFlashId] = useState(0);
  const [rolling, setRolling] = useState(false);
  const previousChain = useRef(state.chainLength);

  const verdictKey = state.lastVerdict
    ? `${state.verdictShownAt ?? ""}:${state.lastVerdict.approved}:${state.lastVerdict.title}:${state.lastVerdict.artist}`
    : "";

  useEffect(() => {
    if (!verdictKey || !state.lastVerdict) return;
    setFlash(state.lastVerdict.approved ? "ok" : "bad");
    setFlashId((id) => id + 1);
    const id = window.setTimeout(() => setFlash(null), 1400);
    return () => window.clearTimeout(id);
  }, [verdictKey]);

  useEffect(() => {
    if (state.chainLength > previousChain.current) {
      setRolling(true);
      const id = window.setTimeout(() => setRolling(false), 700);
      previousChain.current = state.chainLength;
      return () => window.clearTimeout(id);
    }
    previousChain.current = state.chainLength;
  }, [state.chainLength]);

  const screen = useMemo(() => state.phase, [state.phase]);

  if (authed === null) return <BootScreen />;
  if (!authed) return <PinScreen onReady={() => setAuthed(true)} />;

  if (showSettings) {
    return (
      <main className="app menu">
        <section className="panel stack settings narrow enter">
          <h1 className="logo">LÅTKEDJAN</h1>
          <label>Effektvolym <input type="range" min={0} max={1} step={0.05} value={settings.effectsVolume} onChange={(event) => setSettings({ ...settings, effectsVolume: Number(event.target.value) })} /></label>
          <label>Röstvolym <input type="range" min={0} max={1} step={0.05} value={settings.voiceVolume} onChange={(event) => setSettings({ ...settings, voiceVolume: Number(event.target.value) })} /></label>
          <label className="check"><input type="checkbox" checked={settings.effectsEnabled} onChange={(event) => setSettings({ ...settings, effectsEnabled: event.target.checked })} /> Ljudeffekter</label>
          <label>Svårighet
            <select value={settings.difficulty} onChange={(event) => setSettings({ ...settings, difficulty: event.target.value as Settings["difficulty"] })}>
              <option value="latt">Lätt</option>
              <option value="medel">Medel</option>
              <option value="svar">Svår</option>
              <option value="blandat">Blandat</option>
            </select>
          </label>
          <p className="muted">
            Röst: {voiceReady && speechEngine() === "elevenlabs" ? "ElevenLabs" : speechEngine() === "browser" ? "webbläsarens röst" : "ingen taligenkänning, skriv låtarna"}
          </p>
          <button className="big" onClick={() => { unlockAudio(); void speak("Hej! Så här låter domaren i Låtkedjan."); }}>
            Testa rösten
          </button>
          <button className="big primary" onClick={() => setShowSettings(false)}>Klar</button>
        </section>
      </main>
    );
  }

  if (screen === "start") {
    return (
      <main className="app menu">
        <section className="panel stack narrow enter">
          <h1 className="logo ignite">LÅTKEDJAN</h1>
          <p className="lead">Två spelare, ett tema, fem liv. Föraren spelar med rösten.</p>
          <details className="howto">
            <summary>Så spelar ni</summary>
            <ol>
              <li>Slumpa ett tema eller hitta på ett eget.</li>
              <li>Tryck Svara och säg en låt som passar temat innan tiden tar slut.</li>
              <li>Be bilen spela låten och säg ”spelar” när den har börjat.</li>
              <li>Fel låt, upprepning eller slut på tid kostar ett liv. En stilstjärna ger ett tillbaka.</li>
            </ol>
          </details>
          <div className="players">
            <label className="player-slot" style={{ ["--slot" as string]: "var(--player-a)" }}>
              <span>Spelare 1</span>
              <input value={names[0]} onChange={(event) => setNames([event.target.value, names[1]])} aria-label="Spelare 1" />
            </label>
            <label className="player-slot" style={{ ["--slot" as string]: "var(--player-b)" }}>
              <span>Spelare 2</span>
              <input value={names[1]} onChange={(event) => setNames([names[0], event.target.value])} aria-label="Spelare 2" />
            </label>
          </div>
          <p className="muted record-line">
            {state.record ? (
              <>Rekord <strong>{state.record.length}</strong> låtar i kedjan, temat {state.record.theme}</>
            ) : (
              "Inget rekord ännu. Sätt det första."
            )}
          </p>
          <div className="row">
            <button className="big primary" onClick={() => void startTrip()}>Starta resa</button>
            <button className="big" onClick={() => setShowSettings(true)}>Inställningar</button>
          </div>
        </section>
      </main>
    );
  }

  if (screen === "theme" || screen === "chain_broken") {
    return (
      <main className="app menu">
        <section className="panel stack narrow enter">
          <p className="brand">LÅTKEDJAN</p>
          <p className="lead">{screen === "chain_broken" ? state.caption : "Nytt tema"}</p>
          {state.newRecord ? <p className="stamp ok slam">NYTT REKORD</p> : null}
          <div className="diff">
            {(["latt", "medel", "svar", "blandat"] as const).map((level) => (
              <button key={level} className={`big ${settings.difficulty === level ? "on" : ""}`} onClick={() => setSettings({ ...settings, difficulty: level })}>
                {level === "latt" ? "Lätt" : level === "medel" ? "Medel" : level === "svar" ? "Svår" : "Blandat"}
              </button>
            ))}
          </div>
          <button className={`big primary ${busy ? "shuffling" : ""}`} disabled={busy} onClick={() => void chooseRandomTheme()}>
            <span className="dice" aria-hidden="true">⚄</span> {busy ? "Slumpar tema…" : "Slumpa tema"}
          </button>
          <form
            className="theme-custom"
            onSubmit={(event) => {
              event.preventDefault();
              if (themeDraft.trim()) void submitCustomTheme(themeDraft.trim());
            }}
          >
            <input value={themeDraft} onChange={(event) => setThemeDraft(event.target.value)} placeholder="Skriv ett eget tema" aria-label="Eget tema" />
            <button className="big" type="submit" disabled={!themeDraft.trim()}>Använd</button>
            <button className="big" type="button" onClick={() => startListening("theme")}>Säg temat</button>
          </form>
          {themeWarning ? (
            <div className="stack">
              <p className="caption">Det temat kan vara för smalt. Köra ändå?</p>
              <div className="row">
                <button className="big" onClick={() => {
                  dispatch({ type: "THEME_READY", theme: { name: themeWarning, definition: `Låtar som passar temat ${themeWarning}.` }, now: Date.now() });
                  setThemeWarning(null);
                }}>Ja</button>
                <button className="big" onClick={() => setThemeWarning(null)}>Nej</button>
              </div>
            </div>
          ) : null}
          {screen === "chain_broken" ? <button className="big primary" onClick={() => dispatch({ type: "NEW_CHAIN", now: Date.now() })}>Ny kedja</button> : null}
          <ConfirmButton className="big" confirmLabel="Tryck igen för att avsluta" onConfirm={() => void finishTrip()}>
            Vi är framme
          </ConfirmButton>
        </section>
      </main>
    );
  }

  if (screen === "summary") {
    return (
      <main className="app menu">
        <section className="panel stack narrow enter">
          <h1 className="logo ignite">LÅTKEDJAN</h1>
          <p className="lead">{state.caption}</p>
          {state.newRecord ? <p className="stamp ok slam">NYTT REKORD</p> : null}
          <p className="muted">Kedjor: {state.chainsThisTrip}. Längsta kedja: {state.longestChainThisTrip}.</p>
          <div className="summary-grid">
            {state.players.map((name, index) => {
              const stats = state.tripStats[index];
              return (
                <article
                  key={name}
                  className="summary-card"
                  style={{ ["--slot" as string]: index === 0 ? "var(--player-a)" : "var(--player-b)", ["--i" as string]: String(index) }}
                >
                  <h2>{name}</h2>
                  <p className="stat-line"><strong><CountUp value={stats.approved} delay={300 + index * 200} /></strong> {stats.approved === 1 ? "godkänd" : "godkända"}</p>
                  <p className="stat-line"><strong><CountUp value={stats.rejected} delay={450 + index * 200} /></strong> {stats.rejected === 1 ? "underkänd" : "underkända"}</p>
                  <p className="stat-line"><strong><CountUp value={stats.stars} delay={600 + index * 200} /></strong> {stats.stars === 1 ? "stjärna" : "stjärnor"}</p>
                  <p className="stat-small">{countLabel(stats.timeouts, "gång tiden tog slut", "gånger tiden tog slut")}, {countLabel(stats.repeats, "upprepning", "upprepningar")}</p>
                </article>
              );
            })}
          </div>
          {state.tripSongs?.length ? (
            <section className="trip-list" aria-label="Resans låtar">
              <h2>Resans låtar</h2>
              <ol>
                {state.tripSongs.map((song, index) => (
                  <li key={`${index}-${song.title}`} style={{ ["--i" as string]: String(index) }}>
                    <b>{song.title}</b> <span>{song.artist}</span>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          <button className="big primary" onClick={() => setState(initialState(state.record))}>Ny resa</button>
        </section>
      </main>
    );
  }

  const spinning = state.phase === "turn" || state.phase === "listening" || state.phase === "waiting_playing" || state.phase === "theme_reveal";
  const urgent = state.clockRunning && seconds <= config.COUNTDOWN_BEEP_S;
  const paused = state.phase === "paused";

  return (
    <main
      className={`app game phase-${state.phase} ${paused ? "paused" : ""} ${flash === "bad" ? "jolt" : ""}`}
      style={{ ["--player" as string]: playerColor, ["--clock" as string]: String(clockRatio) }}
    >
      <header className={`sign ${flash === "ok" ? "lit-ok" : ""} ${flash === "bad" ? "lit-bad" : ""}`}>
        <div>
          <p className="brand">LÅTKEDJAN</p>
          <ThemeSign name={state.theme?.name ?? "Låtkedjan"} reveal={state.phase === "theme_reveal"} />
          <p className="definition">{state.theme?.definition}</p>
        </div>
        <div className="scoreboard">
          <div className="meter lives">
            <span>Liv</span>
            <Hearts lives={state.lives} max={config.MAX_LIVES} />
          </div>
          <div className={`meter stars ${flash === "ok" && state.lastVerdict?.star ? "twinkle" : ""}`}>
            <span>Stjärnor</span>
            <strong key={state.starsEarned}>★ {state.starsEarned}</strong>
          </div>
          <div className={`meter chain-window ${rolling ? "roll" : ""}`}>
            <span>Kedja</span>
            <strong key={state.chainLength}>{String(state.chainLength).padStart(2, "0")}</strong>
            {rolling ? <em className="plus-one" aria-hidden="true">+1</em> : null}
          </div>
          <div className="meter">
            <span>Rekord</span>
            <strong>{String(state.record?.length ?? 0).padStart(2, "0")}</strong>
          </div>
        </div>
      </header>
      <section className="stage">
        <div className="vinyl-wrap">
          <div className="deck">
            <svg className={`ring ${warn ? "warn" : ""} ${urgent ? "urgent" : ""}`} viewBox="0 0 100 100" aria-hidden="true">
              <circle className="ring-track" cx="50" cy="50" r="47" />
              <circle className="ring-fill" cx="50" cy="50" r="47" pathLength="100" style={{ strokeDashoffset: 100 - clockRatio * 100 }} />
            </svg>
            <div className={`vinyl ${spinning ? "" : "still"} ${warn ? "fast" : ""} ${state.phase === "chain_broken" ? "brake" : ""}`}>
              <div className={`label ${urgent ? "beat" : ""}`} key={urgent ? seconds : "label"}>
                {state.phase === "judging" ? (
                  <span className="dots" aria-label="Domaren funderar"><i /><i /><i /></span>
                ) : (
                  seconds
                )}
              </div>
            </div>
            <Tonearm lifted={state.phase === "judging" || state.phase === "paused"} />
          </div>
        </div>
        <div className="center">
          <div className="turn-head">
            <div>
              <p className="turn-label">{turnLabel(state.phase)}</p>
              <p className="player-name" key={state.currentPlayer}>{state.players[state.currentPlayer]}</p>
            </div>
            <div className={`mini-clock ${warn ? "warn" : ""}`} aria-hidden="true">
              {state.phase === "judging" ? <span className="dots"><i /><i /><i /></span> : seconds}
            </div>
          </div>
          {state.lastVerdict && state.verdictVisible ? (
            <p key={flashId} className={`stamp slam ${state.lastVerdict.approved ? "ok" : "bad"}`}>
              {state.lastVerdict.approved ? "GODKÄNT" : "UNDERKÄNT"}
              {state.lastVerdict.star ? " ★" : ""}
            </p>
          ) : null}
          {flash === "ok" ? <NoteBurst key={flashId} star={Boolean(state.lastVerdict?.star)} /> : null}
          {state.caption && state.caption !== turnLabel(state.phase) && state.caption !== `Din tur, ${state.players[state.currentPlayer]}.` && state.caption !== "Domaren funderar" && state.caption !== "Lyssnar…" ? (
            <p className="caption">{state.caption}</p>
          ) : null}
          <p className="live">{interim}</p>
          {notice ? (
            <p className="notice" role="status" key={notice}>
              {notice}
            </p>
          ) : null}
          {state.phase === "turn" && state.overrulable ? (
            <button className="overrule" onClick={() => dispatch({ type: "OVERRULE", now: Date.now() })}>
              Domaren hade fel – godkänn {state.overrulable.song.title}
            </button>
          ) : null}
          {!speechAvailable() || state.phase === "listening" || state.phase === "turn" ? (
            <form
              className="answer-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!typed.trim()) return;
                if (state.phase === "turn") dispatch({ type: "ANSWER", now: Date.now() });
                void submitAnswer([typed.trim()]);
                setTyped("");
              }}
            >
              <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Skriv låten" aria-label="Skriv låten om rösten inte hörs" />
              <button className="big" type="submit" disabled={!typed.trim() || busy}>Skicka</button>
            </form>
          ) : null}
          {state.phase === "confirming" ? (
            <div className="row">
              <button className="big" onClick={() => void confirmAnswer(true)}>Ja</button>
              <button className="big" onClick={() => void confirmAnswer(false)}>Nej</button>
            </div>
          ) : null}
        </div>
        <aside className="rail">
          <button
            className={`primary ${state.phase === "listening" ? "listening" : ""}`}
            disabled={state.phase !== "turn" && state.phase !== "listening"}
            onClick={() => {
              setNotice(null);
              dispatch({ type: "ANSWER", now: Date.now() });
            }}
          >
            {state.phase === "listening" ? (
              <span className="eq" aria-label="Lyssnar">
                <i /><i /><i /><i /><i />
              </span>
            ) : (
              "Svara"
            )}
          </button>
          <button
            className={state.phase === "waiting_playing" ? "nudge" : ""}
            disabled={state.phase !== "waiting_playing"}
            onClick={() => dispatch({ type: "PLAYING", now: Date.now() })}
          >
            Spelar
          </button>
          <button className={paused ? "resume" : ""} onClick={() => dispatch({ type: paused ? "RESUME" : "PAUSE", now: Date.now() })}>
            {paused ? "Fortsätt" : "Paus"}
          </button>
          <ConfirmButton confirmLabel="Säker? Tryck igen" onConfirm={() => void finishTrip()}>
            Vi är framme
          </ConfirmButton>
        </aside>
      </section>
      {paused ? (
        <div className="pause-sign" aria-hidden="true">
          <span>PAUS</span>
        </div>
      ) : null}
      <footer className="footer">
        <ChainStrip songs={state.chainSongs} />
        <button className="settings-link" onClick={() => { cancelSpeech(); setShowSettings(true); }}>Inställningar</button>
      </footer>
    </main>
  );
}
