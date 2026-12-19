import { getCachedSong, putCachedSong, type CachedSong } from "./db.ts";
import { normalizeArtist, normalizeTitle } from "../shared/normalize.ts";

const memory = new Map<string, CachedSong>();
let chain: Promise<void> = Promise.resolve();
let lastCall = 0;

function userAgent(): string {
  const contact = process.env.MUSICBRAINZ_CONTACT || "latkedjan@localhost";
  return `Latkedjan/1.0 ( ${contact} )`;
}

function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = Math.max(0, 1000 - (Date.now() - lastCall));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastCall = Date.now();
    return work();
  });
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

interface MbRecording {
  id: string;
  title: string;
  length?: number;
  score?: number;
  video?: boolean;
  disambiguation?: string;
  "artist-credit"?: { name: string }[];
  releases?: { status?: string; title?: string }[];
}

function officialScore(recording: MbRecording): number {
  const disamb = `${recording.disambiguation ?? ""} ${recording.title}`.toLowerCase();
  let score = recording.score ?? 0;
  if (recording.releases?.some((release) => release.status === "Official")) score += 15;
  if (/\blive\b|\bremix\b|\bkaraoke\b/.test(disamb)) score -= 25;
  if (recording.video) score -= 10;
  if (recording.length) score += 5;
  return score;
}

async function search(title: string, artist: string | null): Promise<MbRecording[]> {
  const query = artist
    ? `recording:"${title.replace(/"/g, "")}" AND artist:"${artist.replace(/"/g, "")}"`
    : `recording:"${title.replace(/"/g, "")}"`;
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&fmt=json&limit=5`;
  const response = await fetch(url, { headers: { "User-Agent": userAgent(), Accept: "application/json" } });
  if (response.status === 503) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const retry = await fetch(url, { headers: { "User-Agent": userAgent(), Accept: "application/json" } });
    if (!retry.ok) throw new Error(`musicbrainz ${retry.status}`);
    const data = (await retry.json()) as { recordings?: MbRecording[] };
    return data.recordings ?? [];
  }
  if (!response.ok) throw new Error(`musicbrainz ${response.status}`);
  const data = (await response.json()) as { recordings?: MbRecording[] };
  return data.recordings ?? [];
}

export async function lookupSong(title: string, artist: string | null): Promise<CachedSong | null> {
  const cacheArtist = artist ?? "";
  const memKey = `${normalizeTitle(title)}|${normalizeArtist(cacheArtist)}`;
  const cached = memory.get(memKey) ?? (artist ? getCachedSong(title, artist) : null);
  if (cached) return cached;

  try {
    const recordings = await enqueue(() => search(title, artist));
    const ranked = [...recordings].sort((a, b) => officialScore(b) - officialScore(a));
    const best = ranked[0];
    if (!best || (best.score ?? 0) < 70) return null;
    const found: CachedSong = {
      title: best.title,
      artist: best["artist-credit"]?.[0]?.name ?? artist ?? "Okänd artist",
      mbid: best.id,
      lengthMs: best.length ?? null,
    };
    memory.set(memKey, found);
    putCachedSong(found);
    return found;
  } catch {
    return null;
  }
}

export function sameRecording(a: CachedSong, title: string, artist: string): boolean {
  return normalizeTitle(a.title) === normalizeTitle(title) && normalizeArtist(a.artist) === normalizeArtist(artist);
}
