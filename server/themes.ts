import { hasOpenAI, openaiJson, themeModel } from "./openai.ts";

export const START_THEMES = [
  { theme: "Städer", definition: "Namngivna städer och orter. Länder, delstater och regioner räknas inte." },
  { theme: "Kvinnonamn", definition: "Förnamn som används för kvinnor, även smeknamn. Efternamn räknas inte." },
  { theme: "Länder", definition: "Namngivna länder. Städer, delstater och världsdelar räknas inte." },
  {
    theme: "Referenser till artister",
    definition: "Låten nämner eller handlar om en namngiven artist, musiker eller grupp.",
  },
  { theme: "Verktyg", definition: "Namngivna verktyg och redskap, till exempel hammare, såg och spade." },
  { theme: "Sjukdomar", definition: "Namngivna sjukdomar och sjukdomstillstånd." },
];

const CATEGORIES = [
  "namn",
  "platser",
  "natur och väder",
  "djur",
  "föremål och verktyg",
  "mat och dryck",
  "kropp och hälsa",
  "tid och kalender",
  "siffror och färger",
  "musik och artister",
  "abstrakta begrepp",
];

export type Difficulty = "latt" | "medel" | "svar" | "blandat";

function pickDifficulty(requested: Difficulty): "latt" | "medel" | "svar" {
  if (requested !== "blandat") return requested;
  const roll = Math.random();
  if (roll < 0.3) return "latt";
  if (roll < 0.8) return "medel";
  return "svar";
}

export async function randomTheme(difficulty: Difficulty, recent: string[]) {
  const level = pickDifficulty(difficulty);
  const blocked = new Set(recent.map((theme) => theme.toLowerCase()));
  if (!hasOpenAI()) {
    const pool = START_THEMES.filter((theme) => !blocked.has(theme.theme.toLowerCase()));
    const chosen = (pool.length ? pool : START_THEMES)[Math.floor(Math.random() * (pool.length || START_THEMES.length))];
    return { theme: chosen.theme, category: "start", difficulty: level, definition: chosen.definition };
  }
  return openaiJson<{ theme: string; category: string; difficulty: string; definition: string }>({
    model: themeModel(),
    timeoutMs: 6000,
    format: {
      name: "random_theme",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["theme", "category", "difficulty", "definition"],
        properties: {
          theme: { type: "string" },
          category: { type: "string" },
          difficulty: { type: "string" },
          definition: { type: "string" },
        },
      },
    },
    system:
      "Hitta på ett speltema för Låtkedjan. Temat ska ha tydliga kategorigränser. Upprepa inte de senaste temana. Definitionen är en mening på svenska.",
    user: JSON.stringify({
      categories: CATEGORIES,
      difficulty: level,
      startThemes: START_THEMES,
      recentThemes: recent.slice(0, 30),
    }),
  });
}

export async function validateTheme(theme: string) {
  if (!hasOpenAI()) {
    const narrow = theme.trim().split(/\s+/).length > 4;
    return {
      playable: narrow ? "for_smalt" : "medel",
      definition: `Låtar som tydligt handlar om eller nämner ${theme}.`,
      warning: narrow,
    };
  }
  const result = await openaiJson<{
    playable: "latt" | "medel" | "svart" | "for_smalt" | "luddigt";
    definition: string;
  }>({
    model: themeModel(),
    timeoutMs: 5000,
    format: {
      name: "validate_theme",
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["playable", "definition"],
        properties: {
          playable: { type: "string", enum: ["latt", "medel", "svart", "for_smalt", "luddigt"] },
          definition: { type: "string" },
        },
      },
    },
    system: "Bedöm om ett eget tema går att spela i Låtkedjan och skriv en definition på en mening.",
    user: JSON.stringify({ theme, startThemes: START_THEMES }),
  });
  return {
    ...result,
    warning: result.playable === "for_smalt" || result.playable === "luddigt",
  };
}
