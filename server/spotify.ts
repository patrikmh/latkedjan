import crypto from "node:crypto";
import { normalizeArtist, normalizeTitle } from "../shared/normalize.ts";

const SPOTIFY_COOKIE = "latkedjan_spotify";
const STATE_COOKIE = "latkedjan_spotify_state";
const SCOPES = "user-modify-playback-state user-read-playback-state user-read-private";

export interface SpotifyTrack {
  uri: string;
  title: string;
  artist: string;
  album?: string | null;
  image?: string | null;
  durationMs?: number | null;
}

/** A failed Spotify call, with the HTTP status so callers can tell auth, quota and outage apart. */
export class SpotifyError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterS: number | null;

  constructor(status: number, code: string, retryAfterS: number | null = null) {
    super(code);
    this.name = "SpotifyError";
    this.status = status;
    this.code = code;
    this.retryAfterS = retryAfterS;
  }
}

async function fail(response: Response, code: string): Promise<never> {
  const retry = Number(response.headers.get("retry-after"));
  let detail = code;
  try {
    const body = (await response.json()) as { error?: string | { message?: string; reason?: string } };
    if (typeof body.error === "string") detail = body.error;
    else if (body.error?.reason) detail = body.error.reason;
    else if (body.error?.message) detail = `${code}: ${body.error.message}`;
  } catch {
    // Empty or non-JSON body: keep the code.
  }
  throw new SpotifyError(response.status, detail, Number.isFinite(retry) && retry > 0 ? retry : null);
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
  const json = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
  };
  if (!response.ok || !json.access_token) {
    throw new SpotifyError(response.status || 500, json.error || "spotify_token");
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

export async function freshTokens(current: TokenSet, force = false): Promise<TokenSet> {
  if (!force && current.expiresAt > Date.now()) return current;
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

/** App token (Client Credentials): public catalogue only, used for covers and lengths before anyone connects. */
let appToken: { access: string; expiresAt: number } | null = null;

export async function appAccessToken(): Promise<string> {
  if (appToken && appToken.expiresAt > Date.now()) return appToken.access;
  const tokens = await tokenRequest(new URLSearchParams({ grant_type: "client_credentials" }));
  appToken = { access: tokens.access, expiresAt: tokens.expiresAt };
  return tokens.access;
}

export function forgetAppToken(): void {
  appToken = null;
}

export async function spotifyProfile(access: string): Promise<{ name: string; premium: boolean }> {
  const response = await spotifyFetch(access, "/me");
  if (!response.ok) await fail(response, "spotify_profile");
  const json = (await response.json()) as { display_name?: string; product?: string };
  return { name: json.display_name || "Spotify", premium: json.product === "premium" };
}

/** Medium cover (about 300 px) when there is one: sharp on the label without a large download. */
export function pickImage(images: { url: string; width?: number | null }[] | undefined): string | null {
  if (!images?.length) return null;
  const sized = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sized.find((image) => (image.width ?? 0) >= 280) ?? sized[sized.length - 1]).url;
}

export async function findTrack(
  access: string,
  title: string,
  artist: string,
  market: string = "from_token",
): Promise<SpotifyTrack | null> {
  const url = new URL("https://api.spotify.com/v1/search");
  url.searchParams.set("q", searchQuery(title, artist));
  url.searchParams.set("type", "track");
  url.searchParams.set("limit", "5");
  url.searchParams.set("market", market);
  const response = await fetch(url, { headers: { Authorization: `Bearer ${access}` } });
  if (!response.ok) await fail(response, "spotify_search");
  const json = (await response.json()) as {
    tracks?: {
      items?: {
        uri: string;
        name: string;
        duration_ms?: number;
        artists?: { name: string }[];
        album?: { name?: string; images?: { url: string; width?: number | null }[] };
      }[];
    };
  };
  const tracks = (json.tracks?.items ?? []).map((item) => ({
    uri: item.uri,
    title: item.name,
    artist: item.artists?.[0]?.name ?? "",
    album: item.album?.name ?? null,
    image: pickImage(item.album?.images),
    durationMs: item.duration_ms ?? null,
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
  if (!response.ok) await fail(response, "spotify_devices");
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
    if (!transfer.ok && transfer.status !== 204) await fail(transfer, "spotify_transfer");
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
  if (!play.ok && play.status !== 204) await fail(play, "spotify_play");
  return { device: chosen.name };
}

export async function pausePlayback(access: string): Promise<void> {
  const response = await spotifyFetch(access, "/me/player/pause", { method: "PUT" });
  if (response.status === 404 || response.status === 403) return;
  if (!response.ok && response.status !== 204) await fail(response, "spotify_pause");
}

/** Continue whatever the active device was playing (no body), as after a game pause. */
export async function resumePlayback(access: string): Promise<void> {
  const response = await spotifyFetch(access, "/me/player/play", { method: "PUT" });
  if (response.status === 404 || response.status === 403) return;
  if (!response.ok && response.status !== 204) await fail(response, "spotify_resume");
}

export interface PlaybackState {
  playing: boolean;
  uri: string | null;
  progressMs: number;
  durationMs: number | null;
  device: string | null;
}

/** What the account is playing right now; null when nothing is active (204). */
export async function playbackState(access: string): Promise<PlaybackState | null> {
  const response = await spotifyFetch(access, "/me/player?additional_types=track");
  if (response.status === 204) return null;
  if (!response.ok) await fail(response, "spotify_state");
  const json = (await response.json()) as {
    is_playing?: boolean;
    progress_ms?: number | null;
    item?: { uri?: string; duration_ms?: number } | null;
    device?: { name?: string } | null;
  };
  return {
    playing: Boolean(json.is_playing),
    uri: json.item?.uri ?? null,
    progressMs: json.progress_ms ?? 0,
    durationMs: json.item?.duration_ms ?? null,
    device: json.device?.name ?? null,
  };
}
