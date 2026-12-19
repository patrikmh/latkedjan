import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import websocket from "@fastify/websocket";
import { addTripStats, logSpike, readStats, readThemeHistory, recordThemeHistory, rememberTheme } from "./db.ts";
import { findRepeat, identifySong, judgeSong, lyricsFor, parseUtterance, splitTitleArtist } from "./judge.ts";
import { randomTheme, themeKey, validateTheme, type Difficulty } from "./themes.ts";
import { synthesize, transcribe, voiceConfig } from "./elevenlabs.ts";
import {
  appAccessToken,
  authorizeUrl,
  exchangeCode,
  findTrack,
  forgetAppToken,
  freshTokens,
  openSpotifySession,
  pausePlayback,
  playbackState,
  playTrack,
  redirectUri,
  resumePlayback,
  sealSpotifySession,
  SpotifyError,
  spotifyConfigured,
  spotifyCookieName,
  spotifyProfile,
  spotifyStateCookieName,
} from "./spotify.ts";
import type { SongRef } from "../shared/types.ts";

const PORT = Number(process.env.PORT || 8787);
const PIN = process.env.APP_PIN || "2468";
const SECRET = process.env.SESSION_SECRET || "latkedjan-dev-secret";
const COOKIE = "latkedjan_session";

interface PendingAnswer {
  theme: string;
  definition: string;
  motivation: string | null;
  chain: SongRef[];
  candidates: { title: string; artist: string }[];
  index: number;
  parsedSure: boolean;
}

const pending = new Map<string, PendingAnswer>();
const hits = new Map<string, number[]>();

function sign(value: string): string {
  return crypto.createHmac("sha256", SECRET).update(value).digest("hex");
}

function makeSession(): string {
  const value = `${Date.now()}.${crypto.randomBytes(8).toString("hex")}`;
  return `${value}.${sign(value)}`;
}

function validSession(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const value = `${parts[0]}.${parts[1]}`;
  const expected = sign(value);
  try {
    return crypto.timingSafeEqual(Buffer.from(parts[2]), Buffer.from(expected));
  } catch {
    return false;
  }
}

function rateLimited(ip: string, bucket = "answer", limit = 30): boolean {
  const now = Date.now();
  const id = `${bucket}:${ip}`;
  const windowHits = (hits.get(id) ?? []).filter((stamp) => now - stamp < 60_000);
  if (windowHits.length >= limit) {
    hits.set(id, windowHits);
    return true;
  }
  windowHits.push(now);
  hits.set(id, windowHits);
  return false;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

async function finishAnswer(pendingAnswer: PendingAnswer, candidate: { title: string; artist: string }) {
  const identified = await identifySong({
    title: candidate.title,
    artist: candidate.artist || null,
    description: null,
    motivation: pendingAnswer.motivation,
    candidates: [candidate],
    confidence: 0.9,
    sure_exists: pendingAnswer.parsedSure,
  });
  if (!identified.song) return { status: "not_found" as const };

  const song = identified.song;
  const repeated = findRepeat(pendingAnswer.chain, song, null);
  if (repeated) return { status: "repeat" as const, song };

  const started = Date.now();
  // One retry for a failed judge call, so a single network hiccup does not
  // trigger the timeout approval. Only retried while there is time left.
  const judgeWithRetry = async (input: Parameters<typeof judgeSong>[0]) => {
    try {
      return await judgeSong(input);
    } catch (error) {
      if (Date.now() - started > 5000) throw error;
      console.warn("judge_retry", error instanceof Error ? error.message : error);
      return judgeSong(input);
    }
  };
  let verdict = await judgeWithRetry({
    theme: pendingAnswer.theme,
    definition: pendingAnswer.definition,
    song,
    motivation: pendingAnswer.motivation,
    chain: pendingAnswer.chain,
    lyrics: null,
    allowNeedsLyrics: true,
    webSearch: false,
    timeoutMs: 4000,
  });

  if (verdict.verdict === "needs_lyrics" && Date.now() - started < 9000) {
    const lyrics = await lyricsFor(song);
    verdict = await judgeWithRetry({
      theme: pendingAnswer.theme,
      definition: pendingAnswer.definition,
      song,
      motivation: pendingAnswer.motivation,
      chain: pendingAnswer.chain,
      lyrics,
      allowNeedsLyrics: false,
      webSearch: !lyrics,
      timeoutMs: 4000,
    });
  }

  if (verdict.verdict === "needs_lyrics") {
    verdict = { ...verdict, verdict: "approved", reason: "Tveksamt fall godkänns.", reason_short: "Tveksamt, godkänt." };
  }

  const cover = findRepeat(pendingAnswer.chain, song, verdict.same_song_as);
  if (cover && verdict.same_song_as) return { status: "repeat" as const, song };

  return {
    status: "verdict" as const,
    song,
    verdict: {
      verdict: verdict.verdict,
      reason: verdict.reason,
      reason_short: verdict.reason_short,
      star: verdict.star,
      basis: verdict.basis,
    },
  };
}

const app = Fastify({ logger: true });
await app.register(cookie);
await app.register(websocket);

app.get("/api/health", async () => ({ ok: true, service: "latkedjan" }));

app.post("/api/session", async (request, reply) => {
  const body = request.body as { pin?: string };
  if (!body?.pin || body.pin !== PIN) return reply.code(401).send({ error: "Fel PIN" });
  const token = makeSession();
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });
  return { ok: true };
});

app.addHook("preHandler", async (request, reply) => {
  if (!request.url.startsWith("/api/")) return;
  if (request.url.startsWith("/api/health") || request.url.startsWith("/api/session")) return;
  if (!validSession(request.cookies[COOKIE])) return reply.code(401).send({ error: "unauthorized" });
});

app.post("/api/answer", async (request, reply) => {
  if (rateLimited(request.ip)) return reply.code(429).send({ error: "rate_limited" });
  const body = request.body as {
    alternatives?: string[];
    theme?: string;
    definition?: string;
    chain?: SongRef[];
  };
  const alternatives = (body.alternatives ?? []).map((item) => item.trim()).filter(Boolean).slice(0, 3);
  if (!alternatives.length || !body.theme) return reply.code(400).send({ error: "missing_answer" });

  const deadline = Date.now() + 10_000;
  try {
    const parsed = await withTimeout(parseUtterance(alternatives, body.theme, 3500), 4000);
    const chain = body.chain ?? [];
    if (!parsed.artist && parsed.candidates.length >= 2) {
      const id = crypto.randomUUID();
      pending.set(id, {
        theme: body.theme,
        definition: body.definition ?? "",
        motivation: parsed.motivation,
        chain,
        candidates: parsed.candidates,
        index: 0,
        parsedSure: parsed.sure_exists,
      });
      const candidate = parsed.candidates[0];
      return { status: "confirm", answerId: id, candidate };
    }

    const identified = await identifySong(parsed);
    if (!identified.song) return { status: "not_found" };
    const result = await withTimeout(
      finishAnswer(
        {
          theme: body.theme,
          definition: body.definition ?? "",
          motivation: parsed.motivation,
          chain,
          candidates: identified.candidates,
          index: 0,
          parsedSure: parsed.sure_exists,
        },
        { title: identified.song.title, artist: identified.song.artist },
      ),
      Math.max(500, deadline - Date.now()),
    );
    return result;
  } catch (error) {
    request.log.error({ err: error, stage: "answer" }, "judge_unavailable_timeout_approval");
    const fallback = splitTitleArtist(alternatives[0]);
    return {
      status: "verdict",
      song: { title: fallback.title || alternatives[0], artist: fallback.artist ?? "Okänd artist", lengthMs: null },
      verdict: {
        verdict: "approved",
        reason: "Domaren hann inte svara, så låten godkändes.",
        reason_short: "Godkänt efter tidsgräns.",
        star: false,
        basis: "none",
      },
    };
  }
});

app.post("/api/answer/:id/confirm", async (request, reply) => {
  const { id } = request.params as { id: string };
  const body = request.body as { accept?: boolean };
  const item = pending.get(id);
  if (!item) return reply.code(404).send({ error: "unknown_answer" });
  if (body.accept !== false) {
    pending.delete(id);
    const candidate = item.candidates[item.index];
    return finishAnswer(item, candidate);
  }
  item.index += 1;
  if (item.index >= item.candidates.length) {
    pending.delete(id);
    return { status: "not_found" };
  }
  return { status: "confirm", answerId: id, candidate: item.candidates[item.index] };
});

// The full theme history started after the short list of recent themes: carry those over once.
if (readThemeHistory(1).length === 0) {
  for (const theme of [...readStats().recentThemes].reverse()) recordThemeHistory(themeKey(theme), theme, null, null);
}

app.post("/api/theme/random", async (request, reply) => {
  const body = request.body as { difficulty?: Difficulty; played?: unknown };
  // The car keeps its own list, which survives when the free server forgets its database.
  const played = Array.isArray(body.played)
    ? body.played.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 400)
    : [];
  const known = new Set(readThemeHistory(1000).map((entry) => themeKey(entry.theme)));
  for (const theme of [...played].reverse()) {
    const key = themeKey(theme);
    if (key && !known.has(key)) {
      recordThemeHistory(key, theme.trim(), null, null);
      known.add(key);
    }
  }
  try {
    const theme = await randomTheme(body.difficulty ?? "blandat", readThemeHistory());
    rememberTheme(theme.theme);
    recordThemeHistory(themeKey(theme.theme), theme.theme, theme.definition, theme.kind);
    return { theme: theme.theme, definition: theme.definition, short: theme.short, difficulty: theme.difficulty, category: theme.kind };
  } catch (error) {
    request.log.warn({ err: error }, "theme_random");
    return reply.code(503).send({ error: "theme_unavailable" });
  }
});

app.post("/api/theme/validate", async (request) => {
  const body = request.body as { theme?: string };
  const theme = (body.theme ?? "").trim();
  const result = await validateTheme(theme);
  if (!result.warning && theme) {
    rememberTheme(theme);
    recordThemeHistory(themeKey(theme), theme, result.definition, "eget");
  }
  return result;
});

app.get("/api/voice/config", async () => voiceConfig());

app.post("/api/tts", async (request, reply) => {
  const body = request.body as { text?: string };
  if (!body?.text?.trim()) return reply.code(400).send({ error: "missing_text" });
  try {
    const audio = await synthesize(body.text);
    return reply.header("Content-Type", "audio/mpeg").header("Cache-Control", "private, max-age=86400").send(audio);
  } catch (error) {
    request.log.warn({ err: error }, "tts_failed");
    return reply.code(502).send({ error: "tts_failed" });
  }
});

app.addContentTypeParser(/^audio\//, { parseAs: "buffer", bodyLimit: 5 * 1024 * 1024 }, (_request, body, done) => {
  done(null, body);
});

app.post("/api/stt", async (request, reply) => {
  if (rateLimited(request.ip, "stt", 40)) return reply.code(429).send({ error: "rate_limited" });
  const audio = request.body as Buffer;
  if (!Buffer.isBuffer(audio) || audio.length < 1000) return { text: "" };
  try {
    const mime = String(request.headers["content-type"] ?? "audio/webm").split(";")[0];
    const text = await transcribe(audio, mime);
    return { text };
  } catch (error) {
    request.log.warn({ err: error }, "stt_failed");
    return reply.code(502).send({ error: "stt_failed" });
  }
});

function requestOrigin(request: { headers: Record<string, unknown> }): { proto: string; host: string } {
  const forwardedProto = request.headers["x-forwarded-proto"];
  const forwardedHost = request.headers["x-forwarded-host"];
  const proto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto) || (process.env.NODE_ENV === "production" ? "https" : "http");
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || String(request.headers.host || "127.0.0.1:8787");
  return { proto: String(proto).split(",")[0].trim(), host: String(host).split(",")[0].trim() };
}

function spotifyCookieOptions() {
  return {
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
  };
}

type CookieReply = {
  setCookie: (name: string, value: string, options: object) => void;
  clearCookie: (name: string, options: object) => void;
};

async function spotifySession(request: { cookies: Record<string, string | undefined> }, reply: CookieReply, force = false) {
  const current = openSpotifySession(request.cookies[spotifyCookieName()]);
  if (!current) return null;
  let next;
  try {
    next = await freshTokens(current, force);
  } catch (error) {
    // A refresh token that no longer works means the user must connect again. Anything
    // else (quota, outage, network) is temporary, so the tokens are kept for later.
    if (error instanceof SpotifyError && (error.code === "invalid_grant" || error.status === 400 || error.status === 401)) {
      reply.clearCookie(spotifyCookieName(), { path: "/" });
      return null;
    }
    throw error;
  }
  if (next.access !== current.access || next.refresh !== current.refresh) {
    reply.setCookie(spotifyCookieName(), sealSpotifySession(next), spotifyCookieOptions());
  }
  return next;
}

/** Run a call with the user's token. On a 401 the token is renewed once and the call retried once. */
async function asSpotifyUser<T>(
  request: { cookies: Record<string, string | undefined> },
  reply: CookieReply,
  work: (access: string) => Promise<T>,
): Promise<T | null> {
  const tokens = await spotifySession(request, reply);
  if (!tokens) return null;
  try {
    return await work(tokens.access);
  } catch (error) {
    if (!(error instanceof SpotifyError) || error.status !== 401) throw error;
    const renewed = await spotifySession(request, reply, true);
    if (!renewed) return null;
    return work(renewed.access);
  }
}

/** Catalogue search with the app token, renewed once on a 401. */
async function asSpotifyApp<T>(work: (access: string) => Promise<T>): Promise<T> {
  try {
    return await work(await appAccessToken());
  } catch (error) {
    if (!(error instanceof SpotifyError) || error.status !== 401) throw error;
    forgetAppToken();
    return work(await appAccessToken());
  }
}

function spotifyFailure(error: unknown): { status: number; body: { error: string; retryAfterS?: number } } {
  if (error instanceof SpotifyError) {
    if (error.status === 429) return { status: 429, body: { error: "rate_limited", retryAfterS: error.retryAfterS ?? 30 } };
    if (error.status === 403) return { status: 403, body: { error: "not_allowed" } };
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "NoDevice") return { status: 409, body: { error: "no_device" } };
  if (name === "PremiumRequired") return { status: 403, body: { error: "premium_required" } };
  return { status: 502, body: { error: "spotify_failed" } };
}

app.get("/api/spotify/status", async (request, reply) => {
  if (!spotifyConfigured()) return { configured: false, connected: false, premium: false, name: null };
  try {
    const profile = await asSpotifyUser(request, reply, (access) => spotifyProfile(access));
    if (!profile) return { configured: true, connected: false, premium: false, name: null };
    return { configured: true, connected: true, premium: profile.premium, name: profile.name };
  } catch (error) {
    request.log.warn({ err: error }, "spotify_status");
    // 403 here means the account is not on the app's user list in the Spotify dashboard.
    if (error instanceof SpotifyError && error.status === 403) {
      return { configured: true, connected: true, premium: false, name: null, problem: "not_allowed" };
    }
    return { configured: true, connected: true, premium: true, name: null, problem: "unavailable" };
  }
});

/** Cover, length and the exact track for a song, with the user's token or else the app's. */
const trackRoute = async (request: FastifyRequest, reply: FastifyReply) => {
  if (!spotifyConfigured()) return reply.code(503).send({ error: "not_configured" });
  const body = ((request.body as object | undefined) ?? (request.query as object | undefined) ?? {}) as { title?: string; artist?: string };
  const title = body.title?.trim() ?? "";
  const artist = body.artist?.trim() ?? "";
  if (!title) return reply.code(400).send({ error: "missing_title" });
  try {
    const asUser = await asSpotifyUser(request, reply, (access) => findTrack(access, title, artist));
    const track = asUser ?? (await asSpotifyApp((access) => findTrack(access, title, artist, "SE")));
    if (!track) return reply.code(404).send({ error: "not_found" });
    return track;
  } catch (error) {
    request.log.warn({ err: error }, "spotify_track");
    const failure = spotifyFailure(error);
    // The Spotify error code (never a token) helps when setting the app up.
    const detail = error instanceof SpotifyError ? `${error.status} ${error.code}` : error instanceof Error ? error.message : "unknown";
    return reply.code(failure.status).send({ ...failure.body, detail });
  }
};
app.post("/api/spotify/track", trackRoute);
// Same lookup from the address bar, for checking the Spotify setup: /api/spotify/track?title=…&artist=…
app.get("/api/spotify/track", trackRoute);

app.get("/api/spotify/login", async (request, reply) => {
  if (!spotifyConfigured()) return reply.redirect("/?spotify=missing");
  const state = crypto.randomBytes(16).toString("hex");
  reply.setCookie(spotifyStateCookieName(), state, { ...spotifyCookieOptions(), maxAge: 600 });
  const origin = requestOrigin(request);
  return reply.redirect(authorizeUrl(redirectUri(origin.proto, origin.host), state));
});

app.get("/api/spotify/callback", async (request, reply) => {
  const query = request.query as { code?: string; state?: string; error?: string };
  const expected = request.cookies[spotifyStateCookieName()];
  reply.clearCookie(spotifyStateCookieName(), { path: "/" });
  if (query.error || !query.code || !query.state || !expected || query.state !== expected) {
    return reply.redirect("/?spotify=denied");
  }
  try {
    const origin = requestOrigin(request);
    const tokens = await exchangeCode(query.code, redirectUri(origin.proto, origin.host));
    reply.setCookie(spotifyCookieName(), sealSpotifySession(tokens), spotifyCookieOptions());
    return reply.redirect("/?spotify=connected");
  } catch {
    return reply.redirect("/?spotify=failed");
  }
});

app.post("/api/spotify/disconnect", async (_request, reply) => {
  reply.clearCookie(spotifyCookieName(), { path: "/" });
  return { ok: true };
});

app.post("/api/spotify/play", async (request, reply) => {
  if (!spotifyConfigured()) return reply.code(503).send({ error: "not_configured" });
  const body = request.body as { title?: string; artist?: string };
  const title = body.title?.trim() ?? "";
  const artist = body.artist?.trim() ?? "";
  if (!title) return reply.code(400).send({ error: "missing_title" });
  try {
    const result = await asSpotifyUser(request, reply, async (access) => {
      const track = await findTrack(access, title, artist);
      if (!track) return { track: null, device: null };
      const started = await playTrack(access, track.uri);
      return { track, device: started.device };
    });
    if (!result) return reply.code(401).send({ error: "not_connected" });
    if (!result.track) return reply.code(404).send({ error: "not_found" });
    return { ok: true, ...result.track, device: result.device };
  } catch (error) {
    request.log.warn({ err: error }, "spotify_play");
    const failure = spotifyFailure(error);
    return reply.code(failure.status).send(failure.body);
  }
});

app.post("/api/spotify/resume", async (request, reply) => {
  if (!spotifyConfigured()) return { ok: true };
  try {
    await asSpotifyUser(request, reply, (access) => resumePlayback(access));
    return { ok: true };
  } catch (error) {
    request.log.warn({ err: error }, "spotify_resume");
    return { ok: true };
  }
});

/** What is playing on the connected account, so the game can start the clock with the music. */
app.get("/api/spotify/now", async (request, reply) => {
  if (!spotifyConfigured()) return { playing: false };
  try {
    const state = await asSpotifyUser(request, reply, (access) => playbackState(access));
    return state ?? { playing: false };
  } catch (error) {
    const failure = spotifyFailure(error);
    return reply.code(failure.status).send(failure.body);
  }
});

app.post("/api/spotify/pause", async (request, reply) => {
  if (!spotifyConfigured()) return { ok: true };
  try {
    await asSpotifyUser(request, reply, (access) => pausePlayback(access));
    return { ok: true };
  } catch (error) {
    request.log.warn({ err: error }, "spotify_pause");
    return { ok: true };
  }
});

app.get("/api/stats", async () => readStats());

app.post("/api/stats/trip", async (request) => {
  const body = request.body as {
    players: Parameters<typeof addTripStats>[0]["players"];
    record: Parameters<typeof addTripStats>[0]["record"];
    names?: [string, string];
  };
  return addTripStats(body);
});

app.post("/api/spike-log", async (request) => {
  logSpike(request.body ?? {});
  return { ok: true };
});

app.get("/ws/remote-mic", { websocket: true }, (socket) => {
  socket.send(JSON.stringify({ type: "ready", note: "Reservmikrofonen aktiveras efter fas 0." }));
});

const dist = path.join(process.cwd(), "dist");
if (fs.existsSync(dist)) {
  await app.register(fastifyStatic, { root: dist });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/") || request.url.startsWith("/ws/")) {
      return reply.code(404).send({ error: "not_found" });
    }
    return reply.sendFile("index.html");
  });
}

await app.listen({ port: PORT, host: "0.0.0.0" });
