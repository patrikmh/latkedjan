export type PlayerId = 0 | 1;

export type Phase =
  | "start"
  | "theme"
  | "theme_reveal"
  | "turn"
  | "listening"
  | "judging"
  | "confirming"
  | "waiting_playing"
  | "chain_broken"
  | "paused"
  | "summary";

export type ListenMode = "answer" | "playing" | "confirm" | "theme";

export type SoundName =
  | "tick"
  | "beep"
  | "buzzer"
  | "approved"
  | "rejected"
  | "star"
  | "theme"
  | "broken"
  | "record";

export interface SongRef {
  title: string;
  artist: string;
  lengthMs: number | null;
}

export interface PlayerStats {
  approved: number;
  rejected: number;
  timeouts: number;
  repeats: number;
  stars: number;
}

export interface RecordEntry {
  length: number;
  theme: string;
  achievedOn: string;
}

export interface ThemeChoice {
  name: string;
  definition: string;
}

export interface GameConfig {
  START_LIVES: number;
  MAX_LIVES: number;
  CLOCK_MIN_S: number;
  CLOCK_MAX_S: number;
  CLOCK_AFTER_TIMEOUT_S: number;
  FIRST_TURN_CLOCK_S: number;
  JUDGE_PAUSE_MAX_S: number;
  STAR_TARGET_RATE: number;
  COUNTDOWN_WARN_S: number;
  COUNTDOWN_BEEP_S: number;
  THEME_REVEAL_DELAY_S: number;
  SPEECH_GRACE_S: number;
  CONFIRM_SILENCE_S: number;
  PLAYING_REMINDER_S: number;
  ANSWER_LISTEN_S: number;
}

export interface GameState {
  phase: Phase;
  resumePhase: Phase | null;
  players: [string, string];
  currentPlayer: PlayerId;
  lives: number;
  starsEarned: number;
  chainLength: number;
  chainSongs: SongRef[];
  chainsThisTrip: number;
  longestChainThisTrip: number;
  theme: ThemeChoice | null;
  playingSong: SongRef | null;
  clockRemainingMs: number;
  clockDurationMs: number;
  clockRunning: boolean;
  lastTickAt: number | null;
  judgeFrozenMs: number;
  speechStarted: boolean;
  graceUntil: number | null;
  lastVerdict: {
    title: string;
    artist: string;
    reason: string;
    approved: boolean;
    star: boolean;
  } | null;
  verdictVisible: boolean;
  verdictShownAt: number | null;
  tripStats: [PlayerStats, PlayerStats];
  record: RecordEntry | null;
  newRecord: boolean;
  chainSurvivedTrip: boolean;
  caption: string;
  confirmPrompt: string | null;
  revealStartedAt: number | null;
  playingWaitStartedAt: number | null;
  playingReminded: boolean;
  /** Every approved song this trip, across chains, for the summary. */
  tripSongs: SongRef[];
  /** The last rejected song while the players may still overrule the judge. */
  overrulable: { song: SongRef; player: PlayerId } | null;
}

export type GameEvent =
  | { type: "START_TRIP"; players: [string, string]; now: number; record: RecordEntry | null }
  | { type: "THEME_READY"; theme: ThemeChoice; now: number }
  | { type: "REVEAL_DONE"; now: number }
  | { type: "TICK"; now: number }
  | { type: "ANSWER"; now: number }
  | { type: "SPEECH_STARTED"; now: number }
  | { type: "SPEECH_FAILED"; now: number }
  | { type: "JUDGE_BEGIN"; now: number }
  | { type: "NOT_FOUND"; now: number }
  | { type: "CONFIRM"; prompt: string; now: number }
  | { type: "CONFIRM_YES"; now: number }
  | { type: "CONFIRM_NO"; now: number; moreCandidates: boolean }
  | { type: "REPEAT"; song: SongRef; now: number }
  | {
      type: "VERDICT";
      song: SongRef;
      approved: boolean;
      star: boolean;
      reason: string;
      now: number;
    }
  | { type: "JUDGE_TIMEOUT"; song: SongRef; now: number }
  | { type: "PLAYING"; now: number }
  | { type: "OVERRULE"; now: number }
  | { type: "PAUSE"; now: number }
  | { type: "RESUME"; now: number }
  | { type: "ARRIVED"; now: number }
  | { type: "NEW_CHAIN"; now: number }
  | { type: "RESTORE"; state: GameState; now: number };

export type Effect =
  | { type: "speak"; text: string }
  | { type: "sound"; name: SoundName }
  | { type: "listen"; mode: ListenMode }
  | { type: "stopListen" }
  | { type: "log"; message: string };

export interface ReduceResult {
  state: GameState;
  effects: Effect[];
}
