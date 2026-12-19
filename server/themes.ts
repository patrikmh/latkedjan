import { hasOpenAI, openaiJson, themeModel } from "./openai.ts";

/**
 * Themes are invented by the language model, never taken from a list. Every theme that has
 * been played is kept in the database, so the model is told what to avoid and the server
 * also refuses anything that matches an earlier theme. Variety comes from asking for several
 * candidates of different kinds and steering away from the kinds played most recently.
 */

export type Difficulty = "latt" | "medel" | "svar" | "blandat";
type Level = "latt" | "medel" | "svar";

export interface ThemeCandidate {
  theme: string;
  definition: string;
  short: string;
  kind: string;
  difficulty: Level;
}

export interface ThemeHistoryEntry {
  theme: string;
  kind: string | null;
}

export class ThemeUnavailable extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "ThemeUnavailable";
  }
}

// Kinds of theme, as directions for variety rather than themes themselves.
const KINDS = [
  "saker som nämns (ett tydligt slags ord i titel eller text)",
  "namn (personer, figurer, husdjur, platser)",
  "handling eller situation (vad låten handlar om)",
  "ord och form (titelns ordval, siffror, frågor, utrop)",
  "artister och sammanhang (vem som framför låten, när eller var)",
];

function pickLevel(requested: Difficulty): Level {
  if (requested !== "blandat") return requested;
  const roll = Math.random();
  if (roll < 0.3) return "latt";
  if (roll < 0.8) return "medel";
  return "svar";
}

/** Lower case, no accents or punctuation, singular-ish: "Frukter och bär" ≈ "frukt och bar". */
export function themeKey(theme: string): string {
  return theme
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const stem = word.replace(/(orna|erna|arna|na|or|er|ar|en|et|n)$/u, "");
      return stem.length >= 3 ? stem : word;
    })
    .filter((word) => word.length > 1 && !["och", "i", "pa", "med", "om", "som", "lat", "latar"].includes(word))
    .sort()
    .join(" ");
}

/** The first candidate that is not an earlier theme, preferring a kind not played lately. */
export function chooseCandidate(candidates: ThemeCandidate[], history: ThemeHistoryEntry[]): ThemeCandidate | null {
  const seen = new Set(history.map((entry) => themeKey(entry.theme)));
  const fresh = candidates.filter((candidate) => {
    const key = themeKey(candidate.theme);
    return key.length > 0 && !seen.has(key) && candidate.definition.trim().length > 0;
  });
  if (!fresh.length) return null;
  const recentKinds = history.slice(0, 3).map((entry) => entry.kind);
  return fresh.find((candidate) => !recentKinds.includes(candidate.kind)) ?? fresh[0];
}

const SYSTEM = `Du hittar på teman till Låtkedjan, ett musikspel för två vuxna i bil. Spelarna turas om att säga en låt som passar temat innan den förra låten tar slut, och en domare avgör om låten passar.

Ett bra tema:
- är roligt, lite oväntat och ger samtal i bilen, men är rättvist och går att döma tydligt;
- har hundratals kända låtar som passar, svenska och internationella, gamla och nya;
- heter 1 till 4 ord på svenska, med stor bokstav först, utan citattecken och aldrig som en fråga;
- har en definition på en mening som säger vad som räknas och vad som inte räknas (för domaren);
- har en kort skärmtext på högst 7 ord som säger vad som räknas, utan undantag, till exempel "Namn på trädslag, som ek och björk".

Undvik:
- allt som liknar ett tema i listan playedThemes, även med andra ord, i singular eller plural eller som en smalare eller bredare variant;
- de mest självklara standardtemana (som städer, länder, färger, djur, kvinnonamn eller veckodagar) om de inte får en tydlig och rolig vinkel;
- teman som bara går att döma med låttexten, om det inte står i definitionen hur texten räknas;
- stötande, politiska eller sorgliga teman.

Skriv fem olika kandidater. Ge varje kandidat en av sorterna i kinds och sprid dem över minst tre sorter. Svårighetsgraden gäller alla fem: latt betyder många självklara låtar, medel kräver lite tanke och svar är smalt men fortfarande spelbart.`;

export async function randomTheme(
  difficulty: Difficulty,
  history: ThemeHistoryEntry[],
): Promise<ThemeCandidate> {
  if (!hasOpenAI()) throw new ThemeUnavailable("no_model");
  const level = pickLevel(difficulty);
  const avoid: ThemeHistoryEntry[] = [...history];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await openaiJson<{ candidates: ThemeCandidate[] }>({
      model: themeModel(),
      timeoutMs: 14000,
      format: {
        name: "theme_candidates",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["candidates"],
          properties: {
            candidates: {
              type: "array",
              items: {
                type: "object",
                additionalProperties: false,
                required: ["theme", "definition", "short", "kind", "difficulty"],
                properties: {
                  theme: { type: "string" },
                  definition: { type: "string" },
                  short: { type: "string" },
                  kind: { type: "string", enum: KINDS },
                  difficulty: { type: "string", enum: ["latt", "medel", "svar"] },
                },
              },
            },
          },
        },
      },
      system: SYSTEM,
      user: JSON.stringify({
        difficulty: level,
        kinds: KINDS,
        recentKinds: avoid.slice(0, 3).map((entry) => entry.kind).filter(Boolean),
        playedThemes: avoid.slice(0, 400).map((entry) => entry.theme),
      }),
    });
    const chosen = chooseCandidate(result.candidates ?? [], avoid);
    if (chosen) {
      return {
        ...chosen,
        theme: chosen.theme.trim().replace(/[?!.]+$/u, ""),
        definition: chosen.definition.trim(),
        short: chosen.short.trim().replace(/[.]+$/u, ""),
      };
    }
    // Every candidate had been played: ask again with them added to the list.
    avoid.unshift(...(result.candidates ?? []).map((candidate) => ({ theme: candidate.theme, kind: candidate.kind })));
  }
  throw new ThemeUnavailable("no_fresh_theme");
}

export async function validateTheme(theme: string) {
  if (!hasOpenAI()) {
    const narrow = theme.trim().split(/\s+/).length > 4;
    return {
      playable: narrow ? "for_smalt" : "medel",
      definition: `Låtar som tydligt handlar om eller nämner ${theme}.`,
      short: `Låtar om eller med ${theme}`,
      warning: narrow,
    };
  }
  const result = await openaiJson<{
    playable: "latt" | "medel" | "svart" | "for_smalt" | "luddigt";
    definition: string;
    short: string;
  }>({
    model: themeModel(),
    timeoutMs: 8000,
    format: {
      name: "validate_theme",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["playable", "definition", "short"],
        properties: {
          playable: { type: "string", enum: ["latt", "medel", "svart", "for_smalt", "luddigt"] },
          definition: { type: "string" },
          short: { type: "string" },
        },
      },
    },
    system:
      "Bedöm om ett eget tema går att spela i Låtkedjan, ett spel där två spelare turas om att säga låtar som passar ett tema. Skriv en definition på en mening som säger vad som räknas och vad som inte räknas, och en kort skärmtext på högst 7 ord.",
    user: JSON.stringify({ theme }),
  });
  return {
    ...result,
    warning: result.playable === "for_smalt" || result.playable === "luddigt",
  };
}
