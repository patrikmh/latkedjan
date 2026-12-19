import { useEffect, useMemo, useRef, useState } from "react";
import gameConfig from "../config/game.json";
import { initialState, reduce } from "../shared/engine.ts";
import type { Effect, GameConfig, GameEvent, GameState, SongRef } from "../shared/types.ts";
import { api } from "./api.ts";
import { cancelSpeech, playSound, setVolumes, speak, unlockAudio } from "./audio.ts";
import { speechAvailable, WebSpeechInput } from "./speech.ts";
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
  async function submit() {
    try {
      await api("/api/session", { method: "POST", body: JSON.stringify({ pin }) });
      onReady();
    } catch {
      setError("Fel PIN");
    }
  }
  return (
    <main className="app">
      <div className="stack panel">
        <h1 className="logo">LÅTKEDJAN</h1>
        <p className="caption">Ange PIN för att öppna spelet.</p>
        <input value={pin} onChange={(event) => setPin(event.target.value)} inputMode="numeric" aria-label="PIN" />
        {error ? <p className="stamp bad">{error}</p> : null}
        <button className="big primary" onClick={() => void submit()}>Öppna</button>
      </div>
    </main>
  );
}

function Game() {
  const [authed, setAuthed] = useState(false);
  const [names, setNames] = useState<[string, string]>(loadNames);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [state, setState] = useState<GameState>(() => initialState(loadStats()?.record ?? null));
  const [interim, setInterim] = useState("");
  const [typed, setTyped] = useState("");
  const [themeDraft, setThemeDraft] = useState("");
  const [themeWarning, setThemeWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stateRef = useRef(state);
  const speechRef = useRef(new WebSpeechInput());
  const confirmRef = useRef<{ answerId: string; candidate: { title: string; artist: string } } | null>(null);
  const judgeTimer = useRef<number | null>(null);

  stateRef.current = state;

  useEffect(() => {
    setVolumes(settings);
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    void api("/api/stats")
      .then(() => setAuthed(true))
      .catch(() => setAuthed(false));
  }, []);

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
      onError: () => {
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
    });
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
      const song = { title: alternatives[0] ?? "Okänd låt", artist: "Okänd artist", lengthMs: null };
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
        song: { title: alternatives[0] ?? "Okänd låt", artist: "Okänd artist", lengthMs: null },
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
  const hearts = "♥".repeat(state.lives) + "♡".repeat(Math.max(0, config.MAX_LIVES - state.lives));

  const screen = useMemo(() => state.phase, [state.phase]);

  if (!authed) return <PinScreen onReady={() => setAuthed(true)} />;

  if (showSettings) {
    return (
      <main className="app">
        <section className="panel stack">
          <h1 className="logo">LÅTKEDJAN</h1>
          <label>Effektvolym <input type="range" min={0} max={1} step={0.05} value={settings.effectsVolume} onChange={(event) => setSettings({ ...settings, effectsVolume: Number(event.target.value) })} /></label>
          <label>Röstvolym <input type="range" min={0} max={1} step={0.05} value={settings.voiceVolume} onChange={(event) => setSettings({ ...settings, voiceVolume: Number(event.target.value) })} /></label>
          <label><input type="checkbox" checked={settings.effectsEnabled} onChange={(event) => setSettings({ ...settings, effectsEnabled: event.target.checked })} /> Ljudeffekter</label>
          <label>Svårighet
            <select value={settings.difficulty} onChange={(event) => setSettings({ ...settings, difficulty: event.target.value as Settings["difficulty"] })}>
              <option value="latt">Lätt</option>
              <option value="medel">Medel</option>
              <option value="svar">Svår</option>
              <option value="blandat">Blandat</option>
            </select>
          </label>
          <p className="muted">Reservmikrofonen byggs om fas 0 visar att bilens mikrofon inte räcker.</p>
          <button className="big primary" onClick={() => setShowSettings(false)}>Klar</button>
        </section>
      </main>
    );
  }

  if (screen === "start") {
    return (
      <main className="app">
        <section className="panel stack">
          <h1 className="logo">LÅTKEDJAN</h1>
          <p className="definition">Två spelare, ett tema, fem liv. Föraren spelar med rösten.</p>
          <input value={names[0]} onChange={(event) => setNames([event.target.value, names[1]])} aria-label="Spelare 1" />
          <input value={names[1]} onChange={(event) => setNames([names[0], event.target.value])} aria-label="Spelare 2" />
          <p className="muted">Rekord: {state.record ? `${state.record.length} · ${state.record.theme}` : "inget ännu"}</p>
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
      <main className="app">
        <section className="panel stack">
          <p className="caption">{screen === "chain_broken" ? state.caption : "Nytt tema"}</p>
          {state.newRecord ? <p className="stamp ok">NYTT REKORD</p> : null}
          <div className="row">
            {(["latt", "medel", "svar", "blandat"] as const).map((level) => (
              <button key={level} className="big" onClick={() => setSettings({ ...settings, difficulty: level })}>
                {level === "latt" ? "Lätt" : level === "medel" ? "Medel" : level === "svar" ? "Svår" : "Blandat"}
              </button>
            ))}
          </div>
          <button className="big primary" disabled={busy} onClick={() => void chooseRandomTheme()}>Slumpa</button>
          <input value={themeDraft} onChange={(event) => setThemeDraft(event.target.value)} placeholder="Eget tema" />
          <div className="row">
            <button className="big" onClick={() => themeDraft && void submitCustomTheme(themeDraft)}>Eget tema</button>
            <button className="big" onClick={() => startListening("theme")}>Säg temat</button>
          </div>
          {themeWarning ? (
            <div>
              <p className="caption">Det temat kan vara för smalt. Köra ändå?</p>
              <button className="big" onClick={() => {
                dispatch({ type: "THEME_READY", theme: { name: themeWarning, definition: `Låtar som passar temat ${themeWarning}.` }, now: Date.now() });
                setThemeWarning(null);
              }}>Ja</button>
              <button className="big" onClick={() => setThemeWarning(null)}>Nej</button>
            </div>
          ) : null}
          {screen === "chain_broken" ? <button className="big" onClick={() => dispatch({ type: "NEW_CHAIN", now: Date.now() })}>Ny kedja</button> : null}
          <button className="big" onClick={() => void finishTrip()}>Vi är framme</button>
        </section>
      </main>
    );
  }

  if (screen === "summary") {
    return (
      <main className="app">
        <section className="panel stack">
          <h1 className="logo">LÅTKEDJAN</h1>
          <p className="caption">{state.caption}</p>
          <p>Kedjor: {state.chainsThisTrip}. Längsta kedja: {state.longestChainThisTrip}.</p>
          {state.players.map((name, index) => {
            const stats = state.tripStats[index];
            return (
              <p key={name}>
                {name}: {stats.approved} godkända, {stats.rejected} underkända, {stats.timeouts} tider, {stats.repeats} upprepningar, {stats.stars} stjärnor
              </p>
            );
          })}
          <button className="big primary" onClick={() => setState(initialState(state.record))}>Ny resa</button>
        </section>
      </main>
    );
  }

  return (
    <main className={`app ${state.phase === "paused" ? "paused" : ""}`} style={{ ["--player" as string]: playerColor }}>
      <header className="sign">
        <p className="theme-name">{state.theme?.name ?? "Låtkedjan"}</p>
        <p className="definition">{state.theme?.definition}</p>
        <div className="status">
          <span className="hearts">{hearts}</span>
          <span className="stars">★ {state.starsEarned}</span>
          <span className="chain">{state.chainLength}</span>
          <span>Rekord: {state.record?.length ?? 0}</span>
        </div>
      </header>
      <section className="stage">
        <div className="vinyl-wrap">
          <div className={`ring ${warn ? "warn" : ""}`} />
          <div className={`vinyl ${state.phase === "turn" || state.phase === "listening" ? "" : "still"} ${warn ? "warn" : ""}`}>
            <div className="label">{state.phase === "judging" ? "…" : seconds}</div>
          </div>
        </div>
        <div className="center">
          <p className="turn-label">{state.phase === "judging" ? "Domaren funderar" : "Din tur"}</p>
          <p className="player-name">{state.players[state.currentPlayer]}</p>
          {state.lastVerdict ? (
            <p className={`stamp ${state.lastVerdict.approved ? "ok" : "bad"}`}>
              {state.lastVerdict.approved ? "GODKÄNT" : "UNDERKÄNT"}
            </p>
          ) : null}
          <p className="caption">{state.caption}</p>
          <p className="live">{interim}</p>
          {!speechAvailable() || state.phase === "listening" || state.phase === "turn" ? (
            <form
              className="row"
              onSubmit={(event) => {
                event.preventDefault();
                if (!typed.trim()) return;
                if (state.phase === "turn") dispatch({ type: "ANSWER", now: Date.now() });
                void submitAnswer([typed.trim()]);
                setTyped("");
              }}
            >
              <input value={typed} onChange={(event) => setTyped(event.target.value)} placeholder="Skriv låten om rösten inte hörs" />
              <button className="big" type="submit">Skicka</button>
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
          <button className={`primary ${state.phase === "listening" ? "listening" : ""}`} onClick={() => dispatch({ type: "ANSWER", now: Date.now() })}>Svara</button>
          <button onClick={() => dispatch({ type: "PLAYING", now: Date.now() })}>Spelar</button>
          <button onClick={() => dispatch({ type: state.phase === "paused" ? "RESUME" : "PAUSE", now: Date.now() })}>
            {state.phase === "paused" ? "Fortsätt" : "Paus"}
          </button>
          <button onClick={() => void finishTrip()}>Vi är framme</button>
        </aside>
      </section>
      <footer className="footer">
        <span>
          {state.lastVerdict
            ? `${state.lastVerdict.title} · ${state.lastVerdict.artist} · ${state.lastVerdict.reason}`
            : "Ingen låt godkänd ännu"}
        </span>
        <button className="big" onClick={() => { cancelSpeech(); setShowSettings(true); }}>Inställningar</button>
      </footer>
    </main>
  );
}
