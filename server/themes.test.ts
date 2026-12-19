import { describe, expect, it } from "vitest";
import { chooseCandidate, themeKey, type ThemeCandidate } from "./themes.ts";

const candidate = (theme: string, kind = "a"): ThemeCandidate => ({
  theme,
  definition: `Låtar om ${theme}.`,
  short: theme,
  kind,
  difficulty: "medel",
});

describe("theme keys", () => {
  it("match the same theme in other words, cases and plurals", () => {
    expect(themeKey("Frukter och bär")).toBe(themeKey("frukt och bär"));
    expect(themeKey("Städer")).toBe(themeKey("stad"));
    expect(themeKey("Bär")).not.toBe("");
  });
});

describe("choosing a theme", () => {
  it("skips anything played before", () => {
    const chosen = chooseCandidate([candidate("Frukter och bär"), candidate("Saker i en handväska")], [
      { theme: "frukt och bär", kind: "a" },
    ]);
    expect(chosen?.theme).toBe("Saker i en handväska");
  });

  it("prefers a kind that was not played in the last rounds", () => {
    const chosen = chooseCandidate([candidate("Tvättstugan", "a"), candidate("Låtar som frågar något", "b")], [
      { theme: "Något annat", kind: "a" },
    ]);
    expect(chosen?.theme).toBe("Låtar som frågar något");
  });

  it("gives up when every candidate is old", () => {
    expect(chooseCandidate([candidate("Veckodagar")], [{ theme: "Veckodagar", kind: null }])).toBeNull();
  });
});
