import type { GameState } from "../shared/types.ts";

const TRIP_KEY = "latkedjan.trip";
const STATS_KEY = "latkedjan.stats";
const NAMES_KEY = "latkedjan.names";
const SETTINGS_KEY = "latkedjan.settings";

export interface LocalStats {
  players: [
    { name: string; approved: number; rejected: number; timeouts: number; repeats: number; stars: number },
    { name: string; approved: number; rejected: number; timeouts: number; repeats: number; stars: number },
  ];
  record: { length: number; theme: string; achievedOn: string } | null;
}

export interface Settings {
  effectsVolume: number;
  voiceVolume: number;
  effectsEnabled: boolean;
  difficulty: "latt" | "medel" | "svar" | "blandat";
}

export function loadTrip(): GameState | null {
  const raw = localStorage.getItem(TRIP_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GameState;
  } catch {
    return null;
  }
}

export function saveTrip(state: GameState): void {
  localStorage.setItem(TRIP_KEY, JSON.stringify(state));
}

export function clearTrip(): void {
  localStorage.removeItem(TRIP_KEY);
}

export function loadNames(): [string, string] {
  const raw = localStorage.getItem(NAMES_KEY);
  if (!raw) return ["Spelare 1", "Spelare 2"];
  try {
    const parsed = JSON.parse(raw) as [string, string];
    return parsed;
  } catch {
    return ["Spelare 1", "Spelare 2"];
  }
}

export function saveNames(names: [string, string]): void {
  localStorage.setItem(NAMES_KEY, JSON.stringify(names));
}

export function loadStats(): LocalStats | null {
  const raw = localStorage.getItem(STATS_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LocalStats;
  } catch {
    return null;
  }
}

export function saveStats(stats: LocalStats): void {
  localStorage.setItem(STATS_KEY, JSON.stringify(stats));
}

export function loadSettings(): Settings {
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (!raw) return { effectsVolume: 0.7, voiceVolume: 1, effectsEnabled: true, difficulty: "blandat" };
  try {
    return { effectsVolume: 0.7, voiceVolume: 1, effectsEnabled: true, difficulty: "blandat", ...JSON.parse(raw) };
  } catch {
    return { effectsVolume: 0.7, voiceVolume: 1, effectsEnabled: true, difficulty: "blandat" };
  }
}

export function saveSettings(settings: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

const THEMES_KEY = "latkedjan-played-themes";

/** Every theme played in this car, newest first. Kept here too because the free server forgets on restart. */
export function loadPlayedThemes(): string[] {
  try {
    const raw = localStorage.getItem(THEMES_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function rememberPlayedTheme(theme: string): void {
  const name = theme.trim();
  if (!name) return;
  const list = [name, ...loadPlayedThemes().filter((item) => item.toLowerCase() !== name.toLowerCase())].slice(0, 400);
  try {
    localStorage.setItem(THEMES_KEY, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the server list still helps.
  }
}
