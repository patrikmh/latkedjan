export function normalizeTitle(title: string): string {
  return title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b(remaster(?:ed)?|live|feat\.?|ft\.?)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeArtist(artist: string): string {
  return artist
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function songKey(title: string, artist: string): string {
  return `${normalizeTitle(title)}|${normalizeArtist(artist)}`;
}

/** Splits "Titel - Artist" or "Titel med/av/by Artist" into its parts. */
export function splitTitleArtist(text: string): { title: string; artist: string | null } {
  const match =
    text.match(/^(.*?)\s+[-–—]\s+(.+)$/) ?? text.match(/^(.*?)(?:\s+(?:med|av|by)\s+)(.+)$/i);
  const title = (match?.[1] ?? text).replace(/["“”]/g, "").trim();
  const artist = match?.[2]?.trim() || null;
  return { title, artist };
}
