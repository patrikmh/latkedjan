import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { songKey } from "../shared/normalize.ts";

export interface CachedSong {
  title: string;
  artist: string;
  mbid: string | null;
  lengthMs: number | null;
}

export interface StatsPayload {
  players: [
    { name: string; approved: number; rejected: number; timeouts: number; repeats: number; stars: number },
    { name: string; approved: number; rejected: number; timeouts: number; repeats: number; stars: number },
  ];
  record: { length: number; theme: string; achievedOn: string } | null;
  recentThemes: string[];
}

const dbPath = process.env.DATABASE_PATH || path.join(process.cwd(), "data", "latkedjan.sqlite");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS players (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    turn_order INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS player_stats (
    player_id INTEGER PRIMARY KEY,
    approved INTEGER NOT NULL DEFAULT 0,
    rejected INTEGER NOT NULL DEFAULT 0,
    timeouts INTEGER NOT NULL DEFAULT 0,
    repeats INTEGER NOT NULL DEFAULT 0,
    stars INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS record (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    length INTEGER NOT NULL,
    theme TEXT NOT NULL,
    achieved_on TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS recent_themes (
    theme TEXT NOT NULL,
    used_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS theme_history (
    key TEXT PRIMARY KEY,
    theme TEXT NOT NULL,
    definition TEXT,
    kind TEXT,
    first_used_at TEXT NOT NULL,
    last_used_at TEXT NOT NULL,
    times INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS song_cache (
    key TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    mbid TEXT,
    length_ms INTEGER,
    fetched_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS spike_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    payload TEXT NOT NULL
  );
`);

const playerCount = db.prepare("SELECT COUNT(*) AS n FROM players").get() as { n: number };
if (playerCount.n === 0) {
  db.prepare("INSERT INTO players (id, name, color, turn_order) VALUES (1, 'Spelare 1', '#FF3EA5', 0)").run();
  db.prepare("INSERT INTO players (id, name, color, turn_order) VALUES (2, 'Spelare 2', '#2FF3E0', 1)").run();
  db.prepare("INSERT INTO player_stats (player_id) VALUES (1)").run();
  db.prepare("INSERT INTO player_stats (player_id) VALUES (2)").run();
}

export function getCachedSong(title: string, artist: string): CachedSong | null {
  const row = db.prepare("SELECT title, artist, mbid, length_ms AS lengthMs FROM song_cache WHERE key = ?").get(
    songKey(title, artist),
  ) as CachedSong | undefined;
  return row ?? null;
}

export function putCachedSong(song: CachedSong): void {
  db.prepare(
    `INSERT INTO song_cache (key, title, artist, mbid, length_ms, fetched_at)
     VALUES (@key, @title, @artist, @mbid, @lengthMs, @fetchedAt)
     ON CONFLICT(key) DO UPDATE SET
       title = excluded.title,
       artist = excluded.artist,
       mbid = excluded.mbid,
       length_ms = excluded.length_ms,
       fetched_at = excluded.fetched_at`,
  ).run({
    key: songKey(song.title, song.artist),
    title: song.title,
    artist: song.artist,
    mbid: song.mbid,
    lengthMs: song.lengthMs,
    fetchedAt: new Date().toISOString(),
  });
}

export function readStats(): StatsPayload {
  const players = db
    .prepare(
      `SELECT p.name, s.approved, s.rejected, s.timeouts, s.repeats, s.stars
       FROM players p JOIN player_stats s ON s.player_id = p.id
       ORDER BY p.turn_order`,
    )
    .all() as StatsPayload["players"];
  const record = db.prepare("SELECT length, theme, achieved_on AS achievedOn FROM record WHERE id = 1").get() as
    | StatsPayload["record"]
    | undefined;
  const recentThemes = (
    db.prepare("SELECT theme FROM recent_themes ORDER BY used_at DESC LIMIT 30").all() as { theme: string }[]
  ).map((row) => row.theme);
  return {
    players: [players[0], players[1]],
    record: record ?? null,
    recentThemes,
  };
}

/** Every theme ever played, newest first, so the generator never brings one back. */
export function readThemeHistory(limit = 400): { theme: string; kind: string | null }[] {
  return db
    .prepare("SELECT theme, kind FROM theme_history ORDER BY last_used_at DESC LIMIT ?")
    .all(limit) as { theme: string; kind: string | null }[];
}

export function recordThemeHistory(key: string, theme: string, definition: string | null, kind: string | null): void {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO theme_history (key, theme, definition, kind, first_used_at, last_used_at, times)
     VALUES (@key, @theme, @definition, @kind, @now, @now, 1)
     ON CONFLICT(key) DO UPDATE SET last_used_at = excluded.last_used_at, times = times + 1`,
  ).run({ key, theme, definition, kind, now });
}

export function rememberTheme(theme: string): void {
  db.prepare("INSERT INTO recent_themes (theme, used_at) VALUES (?, ?)").run(theme, new Date().toISOString());
  db.prepare(
    `DELETE FROM recent_themes WHERE rowid NOT IN (
       SELECT rowid FROM recent_themes ORDER BY used_at DESC LIMIT 30
     )`,
  ).run();
}

export function addTripStats(body: {
  players: StatsPayload["players"];
  record: StatsPayload["record"];
  names?: [string, string];
}): StatsPayload {
  const update = db.prepare(
    `UPDATE player_stats SET
       approved = approved + @approved,
       rejected = rejected + @rejected,
       timeouts = timeouts + @timeouts,
       repeats = repeats + @repeats,
       stars = stars + @stars
     WHERE player_id = @playerId`,
  );
  const rename = db.prepare("UPDATE players SET name = ? WHERE id = ?");
  const tx = db.transaction(() => {
    body.players.forEach((player, index) => {
      update.run({ ...player, playerId: index + 1 });
      if (body.names?.[index]) rename.run(body.names[index], index + 1);
    });
    if (body.record) {
      const current = db.prepare("SELECT length FROM record WHERE id = 1").get() as { length: number } | undefined;
      if (!current || body.record.length > current.length) {
        db.prepare(
          `INSERT INTO record (id, length, theme, achieved_on) VALUES (1, @length, @theme, @achievedOn)
           ON CONFLICT(id) DO UPDATE SET length = excluded.length, theme = excluded.theme, achieved_on = excluded.achieved_on`,
        ).run(body.record);
      }
    }
  });
  tx();
  return readStats();
}

export function logSpike(payload: unknown): void {
  db.prepare("INSERT INTO spike_log (created_at, payload) VALUES (?, ?)").run(
    new Date().toISOString(),
    JSON.stringify(payload),
  );
}
