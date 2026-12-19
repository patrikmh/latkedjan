import { describe, expect, it } from "vitest";
import gameConfig from "../config/game.json";
import { clampClockMs, initialState, reduce } from "./engine.ts";
import type { GameConfig, GameEvent, GameState, SongRef } from "./types.ts";

const config = gameConfig as GameConfig;

function apply(state: GameState, events: GameEvent[]): GameState {
  return events.reduce((current, event) => reduce(current, event, config).state, state);
}

function started(now = 1_000): GameState {
  let state = initialState();
  state = reduce(state, { type: "START_TRIP", players: ["Ada", "Bo"], now, record: null }, config).state;
  state = reduce(
    state,
    { type: "THEME_READY", theme: { name: "Städer", definition: "Namngivna städer." }, now },
    config,
  ).state;
  state = reduce(state, { type: "REVEAL_DONE", now }, config).state;
  return state;
}

const roxanne: SongRef = { title: "Roxanne", artist: "The Police", lengthMs: 192_000 };

describe("clock clamp", () => {
  it("floors short songs at 45s and caps long songs at 180s", () => {
    expect(clampClockMs(30_000, config)).toBe(45_000);
    expect(clampClockMs(9 * 60_000, config)).toBe(180_000);
    expect(clampClockMs(null, config)).toBe(180_000);
  });
});

describe("rules engine", () => {
  it("grows the chain, hands over the turn, and waits for Spelar", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      {
        type: "VERDICT",
        song: roxanne,
        approved: true,
        star: false,
        reason: "Kvinnonamn i titeln",
        now: 2_500,
      },
    ]);
    expect(state.chainLength).toBe(1);
    expect(state.phase).toBe("waiting_playing");
    expect(state.currentPlayer).toBe(0);
    state = reduce(state, { type: "PLAYING", now: 3_000 }, config).state;
    expect(state.phase).toBe("turn");
    expect(state.currentPlayer).toBe(1);
    expect(state.clockDurationMs).toBe(180_000);
  });

  it("starts the next clock from the song length within 45 to 180 seconds", () => {
    let state = started();
    const short: SongRef = { title: "Kort", artist: "A", lengthMs: 30_000 };
    state = apply(state, [
      { type: "JUDGE_BEGIN", now: 2_000 },
      { type: "VERDICT", song: short, approved: true, star: false, reason: "ok", now: 2_200 },
      { type: "PLAYING", now: 2_400 },
    ]);
    expect(state.clockDurationMs).toBe(45_000);
  });

  it("rejects a song, costs a life, and starts a fresh full clock", () => {
    let state = started();
    state = apply(state, [
      { type: "VERDICT", song: roxanne, approved: true, star: false, reason: "ok", now: 2_000 },
      { type: "PLAYING", now: 2_200 },
      { type: "TICK", now: 10_000 },
      { type: "JUDGE_BEGIN", now: 10_100 },
      {
        type: "VERDICT",
        song: { title: "Mrs. Robinson", artist: "Simon & Garfunkel", lengthMs: 240_000 },
        approved: false,
        star: false,
        reason: "Efternamn",
        now: 10_400,
      },
    ]);
    expect(state.lives).toBe(4);
    expect(state.currentPlayer).toBe(0);
    expect(state.phase).toBe("turn");
    expect(state.clockRemainingMs).toBe(180_000);
    expect(state.tripStats[1].rejected).toBe(1);
  });

  it("treats a live version of the same title and artist as a repeat", () => {
    let state = started();
    state = apply(state, [
      { type: "VERDICT", song: roxanne, approved: true, star: false, reason: "ok", now: 2_000 },
      { type: "PLAYING", now: 2_100 },
      { type: "JUDGE_BEGIN", now: 2_200 },
      {
        type: "REPEAT",
        song: { title: "Roxanne (Live)", artist: "The Police", lengthMs: 200_000 },
        now: 2_300,
      },
    ]);
    expect(state.lives).toBe(4);
    expect(state.tripStats[1].repeats).toBe(1);
    expect(state.currentPlayer).toBe(0);
  });

  it("does not treat the same title by another artist as an automatic repeat", () => {
    let state = started();
    state = apply(state, [
      {
        type: "VERDICT",
        song: { title: "Hurricane", artist: "Bob Dylan", lengthMs: 500_000 },
        approved: true,
        star: false,
        reason: "väder",
        now: 2_000,
      },
      { type: "PLAYING", now: 2_100 },
      { type: "JUDGE_BEGIN", now: 2_200 },
      {
        type: "VERDICT",
        song: { title: "Hurricane", artist: "Other Band", lengthMs: 180_000 },
        approved: true,
        star: false,
        reason: "annan låt",
        now: 2_400,
      },
    ]);
    expect(state.chainLength).toBe(2);
    expect(state.lives).toBe(5);
  });

  it("costs a life on timeout and gives the other player 180 seconds", () => {
    let state = started();
    state = reduce(state, { type: "TICK", now: 1_000 + 180_000 }, config).state;
    expect(state.lives).toBe(4);
    expect(state.currentPlayer).toBe(1);
    expect(state.clockDurationMs).toBe(180_000);
    expect(state.tripStats[0].timeouts).toBe(1);
  });

  it("keeps the same player and the running clock when a song cannot be identified", () => {
    let state = started();
    state = apply(state, [
      { type: "TICK", now: 11_000 },
      { type: "ANSWER", now: 11_000 },
      { type: "JUDGE_BEGIN", now: 11_200 },
      { type: "NOT_FOUND", now: 11_400 },
    ]);
    expect(state.lives).toBe(5);
    expect(state.currentPlayer).toBe(0);
    expect(state.phase).toBe("turn");
    expect(state.clockRunning).toBe(true);
    expect(state.clockRemainingMs).toBe(180_000 - 10_200);
  });

  it("never raises lives above 5 and restores a life from 3", () => {
    let state = started();
    state = reduce(
      state,
      { type: "VERDICT", song: roxanne, approved: true, star: true, reason: "fiffig", now: 2_000 },
      config,
    ).state;
    expect(state.lives).toBe(5);

    state = started();
    state = { ...state, lives: 3 };
    state = reduce(
      state,
      { type: "VERDICT", song: roxanne, approved: true, star: true, reason: "fiffig", now: 2_000 },
      config,
    ).state;
    expect(state.lives).toBe(4);
  });

  it("breaks the chain when the last life is lost", () => {
    let state = started();
    state = { ...state, lives: 1, chainLength: 7 };
    state = reduce(state, { type: "TICK", now: 1_000 + 180_000 }, config).state;
    expect(state.phase).toBe("chain_broken");
    expect(state.lives).toBe(0);
    expect(state.record?.length).toBe(7);
  });

  it("freezes the clock while the judge works, for at most the configured pause", () => {
    let state = started();
    state = reduce(state, { type: "TICK", now: 6_000 }, config).state;
    const remaining = state.clockRemainingMs;
    state = reduce(state, { type: "JUDGE_BEGIN", now: 6_000 }, config).state;
    state = reduce(state, { type: "TICK", now: 12_000 }, config).state;
    expect(state.clockRemainingMs).toBe(remaining);
    expect(state.judgeFrozenMs).toBe(6_000);
  });

  it("approves when the judge times out", () => {
    let state = started();
    state = reduce(state, { type: "JUDGE_BEGIN", now: 2_000 }, config).state;
    const result = reduce(state, { type: "JUDGE_TIMEOUT", song: roxanne, now: 12_000 }, config);
    expect(result.state.chainLength).toBe(1);
    expect(result.state.phase).toBe("waiting_playing");
    expect(result.effects.some((effect) => effect.type === "log")).toBe(true);
  });

  it("freezes and resumes the clock from the same remaining time", () => {
    let state = started();
    state = reduce(state, { type: "TICK", now: 21_000 }, config).state;
    const remaining = state.clockRemainingMs;
    state = reduce(state, { type: "PAUSE", now: 21_000 }, config).state;
    state = reduce(state, { type: "TICK", now: 40_000 }, config).state;
    expect(state.clockRemainingMs).toBe(remaining);
    state = reduce(state, { type: "RESUME", now: 40_000 }, config).state;
    state = reduce(state, { type: "TICK", now: 45_000 }, config).state;
    expect(state.clockRemainingMs).toBe(remaining - 5_000);
  });

  it("restores a trip in pause without losing chain data", () => {
    let state = started();
    state = reduce(
      state,
      { type: "VERDICT", song: roxanne, approved: true, star: false, reason: "ok", now: 2_000 },
      config,
    ).state;
    state = reduce(state, { type: "RESTORE", state, now: 9_000 }, config).state;
    expect(state.phase).toBe("paused");
    expect(state.chainLength).toBe(1);
    expect(state.chainSongs[0]?.title).toBe("Roxanne");
  });

  it("celebrates a living chain when the trip ends", () => {
    let state = started();
    state = reduce(
      state,
      { type: "VERDICT", song: roxanne, approved: true, star: false, reason: "ok", now: 2_000 },
      config,
    ).state;
    const result = reduce(state, { type: "ARRIVED", now: 3_000 }, config);
    expect(result.state.phase).toBe("summary");
    expect(result.state.chainSurvivedTrip).toBe(true);
    expect(result.effects.some((effect) => effect.type === "speak" && effect.text.includes("klarade"))).toBe(
      true,
    );
  });

  it("allows three extra seconds when the clock hits zero during speech", () => {
    let state = started();
    state = reduce(state, { type: "ANSWER", now: 2_000 }, config).state;
    state = reduce(state, { type: "SPEECH_STARTED", now: 180_500 }, config).state;
    state = reduce(state, { type: "TICK", now: 1_000 + 180_000 }, config).state;
    expect(state.phase).toBe("listening");
    expect(state.lives).toBe(5);
    state = reduce(state, { type: "TICK", now: 1_000 + 180_000 + 3_000 }, config).state;
    expect(state.lives).toBe(4);
  });

  it("is deterministic for the same event sequence", () => {
    const events: GameEvent[] = [
      { type: "START_TRIP", players: ["Ada", "Bo"], now: 1, record: null },
      { type: "THEME_READY", theme: { name: "Länder", definition: "Länder." }, now: 1 },
      { type: "REVEAL_DONE", now: 1 },
      { type: "ANSWER", now: 2 },
      { type: "JUDGE_BEGIN", now: 3 },
      { type: "VERDICT", song: roxanne, approved: true, star: false, reason: "ok", now: 4 },
      { type: "PLAYING", now: 5 },
    ];
    const a = apply(initialState(), events);
    const b = apply(initialState(), events);
    expect(a).toEqual(b);
  });

  it("plays a simulated 20-turn chain with the expected lives and clocks", () => {
    let state = started(0);
    let now = 0;
    for (let turn = 0; turn < 20; turn += 1) {
      const song: SongRef = {
        title: `Låt ${turn}`,
        artist: `Artist ${turn}`,
        lengthMs: turn % 2 === 0 ? 30_000 : 200_000,
      };
      now += 1_000;
      state = reduce(state, { type: "ANSWER", now }, config).state;
      now += 200;
      state = reduce(state, { type: "JUDGE_BEGIN", now }, config).state;
      now += 200;
      if (turn === 5) {
        state = reduce(
          state,
          {
            type: "VERDICT",
            song,
            approved: false,
            star: false,
            reason: "nej",
            now,
          },
          config,
        ).state;
        expect(state.lives).toBe(4);
        expect(state.clockDurationMs).toBe(45_000);
      } else {
        state = reduce(
          state,
          { type: "VERDICT", song, approved: true, star: false, reason: "ja", now },
          config,
        ).state;
        now += 100;
        state = reduce(state, { type: "PLAYING", now }, config).state;
        const expected = song.lengthMs === 30_000 ? 45_000 : 180_000;
        expect(state.clockDurationMs).toBe(expected);
      }
      expect(state.chainLength).toBe(turn < 5 ? turn + 1 : turn);
    }
    expect(state.lives).toBe(4);
    expect(state.chainLength).toBe(19);
  });

  it("shows a rejected stamp briefly, then hides it on the next turn", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      {
        type: "VERDICT",
        song: roxanne,
        approved: false,
        star: false,
        reason: "Passar inte temat",
        now: 2_500,
      },
    ]);
    expect(state.phase).toBe("turn");
    expect(state.lastVerdict?.approved).toBe(false);
    expect(state.verdictVisible).toBe(true);

    state = reduce(state, { type: "TICK", now: 3_200 }, config).state;
    expect(state.verdictVisible).toBe(true);

    state = reduce(state, { type: "TICK", now: 4_000 }, config).state;
    expect(state.verdictVisible).toBe(false);
    expect(state.lastVerdict?.title).toBe("Roxanne");
  });

  it("hides a rejected stamp after pause and keeps an approved stamp until Spelar", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      {
        type: "VERDICT",
        song: roxanne,
        approved: false,
        star: false,
        reason: "Passar inte temat",
        now: 2_500,
      },
      { type: "PAUSE", now: 2_600 },
    ]);
    expect(state.phase).toBe("paused");
    expect(state.verdictVisible).toBe(false);

    state = reduce(state, { type: "RESUME", now: 2_800 }, config).state;
    expect(state.phase).toBe("turn");
    expect(state.verdictVisible).toBe(false);

    state = apply(state, [
      { type: "ANSWER", now: 3_000 },
      { type: "JUDGE_BEGIN", now: 3_100 },
      {
        type: "VERDICT",
        song: roxanne,
        approved: true,
        star: false,
        reason: "Staden finns i titeln",
        now: 3_400,
      },
    ]);
    expect(state.phase).toBe("waiting_playing");
    expect(state.verdictVisible).toBe(true);

    state = reduce(state, { type: "TICK", now: 6_000 }, config).state;
    expect(state.verdictVisible).toBe(true);

    state = reduce(state, { type: "PLAYING", now: 6_200 }, config).state;
    expect(state.phase).toBe("turn");
    expect(state.verdictVisible).toBe(false);
    expect(state.lastVerdict?.approved).toBe(true);
  });

  it("shows a repeat stamp briefly and hides a stale rejected stamp when an old trip is restored", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      {
        type: "VERDICT",
        song: roxanne,
        approved: true,
        star: false,
        reason: "ja",
        now: 2_400,
      },
      { type: "PLAYING", now: 2_600 },
      { type: "ANSWER", now: 3_000 },
      { type: "JUDGE_BEGIN", now: 3_100 },
      { type: "REPEAT", song: roxanne, now: 3_400 },
    ]);
    expect(state.verdictVisible).toBe(true);
    expect(state.lastVerdict?.reason).toBe("Låten har redan spelats i kedjan.");

    state = reduce(state, { type: "TICK", now: 5_000 }, config).state;
    expect(state.verdictVisible).toBe(false);

    const stale = { ...state, verdictVisible: true };
    delete (stale as { verdictVisible?: boolean }).verdictVisible;
    const restored = reduce(initialState(), { type: "RESTORE", state: stale, now: 5_200 }, config).state;
    expect(restored.phase).toBe("paused");
    expect(restored.verdictVisible).toBe(false);
    expect(restored.lastVerdict?.title).toBe("Roxanne");
  });

  it("lets the players overrule a rejection: the life comes back and the song joins the chain", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      { type: "VERDICT", song: roxanne, approved: false, star: false, reason: "Inget tema", now: 2_500 },
    ]);
    expect(state.lives).toBe(4);
    expect(state.currentPlayer).toBe(1);
    expect(state.overrulable?.player).toBe(0);
    state = reduce(state, { type: "OVERRULE", now: 3_000 }, config).state;
    expect(state.lives).toBe(5);
    expect(state.currentPlayer).toBe(0);
    expect(state.chainLength).toBe(1);
    expect(state.tripSongs).toHaveLength(1);
    expect(state.tripStats[0].rejected).toBe(0);
    expect(state.tripStats[0].approved).toBe(1);
    expect(state.phase).toBe("waiting_playing");
    expect(state.overrulable).toBeNull();
  });

  it("closes the overrule window once the next player answers", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      { type: "VERDICT", song: roxanne, approved: false, star: false, reason: "Inget tema", now: 2_500 },
      { type: "ANSWER", now: 3_000 },
    ]);
    expect(state.overrulable).toBeNull();
    const after = reduce(state, { type: "OVERRULE", now: 3_100 }, config).state;
    expect(after.lives).toBe(4);
    expect(after.chainLength).toBe(0);
  });

  it("keeps every approved song of the trip across chains", () => {
    let state = started();
    state = apply(state, [
      { type: "ANSWER", now: 2_000 },
      { type: "JUDGE_BEGIN", now: 2_100 },
      { type: "VERDICT", song: roxanne, approved: true, star: false, reason: "Ok", now: 2_500 },
    ]);
    expect(state.tripSongs.map((song) => song.title)).toEqual(["Roxanne"]);
  });
});
