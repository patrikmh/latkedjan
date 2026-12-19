import type {
  Effect,
  GameConfig,
  GameEvent,
  GameState,
  PlayerId,
  PlayerStats,
  ReduceResult,
  SongRef,
} from "./types.ts";
import { songKey } from "./normalize.ts";

function songsWord(count: number): string {
  return count === 1 ? "låt" : "låtar";
}

const emptyStats = (): PlayerStats => ({
  approved: 0,
  rejected: 0,
  timeouts: 0,
  repeats: 0,
  stars: 0,
});

export function clampClockMs(lengthMs: number | null, config: GameConfig): number {
  if (lengthMs == null || !Number.isFinite(lengthMs) || lengthMs <= 0) {
    return config.CLOCK_MAX_S * 1000;
  }
  const min = config.CLOCK_MIN_S * 1000;
  const max = config.CLOCK_MAX_S * 1000;
  return Math.min(max, Math.max(min, lengthMs));
}

export function initialState(record: GameState["record"] = null): GameState {
  return {
    phase: "start",
    resumePhase: null,
    players: ["Spelare 1", "Spelare 2"],
    currentPlayer: 0,
    lives: 5,
    starsEarned: 0,
    chainLength: 0,
    chainSongs: [],
    chainsThisTrip: 0,
    longestChainThisTrip: 0,
    theme: null,
    playingSong: null,
    clockRemainingMs: 0,
    clockDurationMs: 0,
    clockRunning: false,
    lastTickAt: null,
    judgeFrozenMs: 0,
    speechStarted: false,
    graceUntil: null,
    lastVerdict: null,
    verdictVisible: false,
    verdictShownAt: null,
    tripStats: [emptyStats(), emptyStats()],
    record,
    newRecord: false,
    chainSurvivedTrip: false,
    caption: "",
    confirmPrompt: null,
    revealStartedAt: null,
    playingWaitStartedAt: null,
    playingReminded: false,
    tripSongs: [],
    overrulable: null,
  };
}

function other(player: PlayerId): PlayerId {
  return player === 0 ? 1 : 0;
}

function nameOf(state: GameState, player: PlayerId = state.currentPlayer): string {
  return state.players[player];
}

function clone(state: GameState): GameState {
  return structuredClone(state);
}

function playingPhases(phase: GameState["phase"]): boolean {
  return phase !== "start" && phase !== "summary" && phase !== "paused";
}

function armClock(state: GameState, durationMs: number, now: number, running: boolean): void {
  state.clockDurationMs = durationMs;
  state.clockRemainingMs = durationMs;
  state.clockRunning = running;
  state.lastTickAt = running ? now : null;
  state.graceUntil = null;
  state.speechStarted = false;
}

function freezeClock(state: GameState, now: number): void {
  advanceClock(state, now);
  state.clockRunning = false;
  state.lastTickAt = null;
}

function advanceClock(state: GameState, now: number): void {
  if (!state.clockRunning || state.lastTickAt == null) return;
  const elapsed = Math.max(0, now - state.lastTickAt);
  state.clockRemainingMs = Math.max(0, state.clockRemainingMs - elapsed);
  state.lastTickAt = now;
}

function fullClockForPlayingSong(state: GameState, config: GameConfig): number {
  if (!state.playingSong) return config.FIRST_TURN_CLOCK_S * 1000;
  return clampClockMs(state.playingSong.lengthMs, config);
}

function loseLife(
  state: GameState,
  config: GameConfig,
  now: number,
  reason: "rejected" | "timeout" | "repeat",
  effects: Effect[],
): void {
  const player = state.currentPlayer;
  state.overrulable = null;
  if (reason === "rejected") state.tripStats[player].rejected += 1;
  if (reason === "timeout") state.tripStats[player].timeouts += 1;
  if (reason === "repeat") state.tripStats[player].repeats += 1;
  state.lives = Math.max(0, state.lives - 1);
  state.clockRunning = false;
  state.lastTickAt = null;
  state.graceUntil = null;
  state.confirmPrompt = null;
  effects.push({ type: "stopListen" });

  const next = other(player);
  if (state.lives <= 0) {
    state.phase = "chain_broken";
    state.chainsThisTrip += 1;
    state.longestChainThisTrip = Math.max(state.longestChainThisTrip, state.chainLength);
    state.caption = `Kedjan bröts efter ${state.chainLength} ${songsWord(state.chainLength)}.`;
    effects.push({ type: "sound", name: "buzzer" });
    effects.push({ type: "sound", name: "broken" });
    effects.push({ type: "speak", text: `Kedjan bröts efter ${state.chainLength} ${songsWord(state.chainLength)}.` });
    const themeName = state.theme?.name ?? "";
    if (state.chainLength > (state.record?.length ?? 0)) {
      state.record = {
        length: state.chainLength,
        theme: themeName,
        achievedOn: new Date(now).toISOString().slice(0, 10),
      };
      state.newRecord = true;
      effects.push({ type: "sound", name: "record" });
      effects.push({ type: "speak", text: `Nytt rekord: ${state.chainLength} ${songsWord(state.chainLength)}!` });
    }
    return;
  }

  state.currentPlayer = next;
  state.phase = "turn";
  const clockMs =
    reason === "timeout"
      ? config.CLOCK_AFTER_TIMEOUT_S * 1000
      : fullClockForPlayingSong(state, config);
  armClock(state, clockMs, now, true);

  if (reason === "timeout") {
    state.caption = `Tiden är ute! Ett liv bort. Din tur, ${nameOf(state)}.`;
    effects.push({ type: "sound", name: "buzzer" });
    effects.push({
      type: "speak",
      text: `Tiden är ute! Ett liv bort. Din tur, ${nameOf(state)}.`,
    });
  } else if (reason === "repeat") {
    state.caption = `Den har redan spelats. Ett liv bort. Din tur, ${nameOf(state)}.`;
    effects.push({ type: "sound", name: "rejected" });
    effects.push({
      type: "speak",
      text: `Den har redan spelats. Ett liv bort. Din tur, ${nameOf(state)}.`,
    });
  }
  if (state.lives === 1) {
    effects.push({ type: "speak", text: "Sista livet!" });
  }
}

function beginTurnAfterApproval(state: GameState, config: GameConfig, now: number, effects: Effect[]): void {
  state.currentPlayer = other(state.currentPlayer);
  state.phase = "turn";
  const length = state.playingSong?.lengthMs ?? null;
  armClock(state, clampClockMs(length, config), now, true);
  state.caption = `Din tur, ${nameOf(state)}.`;
  state.verdictVisible = false;
  effects.push({ type: "speak", text: `Din tur, ${nameOf(state)}.` });
  effects.push({ type: "stopListen" });
}

function showVerdict(state: GameState, now: number): void {
  state.verdictVisible = true;
  state.verdictShownAt = now;
}

export function isRepeat(state: GameState, song: SongRef): boolean {
  const key = songKey(song.title, song.artist);
  return state.chainSongs.some((prev) => songKey(prev.title, prev.artist) === key);
}

export function reduce(prev: GameState, event: GameEvent, config: GameConfig): ReduceResult {
  const state = clone(prev);
  const effects: Effect[] = [];

  if (event.type === "RESTORE") {
    const restored = clone(event.state);
    if (typeof restored.verdictVisible !== "boolean") {
      restored.verdictVisible = Boolean(
        restored.lastVerdict?.approved &&
          (restored.phase === "waiting_playing" || restored.resumePhase === "waiting_playing"),
      );
    }
    if (restored.verdictShownAt === undefined) restored.verdictShownAt = null;
    if (!Array.isArray(restored.tripSongs)) restored.tripSongs = [...(restored.chainSongs ?? [])];
    if (restored.overrulable === undefined) restored.overrulable = null;
    if (restored.lastVerdict && !restored.lastVerdict.approved) restored.verdictVisible = false;
    if (restored.phase !== "start" && restored.phase !== "summary") {
      restored.resumePhase = restored.phase === "paused" ? restored.resumePhase : restored.phase;
      restored.phase = "paused";
      restored.clockRunning = false;
      restored.lastTickAt = null;
      restored.caption = "Paus";
    }
    return { state: restored, effects: [{ type: "stopListen" }] };
  }

  if (event.type === "START_TRIP") {
    const next = initialState(event.record);
    next.players = event.players;
    next.phase = "theme";
    next.currentPlayer = 0;
    next.caption = "Välj tema";
    return { state: next, effects };
  }

  if (event.type === "ARRIVED" && state.phase !== "start" && state.phase !== "summary") {
    const live = clone(state.phase === "paused" && state.resumePhase ? { ...state, phase: state.resumePhase } : state);
    freezeClock(live, event.now);
    live.chainSurvivedTrip = live.phase !== "chain_broken" && live.chainLength >= 0 && live.theme != null && live.lives > 0;
    if (live.theme && live.phase !== "chain_broken") {
      live.chainsThisTrip += 1;
      live.longestChainThisTrip = Math.max(live.longestChainThisTrip, live.chainLength);
      if (live.chainLength > (live.record?.length ?? 0)) {
        live.record = {
          length: live.chainLength,
          theme: live.theme.name,
          achievedOn: new Date(event.now).toISOString().slice(0, 10),
        };
        live.newRecord = true;
      }
    }
    live.phase = "summary";
    live.resumePhase = null;
    live.clockRunning = false;
    if (live.chainSurvivedTrip) {
      live.caption = `Kedjan klarade hela resan: ${live.chainLength} ${songsWord(live.chainLength)}!`;
      effects.push({
        type: "speak",
        text: `Kedjan klarade hela resan: ${live.chainLength} ${songsWord(live.chainLength)}!`,
      });
    } else {
      live.caption = "Vi är framme.";
    }
    effects.push({ type: "stopListen" });
    return { state: live, effects };
  }

  if (event.type === "PAUSE" && playingPhases(state.phase)) {
    freezeClock(state, event.now);
    state.resumePhase = state.phase;
    state.phase = "paused";
    state.caption = "Paus";
    if (state.lastVerdict && !state.lastVerdict.approved) state.verdictVisible = false;
    effects.push({ type: "stopListen" });
    return { state, effects };
  }

  if (event.type === "RESUME" && state.phase === "paused" && state.resumePhase) {
    state.phase = state.resumePhase;
    state.resumePhase = null;
    if (state.phase === "turn" || state.phase === "listening") {
      state.clockRunning = true;
      state.lastTickAt = event.now;
    }
    state.caption = state.phase === "turn" ? `Din tur, ${nameOf(state)}.` : state.caption;
    if (state.phase === "turn" && state.lastVerdict && !state.lastVerdict.approved) {
      state.verdictVisible = false;
    }
    if (state.phase === "listening") effects.push({ type: "listen", mode: "answer" });
    if (state.phase === "waiting_playing") effects.push({ type: "listen", mode: "playing" });
    if (state.phase === "confirming") effects.push({ type: "listen", mode: "confirm" });
    return { state, effects };
  }

  if (state.phase === "paused" || state.phase === "start" || state.phase === "summary") {
    return { state: prev, effects };
  }

  if (event.type === "TICK") {
    if (
      state.verdictVisible &&
      state.lastVerdict &&
      !state.lastVerdict.approved &&
      state.verdictShownAt != null &&
      event.now - state.verdictShownAt >= 1500
    ) {
      state.verdictVisible = false;
    }

    if (state.phase === "theme_reveal" && state.revealStartedAt != null) {
      const wait = config.THEME_REVEAL_DELAY_S * 1000;
      if (event.now - state.revealStartedAt >= wait) {
        state.phase = "turn";
        armClock(state, config.FIRST_TURN_CLOCK_S * 1000, event.now, true);
        state.caption = `Din tur, ${nameOf(state)}.`;
      }
      return { state, effects };
    }

    if (state.phase === "judging" || state.phase === "confirming") {
      if (state.lastTickAt != null) {
        state.judgeFrozenMs += Math.max(0, event.now - state.lastTickAt);
        state.lastTickAt = event.now;
      }
      return { state, effects };
    }

    if (state.phase === "waiting_playing" && state.playingWaitStartedAt != null && !state.playingReminded) {
      if (event.now - state.playingWaitStartedAt >= config.PLAYING_REMINDER_S * 1000) {
        state.playingReminded = true;
        state.caption = "Säg spelar när låten har börjat";
        effects.push({ type: "speak", text: "Säg spelar när låten har börjat" });
      }
      return { state, effects };
    }

    if ((state.phase === "turn" || state.phase === "listening") && state.clockRunning) {
      const before = state.clockRemainingMs;
      advanceClock(state, event.now);
      const warnMs = config.COUNTDOWN_WARN_S * 1000;
      const beepMs = config.COUNTDOWN_BEEP_S * 1000;
      const prevSec = Math.ceil(before / 1000);
      const nextSec = Math.ceil(state.clockRemainingMs / 1000);
      if (nextSec < prevSec && state.clockRemainingMs > 0) {
        if (state.clockRemainingMs <= beepMs) effects.push({ type: "sound", name: "beep" });
        else if (state.clockRemainingMs <= warnMs) effects.push({ type: "sound", name: "tick" });
      }
      if (state.clockRemainingMs <= 0) {
        if (state.phase === "listening" && state.speechStarted) {
          if (state.graceUntil == null) {
            state.graceUntil = event.now + config.SPEECH_GRACE_S * 1000;
            state.clockRemainingMs = 0;
          } else if (event.now >= state.graceUntil) {
            loseLife(state, config, event.now, "timeout", effects);
          }
        } else {
          loseLife(state, config, event.now, "timeout", effects);
        }
      }
    }
    return { state, effects };
  }

  if (event.type === "THEME_READY" && (state.phase === "theme" || state.phase === "chain_broken")) {
    state.theme = event.theme;
    state.lives = config.START_LIVES;
    state.chainLength = 0;
    state.chainSongs = [];
    state.playingSong = null;
    state.starsEarned = 0;
    state.newRecord = false;
    state.lastVerdict = null;
    state.verdictVisible = false;
    state.verdictShownAt = null;
    state.phase = "theme_reveal";
    state.revealStartedAt = event.now;
    state.clockRunning = false;
    state.caption = event.theme.name;
    effects.push({ type: "sound", name: "theme" });
    effects.push({
      type: "speak",
      text: `Nytt tema: ${event.theme.name}. ${nameOf(state)} börjar.`,
    });
    return { state, effects };
  }

  if (event.type === "REVEAL_DONE" && state.phase === "theme_reveal") {
    state.phase = "turn";
    armClock(state, config.FIRST_TURN_CLOCK_S * 1000, event.now, true);
    state.caption = `Din tur, ${nameOf(state)}.`;
    return { state, effects };
  }

  if (event.type === "NEW_CHAIN" && state.phase === "chain_broken") {
    state.phase = "theme";
    state.caption = "Välj tema";
    state.chainLength = 0;
    state.chainSongs = [];
    state.lives = config.START_LIVES;
    return { state, effects };
  }

  if (event.type === "ANSWER" && state.phase === "turn") {
    state.verdictVisible = false;
    state.overrulable = null;
    state.phase = "listening";
    state.speechStarted = false;
    state.caption = "Lyssnar…";
    effects.push({ type: "listen", mode: "answer" });
    return { state, effects };
  }

  if (event.type === "SPEECH_STARTED" && state.phase === "listening") {
    state.speechStarted = true;
    return { state, effects };
  }

  if (event.type === "SPEECH_FAILED" && state.phase === "listening") {
    state.phase = "turn";
    state.speechStarted = false;
    state.graceUntil = null;
    state.caption = `Din tur, ${nameOf(state)}.`;
    effects.push({ type: "stopListen" });
    return { state, effects };
  }

  if (
    event.type === "JUDGE_BEGIN" &&
    (state.phase === "turn" || state.phase === "listening" || state.phase === "confirming")
  ) {
    freezeClock(state, event.now);
    state.overrulable = null;
    state.phase = "judging";
    state.judgeFrozenMs = 0;
    state.lastTickAt = event.now;
    state.caption = "Domaren funderar";
    effects.push({ type: "stopListen" });
    return { state, effects };
  }

  if (event.type === "CONFIRM" && state.phase === "judging") {
    state.phase = "confirming";
    state.confirmPrompt = event.prompt;
    state.caption = event.prompt;
    state.lastTickAt = event.now;
    effects.push({ type: "speak", text: event.prompt });
    effects.push({ type: "listen", mode: "confirm" });
    return { state, effects };
  }

  if (event.type === "CONFIRM_YES" && state.phase === "confirming") {
    state.phase = "judging";
    state.confirmPrompt = null;
    state.caption = "Domaren funderar";
    effects.push({ type: "stopListen" });
    return { state, effects };
  }

  if (event.type === "CONFIRM_NO" && state.phase === "confirming") {
    effects.push({ type: "stopListen" });
    if (event.moreCandidates) {
      state.phase = "judging";
      state.caption = "Domaren funderar";
      return { state, effects };
    }
    state.phase = "turn";
    state.confirmPrompt = null;
    state.clockRunning = true;
    state.lastTickAt = event.now;
    state.caption = "Säg igen";
    effects.push({ type: "speak", text: "Säg igen" });
    return { state, effects };
  }

  if (event.type === "NOT_FOUND" && (state.phase === "judging" || state.phase === "turn")) {
    state.phase = "turn";
    state.clockRunning = true;
    state.lastTickAt = event.now;
    state.caption = "Jag hittar inte den låten. Försök igen.";
    effects.push({ type: "speak", text: "Jag hittar inte den låten. Försök igen." });
    return { state, effects };
  }

  if (event.type === "REPEAT" && (state.phase === "judging" || state.phase === "turn")) {
    state.lastVerdict = {
      title: event.song.title,
      artist: event.song.artist,
      reason: "Låten har redan spelats i kedjan.",
      approved: false,
      star: false,
    };
    showVerdict(state, event.now);
    loseLife(state, config, event.now, "repeat", effects);
    return { state, effects };
  }

  if (
    (event.type === "VERDICT" || event.type === "JUDGE_TIMEOUT") &&
    (state.phase === "judging" || state.phase === "turn")
  ) {
    if (state.judgeFrozenMs > config.JUDGE_PAUSE_MAX_S * 1000) {
      effects.push({ type: "log", message: "judge_pause_exceeded" });
    }
    const song = event.song;
    const approved = event.type === "JUDGE_TIMEOUT" ? true : event.approved;
    const star = event.type === "JUDGE_TIMEOUT" ? false : event.star;
    const reason =
      event.type === "JUDGE_TIMEOUT" ? "Domaren hann inte svara, så låten godkändes." : event.reason;
    if (event.type === "JUDGE_TIMEOUT") {
      effects.push({ type: "log", message: "judge_timeout_approved" });
    }

    if (!approved) {
      state.lastVerdict = {
        title: song.title,
        artist: song.artist,
        reason,
        approved: false,
        star: false,
      };
      showVerdict(state, event.now);
      const rejectedBy = state.currentPlayer;
      const nextName = nameOf(state, other(state.currentPlayer));
      loseLife(state, config, event.now, "rejected", effects);
      state.overrulable = state.lives > 0 ? { song, player: rejectedBy } : null;
      if (state.lives > 0) {
        state.caption = `Underkänt. ${reason} Din tur, ${nextName}.`;
        effects.push({ type: "sound", name: "rejected" });
        effects.push({ type: "speak", text: `Underkänt. ${reason} Din tur, ${nextName}.` });
      }
      return { state, effects };
    }

    approveSong(state, config, song, star, reason, event.now, effects);
    return { state, effects };
  }

  if (event.type === "OVERRULE" && state.phase === "turn" && state.overrulable) {
    const { song, player } = state.overrulable;
    state.overrulable = null;
    state.lives = Math.min(config.MAX_LIVES, state.lives + 1);
    state.tripStats[player].rejected = Math.max(0, state.tripStats[player].rejected - 1);
    state.currentPlayer = player;
    effects.push({ type: "log", message: "judge_overruled" });
    approveSong(state, config, song, false, "Ni körde över domaren.", event.now, effects);
    return { state, effects };
  }

  if (event.type === "PLAYING" && state.phase === "waiting_playing") {
    beginTurnAfterApproval(state, config, event.now, effects);
    return { state, effects };
  }

  return { state: prev, effects };
}

function approveSong(
  state: GameState,
  config: GameConfig,
  song: SongRef,
  star: boolean,
  reason: string,
  now: number,
  effects: Effect[],
): void {
  state.overrulable = null;
  state.chainSongs.push(song);
  state.tripSongs.push(song);
  state.chainLength += 1;
  state.tripStats[state.currentPlayer].approved += 1;
  let awardedStar = false;
  if (star) {
    state.tripStats[state.currentPlayer].stars += 1;
    state.starsEarned += 1;
    if (state.lives < config.MAX_LIVES) {
      state.lives += 1;
      awardedStar = true;
    }
  }
  state.playingSong = song;
  const nextClock = clampClockMs(song.lengthMs, config);
  state.clockDurationMs = nextClock;
  state.clockRemainingMs = nextClock;
  state.lastVerdict = {
    title: song.title,
    artist: song.artist,
    reason,
    approved: true,
    star: awardedStar || star,
  };
  showVerdict(state, now);
  state.phase = "waiting_playing";
  state.clockRunning = false;
  state.playingWaitStartedAt = now;
  state.playingReminded = false;
  const short = reason.replace(/[.!]+$/u, "");
  state.caption = `Godkänt! ${short}. Säg till bilen: spela ${song.title} med ${song.artist}.`;
  effects.push({ type: "sound", name: "approved" });
  effects.push({
    type: "speak",
    text: `Godkänt! ${short}. Säg till bilen: spela ${song.title} med ${song.artist}.`,
  });
  if (star) {
    effects.push({ type: "sound", name: "star" });
    effects.push({ type: "speak", text: "Stilstjärna! Ni får ett liv tillbaka." });
  }
  effects.push({ type: "listen", mode: "playing" });
}

export function snapshotForStorage(state: GameState): GameState {
  return clone(state);
}
