import { describe, expect, it } from "vitest";
import { openSpotifySession, pickTrack, sealSpotifySession, searchQuery } from "./spotify.ts";

describe("spotify helpers", () => {
  it("seals and opens the playback session", () => {
    const sealed = sealSpotifySession({ access: "access", refresh: "refresh", expiresAt: 123 });
    expect(openSpotifySession(sealed)).toEqual({ access: "access", refresh: "refresh", expiresAt: 123 });
    expect(openSpotifySession("trasig")).toBeNull();
  });

  it("searches by title and artist, and by title alone when the artist is unknown", () => {
    expect(searchQuery("London Calling", "The Clash")).toBe("track:London Calling artist:The Clash");
    expect(searchQuery("London Calling", "Okänd artist")).toBe("track:London Calling");
  });

  it("picks the track whose title and artist match", () => {
    const picked = pickTrack("London Calling", "The Clash", [
      { uri: "spotify:track:1", title: "London Calling", artist: "The Clash" },
      { uri: "spotify:track:2", title: "London Calling", artist: "Captain Tractor" },
    ]);
    expect(picked?.artist).toBe("The Clash");
  });
});
