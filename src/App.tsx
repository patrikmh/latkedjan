import { useEffect, useRef, useState, type ReactElement } from "react";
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
import { Stage } from "./Stage.tsx";
import { Demo } from "./Demo.tsx";
import {
  BootScreen,
  CountUp,
  Counter,
  Lamps,
  KeyLabel,
  NeonSign,
  NeonWord,
  seedOf,
  signalSign,
  StripRack,
  Timer,
  TitleStrip,
  prefersReducedMotion,
  useWakeLock,
} from "./ui.tsx";
import {
  clearTrip,
  loadNames,
  loadPlayedThemes,
  loadSettings,
  loadStats,
  loadTrip,
  saveNames,
  saveSettings,
  saveStats,
  saveTrip,
  rememberPlayedTheme,
  type Settings,
} from "./storage.ts";

const config = gameConfig as GameConfig;

const PLAYER_COLORS = ["#ff5fa8", "#4fe8d0"] as const;

const SCRAMBLE = "ABCDEFGHIJKLMNOPRSTUVÅÄÖ";

interface SpotifyStatus {
  configured: boolean;
  connected: boolean;
  premium: boolean;
  name: string | null;
  problem?: "not_allowed" | "unavailable";
}

interface NowPlaying {
  key: string;
  image: string | null;
  device: string | null;
}

function songKeyOf(song: { title: string; artist: string }): string {
  return `${song.title}|${song.artist}`.toLowerCase();
}

/** A tap on the sign: its colour cylinder spins up for a moment and the neon runs a chase. */
function pokeSign(event: { currentTarget: HTMLElement; target: EventTarget }) {
  if ((event.target as HTMLElement).closest(".gear")) return;
  const sign = event.currentTarget;
  sign.classList.remove("poked");
  void sign.offsetWidth;
  sign.classList.add("poked");
  window.setTimeout(() => sign.classList.remove("poked"), 1200);
  signalSign("chase");
}

/** Long titles step down in size so the whole title always fits. */
function titleSize(title: string): string {
  return title.length > 44 ? "xs" : title.length > 30 ? "s" : "";
}

/** A theme is a name, not a question: no trailing question mark or full stop. */
function themeTitle(name: string): string {
  return name.trim().replace(/[?!.…]+$/u, "");
}

/** At most a handful of words: the short text, or the start of the definition cut at a word. */
function themeShort(theme: { definition: string; short?: string }): string {
  const text = screenDefinition(theme).replace(/[.…]+$/u, "");
  const words = text.split(/\s+/);
  return words.length <= 7 ? text : words.slice(0, 6).join(" ");
}

/** The few words on screen: the short text, or the definition up to its first exception. */
function screenDefinition(theme: { definition: string; short?: string }): string {
  if (theme.short?.trim()) return theme.short.trim();
  const first = theme.definition.split(/;|, men |\. | – | - /)[0].trim().replace(/[.,]$/, "");
  return first.length > 70 ? `${first.slice(0, 68).replace(/\s+\S*$/, "")}…` : first;
}

/** "Patrik" → "Patriks", "Klaus" → "Klaus". */
function possessive(name: string): string {
  return /[sxz]$/i.test(name.trim()) ? name.trim() : `${name.trim()}s`;
}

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
  short?: string;
  warning?: boolean;
  playable?: string;
}

function fallbackSong(text: string | undefined): SongRef {
  const { title, artist } = splitTitleArtist(text ?? "");
  return { title: title || "Okänd låt", artist: artist ?? "Okänd artist", lengthMs: null };
}

export function App() {
  if (window.location.pathname === "/spike") return <SpikeGate />;
  if (window.location.pathname === "/demo") return <Demo />;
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

function Plate({ size = "large" }: { size?: "large" | "small" }) {
  return <NeonSign size={size} />;
}

function PinScreen({ onReady }: { onReady: () => void }) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [tries, setTries] = useState(0);
  const [opening, setOpening] = useState(false);
  async function submit() {
    if (!pin.trim()) {
      setError("Skriv PIN-koden först.");
      setTries((count) => count + 1);
      return;
    }
    try {
      await api("/api/session", { method: "POST", body: JSON.stringify({ pin }) });
      setOpening(true);
      window.setTimeout(onReady, prefersReducedMotion() ? 0 : 550);
    } catch {
      setError("Fel PIN-kod. Försök igen.");
      setPin("");
      setTries((count) => count + 1);
    }
  }
  return (
    <main className={`screen menu pin ${opening ? "opening" : ""}`}>
      <form
        key={tries}
        className={`card narrow ${tries ? "nudge-x" : ""}`}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Plate />
        <p className="lead">Ange PIN-koden för att öppna jukeboxen.</p>
        <input
          className="field pin-field"
          value={pin}
          onChange={(event) => {
            setPin(event.target.value);
            if (error) setError("");
          }}
          inputMode="numeric"
          aria-label="PIN-kod"
          autoComplete="off"
          autoFocus
          type="password"
        />
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="key primary" type="submit">
          Öppna
        </button>
      </form>
    </main>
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
      return "Menade du";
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

/** While a new theme is invented, the selector drum spins through letters. No ready-made themes. */
function ThemeShuffle() {
  const [text, setText] = useState("");
  useEffect(() => {
    const roll = () => {
      const length = 7 + Math.floor(Math.random() * 5);
      setText(Array.from({ length }, () => SCRAMBLE[Math.floor(Math.random() * SCRAMBLE.length)]).join(""));
    };
    roll();
    const id = window.setInterval(roll, 80);
    return () => window.clearInterval(id);
  }, []);
  return (
    <div className="shuffle-live" aria-live="polite" aria-label="Hittar på ett nytt tema">
      <p className="shuffle scramble" aria-hidden="true">{text}</p>
      <p className="shuffle-note">Hittar på ett nytt tema</p>
    </div>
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
  const [submitted, setSubmitted] = useState("");
  const [stageSlot, setStageSlot] = useState<HTMLElement | null>(null);
  const [spotify, setSpotify] = useState<SpotifyStatus | null>(null);
  const [playState, setPlayState] = useState<"idle" | "starting" | "playing" | "fallback">("idle");
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null);
  const playKey = useRef("");
  const spotifyActive = useRef(false);
  const spotifyPaused = useRef(false);
  const musicPoll = useRef(0);
  const micWarned = useRef(false);
  const autoPaused = useRef(false);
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
    void api<SpotifyStatus>("/api/spotify/status")
      .then(setSpotify)
      .catch(() => setSpotify({ configured: false, connected: false, premium: false, name: null }));
    const flag = new URLSearchParams(window.location.search).get("spotify");
    if (flag) {
      window.history.replaceState({}, "", window.location.pathname);
      setShowSettings(true);
      if (flag === "connected") setNotice("Spotify är kopplat.");
      else if (flag === "missing") setNotice("Spotify är inte konfigurerat på servern.");
      else setNotice("Spotify-kopplingen avbröts.");
    }
  }, [authed]);

  useEffect(() => {
    const waiting = state.phase === "waiting_playing" || (state.phase === "paused" && state.resumePhase === "waiting_playing");
    if (!waiting || !state.lastVerdict?.approved) {
      if (!waiting) {
        playKey.current = "";
        setPlayState("idle");
      }
      return;
    }
    if (state.phase === "paused" || !spotify) return;
    const title = state.lastVerdict.title;
    const artist = state.lastVerdict.artist;
    const key = songKeyOf({ title, artist });
    if (playKey.current === key) return;
    playKey.current = key;
    window.clearTimeout(musicPoll.current);
    if (!spotify.configured) {
      setPlayState("fallback");
      return;
    }
    if (!spotify.connected) {
      // Not connected: the car plays the song, but the cover still goes on the record.
      setPlayState("fallback");
      void api<{ image?: string | null }>("/api/spotify/track", { method: "POST", body: JSON.stringify({ title, artist }) })
        .then((track) => setNowPlaying({ key, image: track.image ?? null, device: null }))
        .catch(() => undefined);
      return;
    }
    setPlayState("starting");
    void fetch("/api/spotify/play", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, artist }),
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as {
          error?: string;
          uri?: string;
          image?: string | null;
          device?: string | null;
        };
        if (response.ok) {
          setPlayState("playing");
          spotifyActive.current = true;
          spotifyPaused.current = false;
          setNowPlaying({ key, image: body.image ?? null, device: body.device ?? null });
          if (body.uri) startClockWithMusic(body.uri, key);
          return;
        }
        if (response.status === 401 && body.error === "unauthorized") {
          setAuthed(false);
          return;
        }
        setPlayState("fallback");
        if (body.error === "no_device") setNotice("Starta Spotify i bilen en gång, eller be bilen spela låten.");
        else if (body.error === "premium_required") setNotice("Spotify Premium krävs för att starta låten.");
        else if (body.error === "not_found") setNotice("Låten finns inte på Spotify. Be bilen spela den.");
        else if (body.error === "not_connected") setNotice("Koppla Spotify i inställningarna, eller be bilen spela låten.");
        else if (body.error === "not_allowed") setNotice("Spotify-kontot är inte godkänt för appen. Be bilen spela låten.");
        else if (body.error === "rate_limited") setNotice("Spotify ber oss vänta en stund. Be bilen spela låten.");
        else setNotice("Spotify kunde inte starta låten. Be bilen spela den.");
      })
      .catch(() => {
        setPlayState("fallback");
        setNotice("Spotify kunde inte starta låten. Be bilen spela den.");
      });
  }, [spotify, state.phase, state.resumePhase, state.lastVerdict]);

  // A new trip forgets the music of the last one.
  useEffect(() => {
    if (state.phase === "start" || state.phase === "summary") {
      spotifyActive.current = false;
      spotifyPaused.current = false;
      window.clearTimeout(musicPoll.current);
      setNowPlaying(null);
    }
  }, [state.phase]);

  /** When Spotify reports the song playing, start the next turn: the clock then runs with the music. */
  function startClockWithMusic(uri: string, key: string, attempt = 0) {
    window.clearTimeout(musicPoll.current);
    if (attempt > 14) return;
    musicPoll.current = window.setTimeout(() => {
      if (playKey.current !== key || stateRef.current.phase !== "waiting_playing") return;
      void fetch("/api/spotify/now", { credentials: "include" })
        .then((response) => (response.ok ? response.json() : null))
        .then((now: { playing?: boolean; uri?: string; device?: string | null } | null) => {
          if (playKey.current !== key || stateRef.current.phase !== "waiting_playing") return;
          if (now?.playing && now.uri === uri) {
            if (now.device) setNowPlaying((current) => (current && current.key === key ? { ...current, device: now.device ?? null } : current));
            dispatch({ type: "PLAYING", now: Date.now() });
            return;
          }
          startClockWithMusic(uri, key, attempt + 1);
        })
        .catch(() => startClockWithMusic(uri, key, attempt + 1));
    }, attempt === 0 ? 600 : 900);
  }

  function pauseGame() {
    if (spotifyActive.current) {
      spotifyPaused.current = true;
      void fetch("/api/spotify/pause", { method: "POST", credentials: "include" });
    }
    dispatch({ type: "PAUSE", now: Date.now() });
  }

  function resumeGame() {
    const resumingPlaying = stateRef.current.resumePhase === "waiting_playing";
    if (resumingPlaying) playKey.current = "";
    dispatch({ type: "RESUME", now: Date.now() });
    if (spotifyPaused.current) {
      spotifyPaused.current = false;
      // Waiting for the song: it is started again from the top. Otherwise it simply continues.
      if (!resumingPlaying) void fetch("/api/spotify/resume", { method: "POST", credentials: "include" });
    }
  }

  function openSettings() {
    cancelSpeech();
    const phase = stateRef.current.phase;
    if (phase === "turn" || phase === "listening" || phase === "waiting_playing") {
      autoPaused.current = true;
      pauseGame();
    }
    setShowSettings(true);
  }

  function closeSettings() {
    setShowSettings(false);
    if (autoPaused.current && stateRef.current.phase === "paused") resumeGame();
    autoPaused.current = false;
  }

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
          // Say it once. After that the typed answers speak for themselves.
          if (!micWarned.current) {
            micWarned.current = true;
            setNotice("Mikrofonen är blockerad. Tillåt den i webbläsaren eller skriv låten.");
          }
        } else if (code === "network") {
          setNotice("Rösttjänsten svarade inte. Försök igen eller skriv låten.");
        } else if (mode === "answer" && code === "no-speech") {
          setNotice("Hörde inget. Tryck Svara och försök igen.");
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
    setSubmitted(alternatives[0] ?? "");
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
        body: JSON.stringify({ difficulty: settings.difficulty, played: loadPlayedThemes() }),
      });
      rememberPlayedTheme(theme.theme);
      dispatch({
        type: "THEME_READY",
        theme: { name: theme.theme, definition: theme.definition, short: theme.short },
        now: Date.now(),
      });
    } catch (error) {
      if (error instanceof Error && error.name === "Unauthorized") setAuthed(false);
      else setNotice("Det gick inte att hitta på ett tema just nu. Försök igen, eller skriv ett eget.");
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
    rememberPlayedTheme(theme);
    dispatch({
      type: "THEME_READY",
      theme: { name: theme, definition: checked.definition, short: checked.short },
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

  const seconds = Math.ceil(state.clockRemainingMs / 1000);
  const warn = state.clockRemainingMs <= config.COUNTDOWN_WARN_S * 1000 && state.clockRunning;
  const clockRatio = state.clockDurationMs > 0 ? Math.max(0, Math.min(1, state.clockRemainingMs / state.clockDurationMs)) : 1;
  const urgency = state.clockRunning && state.clockRemainingMs <= config.COUNTDOWN_WARN_S * 1000
    ? 1 - state.clockRemainingMs / (config.COUNTDOWN_WARN_S * 1000)
    : 0;
  const accent = PLAYER_COLORS[state.currentPlayer];
  const verdictKey = state.lastVerdict
    ? `${state.verdictShownAt ?? ""}:${state.lastVerdict.approved}:${state.lastVerdict.title}:${state.lastVerdict.artist}`
    : "";
  // The song on the platter plays while the next turn runs: the tonearm follows the turn clock.
  const songProgress = state.playingSong && state.clockRunning && state.clockDurationMs > 0
    ? 1 - clockRatio
    : state.phase === "waiting_playing"
      ? 0
      : null;
  const platterSong = state.chainSongs.at(-1);
  const artwork = nowPlaying?.image && platterSong && nowPlaying.key === songKeyOf(platterSong)
    ? { key: nowPlaying.key, url: nowPlaying.image }
    : null;

  if (authed === null) return <BootScreen />;
  if (!authed) return <PinScreen onReady={() => setAuthed(true)} />;

  const stage = (
    <Stage
      slot={stageSlot}
      phase={state.phase}
      songs={state.chainSongs}
      verdictKey={verdictKey}
      rejected={Boolean(state.lastVerdict && !state.lastVerdict.approved)}
      star={Boolean(state.lastVerdict?.star)}
      accent={accent}
      urgency={urgency}
      progress={songProgress}
      artwork={artwork}
    />
  );

  let content: ReactElement;

  if (showSettings) {
    content = (
      <main className="screen menu">
        <section className="card narrow settings">
          <Plate size="small" />
          <h1 className="card-title">Inställningar</h1>
          <label className="setting">
            <span>Effektvolym</span>
            <input type="range" min={0} max={1} step={0.05} value={settings.effectsVolume} onChange={(event) => setSettings({ ...settings, effectsVolume: Number(event.target.value) })} />
          </label>
          <label className="setting">
            <span>Röstvolym</span>
            <input type="range" min={0} max={1} step={0.05} value={settings.voiceVolume} onChange={(event) => setSettings({ ...settings, voiceVolume: Number(event.target.value) })} />
          </label>
          <label className="setting check">
            <input type="checkbox" checked={settings.effectsEnabled} onChange={(event) => setSettings({ ...settings, effectsEnabled: event.target.checked })} />
            <span>Ljudeffekter</span>
          </label>
          <div className="settings-meta">
            <p className="muted">
              Fönster: {window.innerWidth} × {window.innerHeight} px · skala {Math.round((window.devicePixelRatio || 1) * 100) / 100}
            </p>
            <p className="muted">
              Röst: {voiceReady && speechEngine() === "elevenlabs" ? "ElevenLabs" : speechEngine() === "browser" ? "webbläsarens röst" : "ingen taligenkänning, skriv låtarna"}
            </p>
            <p className="muted">
              Spotify:{" "}
              {!spotify?.configured
                ? "inte inställt på servern (SPOTIFY_CLIENT_ID och SPOTIFY_CLIENT_SECRET saknas)"
                : !spotify.connected
                  ? "inte kopplat, skivomslag visas ändå"
                  : spotify.problem === "not_allowed"
                    ? "kontot är inte tillagt under User Management i Spotify-appen"
                    : spotify.problem === "unavailable"
                      ? "kopplat, men Spotify svarar inte just nu"
                      : `${spotify.name}${spotify.premium ? ", spelar låtarna i bilen" : ", Premium krävs för att spela"}`}
            </p>
          </div>
          <div className="key-row">
            {spotify?.configured && !spotify.connected ? (
              <a className="key" href="/api/spotify/login">Koppla Spotify</a>
            ) : null}
            {spotify?.connected ? (
              <button
                className="key"
                onClick={() => {
                  void api("/api/spotify/disconnect", { method: "POST" }).then(() => {
                    setSpotify({ ...spotify, connected: false, premium: false, name: null });
                    setNotice("Spotify är frånkopplat.");
                  });
                }}
              >
                Koppla från
              </button>
            ) : null}
            <button className="key" onClick={() => { unlockAudio(); void speak("Hej! Så här låter domaren i Låtkedjan."); }}>
              Testa rösten
            </button>
            <button className="key primary" onClick={closeSettings}>
              Klar
            </button>
          </div>
        </section>
      </main>
    );
  } else if (state.phase === "start") {
    content = (
      <main className="screen menu">
        <section className="card narrow start">
          <Plate />
          <p className="lead">Två spelare, ett tema och fem liv. Säg en låt som passar innan den förra tar slut.</p>
          <div className="name-strips">
            {([0, 1] as const).map((index) => (
              <label key={index} className="name-strip" style={{ ["--slot" as string]: PLAYER_COLORS[index] }}>
                <span className="name-strip-label">Spelare {index + 1}</span>
                <input
                  className="name-strip-input"
                  value={names[index]}
                  onChange={(event) => setNames(index === 0 ? [event.target.value, names[1]] : [names[0], event.target.value])}
                  aria-label={`Spelare ${index + 1}`}
                />
              </label>
            ))}
          </div>
          <p className="record-line">
            {state.record ? (
              <>
                Rekordet är <strong>{state.record.length}</strong> låtar i rad, temat {state.record.theme}.
              </>
            ) : (
              "Inget rekord ännu."
            )}
          </p>
          <details className="howto">
            <summary>Så spelar ni</summary>
            <ol>
              <li>Slumpa ett tema eller hitta på ett eget.</li>
              <li>Tryck Svara och säg en låt som passar temat innan tiden tar slut.</li>
              <li>Be bilen spela låten och säg ”spelar” när den har börjat.</li>
              <li>Fel låt, en upprepning eller slut på tid kostar ett liv. En stilstjärna ger ett tillbaka.</li>
            </ol>
          </details>
          <div className="key-row">
            <button className="key primary" onClick={() => void startTrip()}>
              Starta resan
            </button>
            <button className="key" onClick={openSettings}>
              Inställningar
            </button>
          </div>
        </section>
      </main>
    );
  } else if (state.phase === "theme" || state.phase === "chain_broken") {
    const broken = state.phase === "chain_broken";
    content = (
      <main className="screen menu">
        <section className="card theme-picker">
          <Plate size="small" />
          {broken ? (
            <div className="broken">
              <p className="lead">{state.caption}</p>
              {state.newRecord ? <p className="stamp ok">Nytt rekord</p> : null}
            </div>
          ) : (
            <h1 className="card-title">Välj tema</h1>
          )}
          <div className="segmented" role="radiogroup" aria-label="Svårighet">
            {(["latt", "medel", "svar", "blandat"] as const).map((level) => (
              <button
                key={level}
                role="radio"
                aria-checked={settings.difficulty === level}
                className={`segment ${settings.difficulty === level ? "on" : ""}`}
                onClick={() => setSettings({ ...settings, difficulty: level })}
              >
                {level === "latt" ? "Lätt" : level === "medel" ? "Medel" : level === "svar" ? "Svår" : "Blandat"}
              </button>
            ))}
          </div>
          <div className="shuffle-window">
            {busy ? <ThemeShuffle /> : <p className="shuffle idle">Slumpa fram nästa tema</p>}
          </div>
          <button className="key primary wide" disabled={busy} onClick={() => void chooseRandomTheme()}>
            {busy ? "Slumpar…" : "Slumpa tema"}
          </button>
          <form
            className="custom-theme"
            onSubmit={(event) => {
              event.preventDefault();
              if (themeDraft.trim()) void submitCustomTheme(themeDraft.trim());
            }}
          >
            <input className="field" value={themeDraft} onChange={(event) => setThemeDraft(event.target.value)} placeholder="Eller skriv ett eget tema" aria-label="Eget tema" />
            <button className="key" type="submit" disabled={!themeDraft.trim()}>
              Använd
            </button>
            <button className="key" type="button" onClick={() => startListening("theme")}>
              Säg temat
            </button>
          </form>
          {themeWarning ? (
            <div className="warning">
              <p>Temat ”{themeWarning}” kan vara för smalt. Vill ni köra ändå?</p>
              <div className="key-row">
                <button
                  className="key"
                  onClick={() => {
                    dispatch({ type: "THEME_READY", theme: { name: themeWarning, definition: `Låtar som passar temat ${themeWarning}.` }, now: Date.now() });
                    setThemeWarning(null);
                  }}
                >
                  Kör ändå
                </button>
                <button className="key" onClick={() => setThemeWarning(null)}>
                  Välj ett annat
                </button>
              </div>
            </div>
          ) : null}
          <div className="key-row">
            {broken ? (
              <button className="key" onClick={() => dispatch({ type: "NEW_CHAIN", now: Date.now() })}>
                Ny kedja, samma tema
              </button>
            ) : null}
            <ConfirmButton className="key quiet" confirmLabel="Tryck igen för att avsluta" onConfirm={() => void finishTrip()}>
              Vi är framme
            </ConfirmButton>
          </div>
        </section>
      </main>
    );
  } else if (state.phase === "summary") {
    content = (
      <main className="screen menu">
        <section className="card summary">
          <Plate size="small" />
          <h1 className="card-title">{state.caption}</h1>
          {state.newRecord ? <p className="stamp ok">Nytt rekord</p> : null}
          <p className="muted">
            {countLabel(state.chainsThisTrip, "kedja", "kedjor")}. Längsta kedjan blev {state.longestChainThisTrip} {state.longestChainThisTrip === 1 ? "låt" : "låtar"}.
          </p>
          <div className="summary-players">
            {state.players.map((name, index) => {
              const stats = state.tripStats[index];
              return (
                <article key={`${index}-${name}`} className="summary-player" style={{ ["--slot" as string]: PLAYER_COLORS[index], ["--i" as string]: String(index) }}>
                  <h2>{name}</h2>
                  <dl>
                    <div><dt>Godkända</dt><dd><CountUp value={stats.approved} delay={300 + index * 200} /></dd></div>
                    <div><dt>Underkända</dt><dd><CountUp value={stats.rejected} delay={420 + index * 200} /></dd></div>
                    <div><dt>Stjärnor</dt><dd><CountUp value={stats.stars} delay={540 + index * 200} /></dd></div>
                  </dl>
                  <p className="muted small">
                    {countLabel(stats.timeouts, "gång tog tiden slut", "gånger tog tiden slut")}, {countLabel(stats.repeats, "upprepning", "upprepningar")}.
                  </p>
                </article>
              );
            })}
          </div>
          {state.tripSongs?.length ? (
            <section className="trip-songs" aria-label="Resans låtar">
              <h2>Resans låtar</h2>
              <ol>
                {state.tripSongs.map((song, index) => (
                  <li key={`${index}-${song.title}`} style={{ ["--i" as string]: String(index) }}>
                    <TitleStrip title={song.title} artist={song.artist} className="small" />
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          <button className="key primary wide" onClick={() => setState(initialState(state.record))}>
            Ny resa
          </button>
        </section>
      </main>
    );
  } else {
    const paused = state.phase === "paused";
    const judging = state.phase === "judging" || state.phase === "confirming";
    const showVerdict = Boolean(state.lastVerdict && state.verdictVisible && !judging);
    const caption = showVerdict
      ? ""
      : state.caption &&
      state.caption !== turnLabel(state.phase) &&
      state.caption !== `Din tur, ${state.players[state.currentPlayer]}.` &&
      state.caption !== "Domaren funderar" &&
      state.caption !== "Lyssnar…" &&
      state.caption !== state.theme?.name
        ? state.caption
        : state.phase === "turn"
          ? "Tryck Svara och säg en låt."
          : state.phase === "listening"
            ? "Säg låten nu."
            : state.phase === "theme_reveal"
              ? "Gör er redo. Klockan startar strax."
              : "";

    // A rejected answer is shown while the turn has already passed to the other player.
    const answerer = (state.lastVerdict && !state.lastVerdict.approved && (state.phase === "turn" || state.phase === "listening")
      ? 1 - state.currentPlayer
      : state.currentPlayer) as 0 | 1;
    const nowSong = state.playingSong && (state.phase === "turn" || state.phase === "listening" || state.phase === "judging" || state.phase === "confirming" || (paused && state.resumePhase !== "waiting_playing"))
      ? state.playingSong
      : null;
    const nowCover = nowSong && nowPlaying && nowPlaying.key === songKeyOf(nowSong) ? nowPlaying : null;

    let strip: ReactElement;
    if (judging) {
      strip = (
        <TitleStrip title={submitted || "…"} className="current pending" typed>
          <span className="strip-note">
            Domaren lyssnar
            <span className="dots"><i /><i /><i /></span>
          </span>
        </TitleStrip>
      );
    } else if (showVerdict && state.lastVerdict) {
      strip = (
        <TitleStrip
          key={verdictKey}
          title={state.lastVerdict.title}
          artist={state.lastVerdict.artist}
          className={`current ${state.lastVerdict.approved ? "approved" : "rejected"}`}
        >
          <span className={`stamp ${state.lastVerdict.approved ? "ok" : "bad"}`}>
            {state.lastVerdict.approved ? "Godkänd" : "Underkänd"}
            {state.lastVerdict.star ? " ★" : ""}
          </span>
          <span className="strip-owner" style={{ ["--owner" as string]: PLAYER_COLORS[answerer] }}>
            {possessive(state.players[answerer])} svar
          </span>
          <span className="strip-note">{state.lastVerdict.reason}</span>
        </TitleStrip>
      );
    } else if (state.phase === "turn" || state.phase === "listening") {
      const listening = state.phase === "listening";
      strip = (
        <form
          className={`strip current entry ${listening ? "listening" : ""}`}
          onSubmit={(event) => {
            event.preventDefault();
            if (!typed.trim()) return;
            if (state.phase === "turn") dispatch({ type: "ANSWER", now: Date.now() });
            void submitAnswer([typed.trim()]);
            setTyped("");
          }}
        >
          <input
            className="entry-input"
            value={listening && interim && interim !== "…" && !typed ? interim : typed}
            onChange={(event) => setTyped(event.target.value)}
            placeholder={listening ? "Lyssnar…" : "Skriv nästa låt här"}
            aria-label="Skriv låten om rösten inte hörs"
          />
          {typed.trim() ? (
            <button className="entry-send" type="submit" disabled={busy}>
              Skicka
            </button>
          ) : listening ? (
            <span className="meter-bars" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></span>
          ) : null}
        </form>
      );
    } else {
      strip = (
        <div className="strip current empty">
          <span className="strip-title">Nästa låt skrivs här</span>
        </div>
      );
    }

    content = (
      <main
        className={`screen game phase-${state.phase} ${paused ? "paused" : ""} ${warn && (state.phase === "turn" || state.phase === "listening") ? "urgent" : ""}`}
        style={{ ["--player" as string]: accent }}
      >
        <header className="marquee" onPointerDown={pokeSign}>
          <Plate size="small" />
          <div className="marquee-theme theme-glass" key={state.theme?.name ?? ""}>
            <h1 className={`theme-name ${titleSize(themeTitle(state.theme?.name ?? "Låtkedjan"))}`}>
              {themeTitle(state.theme?.name ?? "Låtkedjan")}
            </h1>
            {state.theme ? <p className="theme-definition">{themeShort(state.theme)}</p> : null}
          </div>
          <dl className="meters">
            <div className="meter">
              <dt>Liv</dt>
              <dd><Lamps lives={state.lives} max={config.MAX_LIVES} /></dd>
            </div>
            <div className="meter">
              <dt>Kedja</dt>
              <dd><Counter value={state.chainLength} /></dd>
            </div>
            <div className="meter">
              <dt>Rekord</dt>
              <dd><Counter value={state.record?.length ?? 0} /></dd>
            </div>
            <div className="meter">
              <dt>Stjärnor</dt>
              <dd className="stars">★ {state.starsEarned}</dd>
            </div>
          </dl>
          <button className="gear" onClick={openSettings} aria-label="Inställningar">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8Zm8.2 4.7-1.7-.4a6.9 6.9 0 0 1-.6 1.5l1 1.4-1.6 1.6-1.4-1a6.9 6.9 0 0 1-1.5.6l-.4 1.7h-2.2l-.4-1.7a6.9 6.9 0 0 1-1.5-.6l-1.4 1-1.6-1.6 1-1.4a6.9 6.9 0 0 1-.6-1.5l-1.7-.4v-2.2l1.7-.4c.1-.5.3-1 .6-1.5l-1-1.4 1.6-1.6 1.4 1c.5-.3 1-.5 1.5-.6l.4-1.7h2.2l.4 1.7c.5.1 1 .3 1.5.6l1.4-1 1.6 1.6-1 1.4c.3.5.5 1 .6 1.5l1.7.4v2.2Z" />
            </svg>
          </button>
        </header>

        <section className="floor">
          <div className="window" ref={setStageSlot}>
            <div className="glass" aria-hidden="true" />
            {notice ? (
              <p className="notice window-notice" role="status" key={notice}>
                {notice}
              </p>
            ) : showVerdict && state.lastVerdict ? (
              <p className="window-cue verdict-cue">{state.lastVerdict.reason}</p>
            ) : caption ? (
              <p className="window-cue turn-cue">{caption}</p>
            ) : null}
            {paused ? (
              <div className="pause-plate">
                <span>Paus</span>
              </div>
            ) : null}
          </div>

          <aside className="console">
            <div className="turn">
              <div className="turn-who">
                <p className="turn-label header-card" key={turnLabel(state.phase)}>{turnLabel(state.phase)}</p>
                <p className="turn-name" key={state.currentPlayer}>
                  <span className="sr-only">{state.players[state.currentPlayer]}</span>
                  <NeonWord text={state.players[state.currentPlayer] ?? ""} seed={seedOf(state.players[state.currentPlayer] ?? "")} />
                </p>
              </div>
              {state.clockDurationMs > 0 ? <Timer seconds={seconds} ratio={clockRatio} warn={warn} judging={judging} /> : null}
            </div>
            <div className="console-body">
            {caption ? <p className="instruction">{caption}</p> : null}
            {strip}
            {nowSong ? (
              <div className="now-playing" key={songKeyOf(nowSong)}>
                <div className={`now-cover ${nowCover?.image ? "" : "empty"}`} aria-hidden="true">
                  {nowCover?.image ? <img src={nowCover.image} alt="" /> : <span className="now-disc" />}
                </div>
                <div className="now-text">
                  <span className="now-label">{nowCover?.device ? `Spelas på ${nowCover.device}` : "Spelas nu"}</span>
                  <span className="now-title">{nowSong.title}</span>
                  <span className="now-artist">{nowSong.artist}</span>
                </div>
                <span className="now-bar" aria-hidden="true">
                  <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, 1 - clockRatio))})` }} />
                </span>
              </div>
            ) : null}
            {state.phase === "waiting_playing" && state.lastVerdict?.approved ? (
              <p className="play-cue">
                {playState === "playing"
                  ? "Låten spelar. Tryck Spelar."
                  : playState === "starting"
                    ? `Startar på ${nowPlaying?.device ?? "Spotify"}…`
                    : "Be bilen spela den, tryck sedan Spelar."}
              </p>
            ) : null}
            {state.phase === "confirming" ? (
              <div className="key-row">
                <button className="key" onClick={() => void confirmAnswer(true)}>Ja</button>
                <button className="key" onClick={() => void confirmAnswer(false)}>Nej</button>
              </div>
            ) : null}
            </div>
            <div className="keys">
              <span className="keys-sweep" key={`${state.currentPlayer}-${state.chainLength}`} aria-hidden="true" />
              <button
                className={`key primary answer-key ${state.phase === "listening" ? "listening" : ""}`}
                disabled={state.phase !== "turn" && state.phase !== "listening"}
                onClick={() => {
                  setNotice(null);
                  dispatch({ type: "ANSWER", now: Date.now() });
                }}
              >
                {state.phase === "listening" ? (
                  <span className="meter-bars light" aria-label="Lyssnar"><i /><i /><i /><i /><i /></span>
                ) : (
                  <KeyLabel text="Svara" icon="mic" />
                )}
              </button>
              <button
                className={`key ${state.phase === "waiting_playing" ? "ready" : ""}`}
                disabled={state.phase !== "waiting_playing"}
                onClick={() => dispatch({ type: "PLAYING", now: Date.now() })}
              >
                <KeyLabel text="Spelar" icon="play" />
              </button>
              <button
                className={`key ${paused ? "ready" : ""}`}
                onClick={() => {
                  autoPaused.current = false;
                  if (paused) resumeGame();
                  else pauseGame();
                }}
              >
                {paused ? <KeyLabel text="Fortsätt" icon="play" /> : <KeyLabel text="Paus" icon="pause" />}
              </button>
              <ConfirmButton className="key quiet" confirmLabel="Säker? Tryck igen" icon="flag" onConfirm={() => void finishTrip()}>
                Vi är framme
              </ConfirmButton>
            </div>
          </aside>
        </section>

        <footer className="rack-bar">
          {state.phase === "waiting_playing" && state.lastVerdict?.approved ? (
            <p className="play-cue rack-play-cue">
              <b>{state.lastVerdict.title}</b>
              <span>
                {state.lastVerdict.artist} ·{" "}
                {playState === "playing"
                  ? `startar på ${nowPlaying?.device ?? "Spotify"}`
                  : playState === "starting"
                    ? "startar på Spotify"
                    : "be bilen spela den"}
              </span>
            </p>
          ) : null}
          {notice ? (
            <p className="notice rack-notice" role="status" key={notice}>
              {notice}
            </p>
          ) : null}
          <StripRack songs={state.chainSongs} />
        </footer>
      </main>
    );
  }

  return (
    <>
      {stage}
      {content}
    </>
  );
}
