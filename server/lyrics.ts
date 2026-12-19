export async function fetchLyrics(title: string, artist: string, lengthMs: number | null): Promise<string | null> {
  const params = new URLSearchParams({
    track_name: title,
    artist_name: artist,
  });
  if (lengthMs) params.set("duration", String(Math.round(lengthMs / 1000)));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`https://lrclib.net/api/get?${params}`, {
      signal: controller.signal,
      headers: { "User-Agent": "Latkedjan/1.0" },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { plainLyrics?: string; syncedLyrics?: string };
    const lyrics = data.plainLyrics || data.syncedLyrics || "";
    return lyrics.trim() ? lyrics.slice(0, 6000) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
