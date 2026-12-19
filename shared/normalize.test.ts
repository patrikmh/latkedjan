import { describe, expect, it } from "vitest";
import { splitTitleArtist } from "./normalize.ts";

describe("splitTitleArtist", () => {
  it("splits on a dash", () => {
    expect(splitTitleArtist("Bohemian Rhapsody - Queen")).toEqual({ title: "Bohemian Rhapsody", artist: "Queen" });
  });
  it("splits on med, av and by", () => {
    expect(splitTitleArtist("Roxanne med The Police")).toEqual({ title: "Roxanne", artist: "The Police" });
    expect(splitTitleArtist("Hurricane by Bob Dylan")).toEqual({ title: "Hurricane", artist: "Bob Dylan" });
  });
  it("keeps a bare title", () => {
    expect(splitTitleArtist("Jolene")).toEqual({ title: "Jolene", artist: null });
  });
});
