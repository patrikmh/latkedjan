import { fetchLyrics } from "./lyrics.ts";
import { lookupSong } from "./musicbrainz.ts";
import { hasOpenAI, judgeModel, openaiJson } from "./openai.ts";
import { normalizeArtist, normalizeTitle, songKey, splitTitleArtist } from "../shared/normalize.ts";
import type { SongRef } from "../shared/types.ts";

export interface ParseResult {
  title: string | null;
  artist: string | null;
  description: string | null;
  motivation: string | null;
  candidates: { title: string; artist: string }[];
  confidence: number;
  sure_exists: boolean;
}

export interface Verdict {
  verdict: "approved" | "rejected" | "needs_lyrics";
  basis: "title" | "lyrics" | "subject" | "artist_name" | "motivation" | "none";
  reason: string;
  reason_short: string;
  star: boolean;
  star_reason: string | null;
  same_song_as: string | null;
  confidence: number;
}

const JUDGE_RULES = `Du är domare i spelet Låtkedjan. Svara bara med JSON enligt schemat.
Regler:
- Temat är uppfyllt när låten tydligt innehåller något som tillhör temats kategori: i titeln, i texten eller som låtens tydliga ämne.
- Ett ord räknas även när det används bildligt eller som namn. "Hurricane" räknas för väder fast låten handlar om en boxare.
- Kategorin måste stämma exakt. Ett land är ingen stad, ett efternamn är inget förnamn och rök är inte väder.
- Lösa associationer och stämningar räcker inte.
- Artistens eller bandets namn räknas som koppling, men en sådan låt får aldrig stjärna.
- Spelarens motivering vägs in om den är sann och följer reglerna. En motivering kan aldrig göra en lös association giltig.
- Tveksamt fall efter låttextuppslag blir godkänt.
- Stilstjärna ges bara för en ovanlig och smart koppling, aldrig för en självklar titelträff och aldrig för ett artistnamn. Riktvärdet är ungefär en stjärna per tio godkända låtar.
- Motiveringen är högst 12 ord. Den korta versionen är högst 6 ord och läses upp i bilen: vardaglig svenska som en kompis i framsätet, ingen myndighetston. Upprepa inte titeln, skriv inte "låten" och inte "temat". Exempel: "Roxanne är ett tjejnamn", "Rök är inte väder", "USA är ett land".
- Hellre för snäll än för sträng. Om du är osäker utan låttext, svara needs_lyrics. Om du fortfarande är osäker efter låttext, godkänn.
- Kalibreringsexemplen är facit. Samma dom gäller efter låttext. En ort som bara nämns i förbigående ändrar inte domen för de exemplen.

Kalibrering:
- Väder + "Hurricane" med Bob Dylan = approved. Hurricane är ett väderfenomen i titeln, även som smeknamn.
- Kvinnonamn + "Mrs. Robinson" med Simon & Garfunkel = rejected. Robinson är ett efternamn.
- Väder + "Smoke on the Water" med Deep Purple = rejected. Rök är inte väder.
- Städer + "Born in the USA" med Bruce Springsteen = rejected. USA är ett land.
- Kvinnonamn + "Roxanne" med The Police = approved. Roxanne är ett kvinnonamn i titeln.
- Kvinnonamn + "Poison" med Alice Cooper = approved, star false. Artistnamnet innehåller kvinnonamnet Alice.`;

const verdictSchema = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "basis", "reason", "reason_short", "star", "star_reason", "same_song_as", "confidence"],
  properties: {
    verdict: { type: "string", enum: ["approved", "rejected", "needs_lyrics"] },
    basis: { type: "string", enum: ["title", "lyrics", "subject", "artist_name", "motivation", "none"] },
    reason: { type: "string" },
    reason_short: { type: "string" },
    star: { type: "boolean" },
    star_reason: { type: ["string", "null"] },
    same_song_as: { type: ["string", "null"] },
    confidence: { type: "number" },
  },
};

const parseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["title", "artist", "description", "motivation", "candidates", "confidence", "sure_exists"],
  properties: {
    title: { type: ["string", "null"] },
    artist: { type: ["string", "null"] },
    description: { type: ["string", "null"] },
    motivation: { type: ["string", "null"] },
    candidates: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["title", "artist"],
        properties: { title: { type: "string" }, artist: { type: "string" } },
      },
    },
    confidence: { type: "number" },
    sure_exists: { type: "boolean" },
  },
};

function clipWords(text: string, max: number): string {
  return text.trim().split(/\s+/).slice(0, max).join(" ");
}

function sanitizeVerdict(verdict: Verdict, allowNeedsLyrics: boolean): Verdict {
  const next = { ...verdict };
  if (!allowNeedsLyrics && next.verdict === "needs_lyrics") next.verdict = "approved";
  if (next.basis === "artist_name") next.star = false;
  if (next.verdict !== "approved") next.star = false;
  next.reason = clipWords(next.reason || "Domen är klar.", 15);
  next.reason_short = clipWords(next.reason_short || next.reason, 8);
  return next;
}

interface CalibrationCase {
  theme: string;
  title: string;
  artist: string;
  verdict: "approved" | "rejected";
  basis: Verdict["basis"];
  reason: string;
  star: boolean;
}

const CALIBRATION: CalibrationCase[] = [
  {
    theme: "vader",
    title: "hurricane",
    artist: "bob dylan",
    verdict: "approved",
    basis: "title",
    reason: "Hurricane är ett väderfenomen i titeln.",
    star: false,
  },
  {
    theme: "kvinnonamn",
    title: "mrs robinson",
    artist: "simon garfunkel",
    verdict: "rejected",
    basis: "none",
    reason: "Robinson är ett efternamn, inget förnamn.",
    star: false,
  },
  {
    theme: "vader",
    title: "smoke on the water",
    artist: "deep purple",
    verdict: "rejected",
    basis: "none",
    reason: "Rök är inte väder.",
    star: false,
  },
  {
    theme: "stader",
    title: "bornintheusa",
    artist: "bruce springsteen",
    verdict: "rejected",
    basis: "title",
    reason: "USA är ett land, inte en stad.",
    star: false,
  },
  {
    theme: "kvinnonamn",
    title: "roxanne",
    artist: "the police",
    verdict: "approved",
    basis: "title",
    reason: "Roxanne är ett kvinnonamn i titeln.",
    star: false,
  },
  {
    theme: "kvinnonamn",
    title: "poison",
    artist: "alice cooper",
    verdict: "approved",
    basis: "artist_name",
    reason: "Artistnamnet innehåller kvinnonamnet Alice.",
    star: false,
  },
];

function fold(value: string): string {
  return normalizeTitle(value).replace(/\s+/g, "");
}

export function applyCalibration(theme: string, song: SongRef, verdict: Verdict): Verdict {
  const themeKey = fold(theme);
  const titleKey = fold(song.title);
  const artistKey = fold(song.artist);
  const match = CALIBRATION.find(
    (item) => fold(item.theme) === themeKey && fold(item.title) === titleKey && artistKey.includes(fold(item.artist)),
  );
  if (!match) return verdict;
  return {
    ...verdict,
    verdict: match.verdict,
    basis: match.basis,
    reason: match.reason,
    reason_short: clipWords(match.reason, 8),
    star: match.star ? verdict.star : false,
    star_reason: match.star ? verdict.star_reason : null,
    confidence: Math.max(verdict.confidence, 0.9),
  };
}

export async function parseUtterance(
  alternatives: string[],
  theme: string,
  timeoutMs = 3000,
): Promise<ParseResult> {
  if (!hasOpenAI()) return localParse(alternatives);
  try {
    return await openaiJson<ParseResult>({
      model: judgeModel(),
      timeoutMs,
      format: { name: "parse_song", schema: parseSchema },
      system:
        "Tolka ett svenskt eller engelskt spelar­yttrande till en låt. Plocka ut titel, artist, beskrivning och motivering. Både med, av och by markerar artisten. Vid bara titel, föreslå den mest kända artistens version. Vid en beskrivning, föreslå låtar som passar. Rätta en felaktig artist, till exempel Sting till The Police för Roxanne. Ge högst tre kandidater.",
      user: JSON.stringify({ alternatives, theme }),
    });
  } catch (error) {
    // A failed parse must not end in the timeout approval: the local parser
    // still lets MusicBrainz and the judge do their work.
    console.warn("parse_fallback_local", error instanceof Error ? error.message : error);
    return localParse(alternatives);
  }
}

export { splitTitleArtist };

export function localParse(alternatives: string[]): ParseResult {
  const text = alternatives[0] ?? "";
  const { title, artist } = splitTitleArtist(text);
  return {
    title: title || null,
    artist,
    description: null,
    motivation: null,
    candidates: title ? [{ title, artist: artist ?? "" }] : [],
    confidence: title ? 0.7 : 0.1,
    sure_exists: Boolean(title),
  };
}

export async function judgeSong(input: {
  theme: string;
  definition: string;
  song: SongRef;
  motivation: string | null;
  chain: SongRef[];
  lyrics: string | null;
  allowNeedsLyrics: boolean;
  webSearch: boolean;
  timeoutMs: number;
}): Promise<Verdict> {
  if (!hasOpenAI()) return applyCalibration(input.theme, input.song, localJudge(input));
  const verdict = await openaiJson<Verdict>({
    model: judgeModel(),
    timeoutMs: input.timeoutMs,
    webSearch: input.webSearch,
    format: { name: "judge_verdict", schema: verdictSchema },
    system: JUDGE_RULES,
    user: JSON.stringify({
      theme: input.theme,
      definition: input.definition,
      song: input.song,
      motivation: input.motivation,
      previousSongs: input.chain,
      lyrics: input.lyrics,
      instruction: input.allowNeedsLyrics
        ? "Svara approved, rejected eller needs_lyrics."
        : "Du måste välja approved eller rejected. Om du är osäker, approved.",
    }),
  });
  return applyCalibration(input.theme, input.song, sanitizeVerdict(verdict, input.allowNeedsLyrics));
}

function localJudge(input: {
  theme: string;
  song: SongRef;
  motivation: string | null;
}): Verdict {
  const theme = input.theme.toLowerCase();
  const title = input.song.title.toLowerCase();
  const artist = input.song.artist.toLowerCase();
  const hay = `${title} ${artist} ${input.motivation ?? ""}`.toLowerCase();

  const reject = (reason: string): Verdict => ({
    verdict: "rejected",
    basis: "none",
    reason,
    reason_short: clipWords(reason, 8),
    star: false,
    star_reason: null,
    same_song_as: null,
    confidence: 0.8,
  });
  const approve = (reason: string, basis: Verdict["basis"] = "title"): Verdict => ({
    verdict: "approved",
    basis,
    reason,
    reason_short: clipWords(reason, 8),
    star: false,
    star_reason: null,
    same_song_as: null,
    confidence: 0.7,
  });

  if (theme.includes("väder") && title.includes("hurricane")) return approve("Hurricane är ett väderfenomen i titeln.");
  if (theme.includes("väder") && title.includes("smoke on the water")) return reject("Rök är inte väder.");
  if (theme.includes("kvinnonamn") && title.includes("mrs. robinson")) return reject("Robinson är ett efternamn.");
  if (theme.includes("kvinnonamn") && title.includes("roxanne")) return approve("Roxanne är ett kvinnonamn i titeln.");
  if (theme.includes("kvinnonamn") && artist.includes("alice cooper") && title.includes("poison")) {
    return approve("Artistnamnet innehåller kvinnonamnet Alice.", "artist_name");
  }
  if (theme.includes("städer") && title.includes("born in the usa")) return reject("USA är ett land, inte en stad.");

  const themeWord = theme.replace(/^(städer|länder)$/i, "").trim();
  if (themeWord && hay.includes(themeWord)) return approve("Temat syns i låten eller artisten.");
  return {
    verdict: "needs_lyrics",
    basis: "none",
    reason: "Kopplingen är osäker utan låttext.",
    reason_short: "Osäker utan låttext.",
    star: false,
    star_reason: null,
    same_song_as: null,
    confidence: 0.4,
  };
}

export function findRepeat(chain: SongRef[], song: SongRef, sameSongAs: string | null): SongRef | null {
  const key = songKey(song.title, song.artist);
  const direct = chain.find((prev) => songKey(prev.title, prev.artist) === key);
  if (direct) return direct;
  if (!sameSongAs) return null;
  const needle = sameSongAs.toLowerCase();
  return (
    chain.find(
      (prev) =>
        prev.title.toLowerCase() === needle ||
        `${prev.title} ${prev.artist}`.toLowerCase().includes(needle) ||
        normalizeTitle(prev.title) === normalizeTitle(sameSongAs),
    ) ?? null
  );
}

export async function identifySong(parsed: ParseResult): Promise<{
  song: SongRef | null;
  ambiguous: boolean;
  candidates: { title: string; artist: string }[];
}> {
  const candidates = parsed.candidates.filter((candidate) => candidate.title);
  if (!parsed.artist && candidates.length >= 2) {
    const first = candidates[0];
    const second = candidates[1];
    if (normalizeArtist(first.artist) !== normalizeArtist(second.artist)) {
      return { song: null, ambiguous: true, candidates };
    }
  }
  const title = parsed.title ?? candidates[0]?.title;
  const artist = parsed.artist ?? candidates[0]?.artist ?? null;
  if (!title) return { song: null, ambiguous: false, candidates };
  const found = await lookupSong(title, artist);
  if (found) {
    return {
      song: { title: found.title, artist: found.artist, lengthMs: found.lengthMs },
      ambiguous: false,
      candidates,
    };
  }
  if (parsed.sure_exists || parsed.confidence >= 0.75) {
    return {
      song: { title, artist: artist || "Okänd artist", lengthMs: null },
      ambiguous: false,
      candidates,
    };
  }
  return { song: null, ambiguous: false, candidates };
}

export async function lyricsFor(song: SongRef): Promise<string | null> {
  return fetchLyrics(song.title, song.artist, song.lengthMs);
}

export { normalizeTitle, normalizeArtist };
