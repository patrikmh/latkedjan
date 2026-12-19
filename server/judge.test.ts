import { describe, expect, it } from "vitest";
import { applyCalibration, type Verdict } from "./judge.ts";

const approved: Verdict = {
  verdict: "approved",
  basis: "lyrics",
  reason: "Texten nämner staden Saigon.",
  reason_short: "Saigon nämns i texten.",
  star: true,
  star_reason: "Ovanlig koppling.",
  same_song_as: null,
  confidence: 0.7,
};

describe("applyCalibration", () => {
  it("rejects Born in the U.S.A. for Städer even when the model approved a lyric mention", () => {
    const verdict = applyCalibration(
      "Städer",
      { title: "Born in the U.S.A.", artist: "Bruce Springsteen", lengthMs: null },
      approved,
    );
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.reason).toBe("USA är ett land, inte en stad.");
    expect(verdict.star).toBe(false);
  });

  it("matches the undotted title and a featured artist credit", () => {
    const verdict = applyCalibration(
      "städer",
      { title: "Born in the USA", artist: "Bruce Springsteen & The E Street Band", lengthMs: null },
      approved,
    );
    expect(verdict.verdict).toBe("rejected");
  });

  it("keeps the other calibration verdicts", () => {
    expect(
      applyCalibration("Väder", { title: "Hurricane", artist: "Bob Dylan", lengthMs: null }, { ...approved, verdict: "rejected" })
        .verdict,
    ).toBe("approved");
    expect(
      applyCalibration(
        "Kvinnonamn",
        { title: "Mrs. Robinson", artist: "Simon & Garfunkel", lengthMs: null },
        approved,
      ).verdict,
    ).toBe("rejected");
    expect(
      applyCalibration("Väder", { title: "Smoke on the Water", artist: "Deep Purple", lengthMs: null }, approved).verdict,
    ).toBe("rejected");
    expect(
      applyCalibration("Kvinnonamn", { title: "Roxanne", artist: "The Police", lengthMs: null }, { ...approved, verdict: "rejected" })
        .verdict,
    ).toBe("approved");
    const poison = applyCalibration(
      "Kvinnonamn",
      { title: "Poison", artist: "Alice Cooper", lengthMs: null },
      approved,
    );
    expect(poison.verdict).toBe("approved");
    expect(poison.star).toBe(false);
    expect(poison.basis).toBe("artist_name");
  });

  it("leaves a city song that is not a calibration example unchanged", () => {
    const verdict = applyCalibration(
      "Städer",
      { title: "London Calling", artist: "The Clash", lengthMs: null },
      approved,
    );
    expect(verdict).toEqual(approved);
  });
});
