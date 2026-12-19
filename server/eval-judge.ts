import fs from "node:fs";
import path from "node:path";
import { judgeSong } from "./judge.ts";

interface Case {
  theme: string;
  definition: string;
  title: string;
  artist: string;
  motivation?: string;
  expected: "approved" | "rejected";
  starAllowed: boolean;
}

const file = path.join(process.cwd(), "eval", "judge-cases.json");
const cases = JSON.parse(fs.readFileSync(file, "utf8")) as Case[];

let correct = 0;
let stars = 0;
let approved = 0;
let artistStarViolations = 0;
const times: number[] = [];

for (const item of cases) {
  const started = Date.now();
  const verdict = await judgeSong({
    theme: item.theme,
    definition: item.definition,
    song: { title: item.title, artist: item.artist, lengthMs: null },
    motivation: item.motivation ?? null,
    chain: [],
    lyrics: null,
    allowNeedsLyrics: false,
    webSearch: false,
    timeoutMs: 8000,
  });
  times.push(Date.now() - started);
  const got = verdict.verdict === "approved" ? "approved" : "rejected";
  if (got === item.expected) correct += 1;
  if (got === "approved") {
    approved += 1;
    if (verdict.star) stars += 1;
  }
  if (!item.starAllowed && verdict.star) artistStarViolations += 1;
  const mark = got === item.expected ? "ok" : "MISS";
  console.log(`${mark} ${item.theme} / ${item.title}: ${got} (väntat ${item.expected})`);
}

times.sort((a, b) => a - b);
const median = times[Math.floor(times.length / 2)] ?? 0;
const accuracy = correct / cases.length;
const starRate = approved ? stars / approved : 0;
console.log(
  JSON.stringify(
    {
      cases: cases.length,
      accuracy,
      starRate,
      artistStarViolations,
      medianMs: median,
      pass: accuracy >= 0.9 && artistStarViolations === 0 && starRate >= 0.05 && starRate <= 0.15,
    },
    null,
    2,
  ),
);
