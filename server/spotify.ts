import crypto from "node:crypto";
import { normalizeArtist, normalizeTitle } from "../shared/normalize.ts";

const SPOTIFY_COOKIE = "latkedjan_spotify";
const STATE_COOKIE = "latkedjan_spotify_state";
const SCOPES = "user-modify-playback-state user-read-playback-state user-read-private";

export interface SpotifyTrack {
  uri: string;
  title: string;
  artist: string;
}

interface TokenSet {
  access: string;
  refresh: string;
  expiresAt: number;
}

export function spotifyConfigured(): boolean {
  return Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
}

export function spotifyCookieName(): string {
  return SPOTIFY_COOKIE;
}

export function spotifyStateCookieName(): string {
  return STATE_COOKIE;
}

function secretKey(): Buffer {
  return crypto.createHash("sha256").update(process.env.SESSION_SECRET || "latkedjan-dev-secret").digest();
}

export function sealSpotifySession(tokens: TokenSet): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secretKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(tokens), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

export function openSpotifySession(value: string | undefined): TokenSet | null {
  if (!value) return null;
  try {
    const raw = Buffer.from(value, "base64url");
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", secretKey(), iv);
    decipher.setAuthTag(tag);
    const parsed = JSON.parse(Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8")) as TokenSet;
    if (!parsed.refresh || !parsed.access || !parsed.expiresAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function searchQuery(title: string, artist: string): string {
  const cleanTitle = title.replace(/["']/g, " ").trim();
  const cleanArtist = artist.replace(/["']/g, " ").trim();
  if (!cleanArtist || /^okänd artist$/i.test(cleanArtist)) return `track:${cleanTitle}`;
  return `track:${cleanTitle} artist:${cleanArtist}`;
}

export function pickTrack(title: string, artist: string, tracks: SpotifyTrack[]): SpotifyTrack | null {
  const wantTitle = normalizeTitle(title);
  const wantArtist = normalizeArtist(artist);
  const knownArtist = Boolean(wantArtist) && wantArtist !== "okand artist";
  const ranked = tracks
    .map((track) => {
      const gotTitle = normalizeTitle(track.title);
      const gotArtist = normalizeArtist(track.artist);
      let score = 0;
      if (gotTitle === wantTitle) score += 4;
      else if (gotTitle.includes(wantTitle) || wantTitle.includes(gotTitle)) score += 2;
      if (knownArtist && (gotArtist === wantArtist || gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist))) score += 3;
      return { track, score };
    })
    .filter((item) => item.score >= (knownArtist ? 5 : 4))
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.track ?? null;
}

function basicAuth(): string {
  const id = process.env.SPOTIFY_CLIENT_ID ?? "";
  const secret = process.env.SPOTIFY_CLIENT_SECRET ?? "";
  return Buffer.from(`${id}:${secret}`).toString("base64");
}

export function redirectUri(proto: string, host: string): string {
  return `${proto}://${host}/api/spotify/callback`;
}

export function authorizeUrl(redirect: string, state: string): string {
  const url = new URL("https://accounts.spotify.com/authorize");
  url.searchParams.set("client_id", process.env.SPOTIFY_CLIENT_ID ?? "");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirect);
  url.searchParams.set("state", state);
  url.searchParams.set("scope", SCOPES);
  return url.toString();
}

async function tokenRequest(body: URLSearchParams): Promise<TokenSet> {
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const json = (await response.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!response.ok || !json.access_token) {
    throw new Error(json.error || "spotify_token");
  }
  return {
    access: json.access_token,
    refresh: json.refresh_token ?? "",
    expiresAt: Date.now() + Math.max(30, (json.expires_in ?? 3600) - 60) * 1000,
  };
}

export async function exchangeCode(code: string, redirect: string): Promise<TokenSet> {
  const tokens = await tokenRequest(
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirect,
    }),
  );
  if (!tokens.refresh) throw new Error("spotify_refresh_missing");
  return tokens;
}

export async function freshTokens(current: TokenSet): Promise<TokenSet> {
  if (current.expiresAt > Date.now()) return current;
  const next = await tokenRequest(
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: current.refresh,
    }),
  );
  return { ...next, refresh: next.refresh || current.refresh };
}

async function spotifyFetch(access: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`https://api.spotify.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${access}`,
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });
}

export async function spotifyProfile(access: string): Promise<{ name: string; premium: boolean }> {
  const response = await spotifyFetch(access, "/me");
  if (!response.ok) throw new Error("spotify_profile");
  const json = (await response.json()) as { display_name?: string; product?: string };
  return { name: json.display_name || "Spotify", premium: json.product === "premium" };
}

export async function findTrack(access: string, title: string, artist: string): Promise<SpotifyTrack | null> {
  const url = new URL("https://api.spotify.com/v1/search");
  url.searchParams.set("q", searchQuery(title, artist));
  url.searchParams.set("type", "track");
  url.searchParams.set("limit", "5");
  const response = await fetch(url, { headers: { Authorization: `Bearer ${access}` } });
  if (!response.ok) throw new Error("spotify_search");
  const json = (await response.json()) as {
    tracks?: { items?: { uri: string; name: string; artists?: { name: string }[] }[] };
  };
  const tracks = (json.tracks?.items ?? []).map((item) => ({
    uri: item.uri,
    title: item.name,
    artist: item.artists?.[0]?.name ?? "",
  }));
  return pickTrack(title, artist, tracks);
}

interface Device {
  id: string | null;
  is_active: boolean;
  is_restricted: boolean;
  name: string;
}

async function devices(access: string): Promise<Device[]> {
  const response = await spotifyFetch(access, "/me/player/devices");
  if (!response.ok) throw new Error("spotify_devices");
  const json = (await response.json()) as { devices?: Device[] };
  return (json.devices ?? []).filter((device) => device.id && !device.is_restricted);
}

export async function playTrack(access: string, uri: string): Promise<{ device: string }> {
  const available = await devices(access);
  const chosen = available.find((device) => device.is_active) ?? available[0];
  if (!chosen?.id) {
    const error = new Error("no_device");
    error.name = "NoDevice";
    throw error;
  }
  if (!chosen.is_active) {
    const transfer = await spotifyFetch(access, "/me/player", {
      method: "PUT",
      body: JSON.stringify({ device_ids: [chosen.id], play: false }),
    });
    if (transfer.status === 403) {
      const error = new Error("premium_required");
      error.name = "PremiumRequired";
      throw error;
    }
    if (!transfer.ok && transfer.status !== 204) throw new Error("spotify_transfer");
  }
  const play = await spotifyFetch(access, `/me/player/play?device_id=${encodeURIComponent(chosen.id)}`, {
    method: "PUT",
    body: JSON.stringify({ uris: [uri], position_ms: 0 }),
  });
  if (play.status === 403) {
    const error = new Error("premium_required");
    error.name = "PremiumRequired";
    throw error;
  }
  if (play.status === 404) {
    const error = new Error("no_device");
    error.name = "NoDevice";
    throw error;
  }
  if (!play.ok && play.status !== 204) throw new Error("spotify_play");
  return { device: chosen.name };
}

export async function pausePlayback(access: string): Promise<void> {
  const response = await spotifyFetch(access, "/me/player/pause", { method: "PUT" });
  if (response.status === 404 || response.status === 403) return;
  if (!response.ok && response.status !== 204) throw new Error("spotify_pause");
}
