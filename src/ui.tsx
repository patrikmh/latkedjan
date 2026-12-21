// Presentational pieces of the jukebox interface. No game logic lives here.
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { SongRef } from "../shared/types.ts";

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/* ---------- the neon sign ---------- */

// Each capital is one bent glass tube, drawn as a single stroke on a 100-unit cap height.
const SIGN_TRACK = 16;
const SIGN_LETTERS: { w: number; d: string; worn?: boolean }[] = [
  { w: 60, d: "M10 2 V80 Q10 98 28 98 H58" }, // L
  { w: 68, d: "M6 98 L29 13 Q34 -2 39 13 L62 98 M18 66 H50 M34 -27 a9 9 0 1 0 0.01 0" }, // Å
  { w: 62, d: "M4 4 H58 M31 4 V98" }, // T
  { w: 62, d: "M10 2 V98 M56 4 L12 60 M28 42 L58 98" }, // K
  { w: 58, d: "M54 4 H26 Q10 4 10 20 V82 Q10 98 26 98 H54 M10 51 H44" }, // E
  { w: 68, d: "M10 4 H30 Q62 4 62 51 Q62 98 30 98 H10 Z" }, // D
  { w: 54, d: "M18 4 H50 M40 4 V72 Q40 98 20 98 Q6 98 3 84", worn: true }, // J
  { w: 68, d: "M6 98 L29 13 Q34 -2 39 13 L62 98 M18 66 H50" }, // A
  { w: 66, d: "M10 98 V4 L56 98 V4" }, // N
];
const SIGN_WIDTH = SIGN_LETTERS.reduce((sum, letter) => sum + letter.w, 0) + SIGN_TRACK * (SIGN_LETTERS.length - 1);

let signIgnited = false;

/** Ask every sign on screen to answer a game event: a flash for a record, a chase for a milestone. */
export function signalSign(kind: "flash" | "chase") {
  window.dispatchEvent(new CustomEvent("lk-sign", { detail: kind }));
}

/**
 * The name as a neon sign in capitals. It lights letter by letter the first time it is shown,
 * a spark of current runs through the tubes now and then, the worn J stutters, and the sign
 * flashes when a record is approved.
 */
export function NeonSign({ size = "small" }: { size?: "small" | "large" }) {
  const [igniting] = useState(() => {
    const first = !signIgnited;
    signIgnited = true;
    return first && !prefersReducedMotion();
  });
  const [effect, setEffect] = useState<{ kind: "flash" | "chase"; id: number } | null>(null);
  useEffect(() => {
    let timer = 0;
    const onSignal = (event: Event) => {
      const kind = (event as CustomEvent<"flash" | "chase">).detail;
      setEffect({ kind, id: Date.now() });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setEffect(null), kind === "chase" ? 1600 : 900);
    };
    window.addEventListener("lk-sign", onSignal);
    return () => {
      window.removeEventListener("lk-sign", onSignal);
      window.clearTimeout(timer);
    };
  }, []);
  let x = 0;
  return (
    <p
      className={`neon-sign ${size} ${igniting ? "igniting" : ""} ${effect ? effect.kind : ""}`}
      role="img"
      aria-label="Låtkedjan"
      onClick={() => signalSign("chase")}
    >
      <svg key={effect?.id ?? 0} viewBox={`-14 -48 ${SIGN_WIDTH + 28} 162`} aria-hidden="true">
        {SIGN_LETTERS.map((letter, index) => {
          const left = x;
          x += letter.w + SIGN_TRACK;
          return (
            <g
              key={index}
              className={`neon-letter ${letter.worn ? "worn" : ""}`}
              style={{ ["--i" as string]: String(index) }}
              transform={`translate(${left} 0)`}
            >
              <path className="tube-off" d={letter.d} />
              <path className="tube" d={letter.d} />
              <path className="tube-core" d={letter.d} />
              <path className="tube-surge" d={letter.d} />
              <path className="tube-spark" d={letter.d} pathLength={100} />
            </g>
          );
        })}
      </svg>
    </p>
  );
}

const HEART = "M12 20.5C6.6 16.4 2.5 12.9 2.5 8.4 2.5 5.3 4.9 3 7.7 3c1.8 0 3.3.9 4.3 2.4C13 3.9 14.5 3 16.3 3c2.8 0 5.2 2.3 5.2 5.4 0 4.5-4.1 8-9.5 12.1Z";

/** Five neon hearts in the marquee. A lost life flickers out like a failing tube. */
export function Lamps({ lives, max }: { lives: number; max: number }) {
  const previous = useRef(lives);
  const [changed, setChanged] = useState<{ index: number; kind: "out" | "in" } | null>(null);
  useEffect(() => {
    if (lives < previous.current) setChanged({ index: lives, kind: "out" });
    else if (lives > previous.current) setChanged({ index: lives - 1, kind: "in" });
    previous.current = lives;
    const id = window.setTimeout(() => setChanged(null), 1100);
    return () => window.clearTimeout(id);
  }, [lives]);
  return (
    <div className="lamps" role="img" aria-label={`${lives} av ${max} liv kvar`}>
      {Array.from({ length: max }, (_, index) => (
        <span
          key={index}
          className={`lamp ${index < lives ? "on" : ""} ${changed?.index === index ? changed.kind : ""}`}
          style={{ "--i": index } as CSSProperties}
          onPointerDown={(event) => {
            // A tap makes the bulb buzz, the way a loose one does when you touch the fitting.
            const lamp = event.currentTarget;
            lamp.classList.remove("poked");
            void lamp.offsetWidth;
            lamp.classList.add("poked");
            window.setTimeout(() => lamp.classList.remove("poked"), 800);
          }}
        >
          <Bulb index={index} />
        </span>
      ))}
    </div>
  );
}

/** A number that rolls up from the previous value, like a mechanical counter. */
export function Counter({ value, digits = 2 }: { value: number; digits?: number }) {
  const text = String(value).padStart(digits, "0");
  return (
    <span className="counter" aria-label={String(value)}>
      {[...text].map((digit, index) => (
        <span className="counter-cell" key={index} aria-hidden="true">
          <span className="counter-digit" key={`${index}-${digit}`}>
            {digit}
          </span>
        </span>
      ))}
    </span>
  );
}

/** Counts up to the value, for the summary. */
export function CountUp({ value, delay = 0 }: { value: number; delay?: number }) {
  const [shown, setShown] = useState(prefersReducedMotion() ? value : 0);
  useEffect(() => {
    if (prefersReducedMotion() || value === 0) {
      setShown(value);
      return;
    }
    let raf = 0;
    const startAt = performance.now() + delay;
    const duration = Math.min(1200, 300 + value * 110);
    const step = (now: number) => {
      const t = Math.max(0, Math.min(1, (now - startAt) / duration));
      setShown(Math.round((1 - Math.pow(1 - t, 3)) * value));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, delay]);
  return <>{shown}</>;
}

const ROLL_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZÅÄÖ";

/** Letters roll through the alphabet and settle one after another, like a selector drum. */
export function RollText({ text, className = "" }: { text: string; className?: string }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (prefersReducedMotion()) {
      setShown(text);
      return;
    }
    const started = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const elapsed = now - started;
      let done = true;
      const next = [...text]
        .map((char, index) => {
          if (/\s/.test(char)) return char;
          const settleAt = 180 + index * 45;
          if (elapsed >= settleAt) return char;
          done = false;
          return ROLL_CHARS[Math.floor((elapsed / 50 + index * 7) % ROLL_CHARS.length)];
        })
        .join("");
      setShown(next);
      if (!done) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return (
    <span className={`roll ${className}`} aria-label={text}>
      <span aria-hidden="true">{shown}</span>
    </span>
  );
}

/** Letters appear one at a time, as if typed onto the strip. */
export function Typed({ text, speed = 28 }: { text: string; speed?: number }) {
  const [count, setCount] = useState(prefersReducedMotion() ? text.length : 0);
  useEffect(() => {
    if (prefersReducedMotion()) {
      setCount(text.length);
      return;
    }
    setCount(0);
    const id = window.setInterval(() => {
      setCount((value) => {
        if (value >= text.length) {
          window.clearInterval(id);
          return value;
        }
        return value + 1;
      });
    }, speed);
    return () => window.clearInterval(id);
  }, [text, speed]);
  return (
    <span aria-label={text}>
      <span aria-hidden="true">{text.slice(0, count)}</span>
    </span>
  );
}

/** A jukebox title strip: the paper card that names a record. */
export function TitleStrip({
  title,
  artist,
  className = "",
  children,
  typed = false,
}: {
  title: string;
  artist?: string;
  className?: string;
  children?: ReactNode;
  typed?: boolean;
}) {
  return (
    <div className={`strip ${className}`}>
      <span className="strip-title">{typed ? <Typed text={title} /> : title}</span>
      {artist ? <span className="strip-artist">{typed ? <Typed text={artist} speed={34} /> : artist}</span> : null}
      {children}
    </div>
  );
}

/** Jukebox selection code for a position in the chain: A1 … A0, B1 … */
export function selectionCode(index: number): string {
  const letters = "ABCDEFGHJK";
  return `${letters[Math.floor(index / 10) % letters.length]}${(index % 10) + 1 === 10 ? 0 : (index % 10) + 1}`;
}

/** The chain along the bottom: one strip per approved song, the newest at the right. */
export function StripRack({ songs }: { songs: SongRef[] }) {
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTo({ left: list.scrollWidth, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [songs.length]);
  if (!songs.length) {
    return (
      <div className="rack-empty">
        <span className="header-card">Kvällens kedja</span>
        <span>Första godkända låten hamnar här.</span>
      </div>
    );
  }
  return (
    <div className="rack-wrap">
      <span className="header-card">Kvällens kedja</span>
      <ol className="rack" ref={listRef} aria-label={`Kedjan, ${songs.length} ${songs.length === 1 ? "låt" : "låtar"}`}>
        {songs.map((song, index) => (
          <li key={`${index}-${song.title}`} className={index === songs.length - 1 ? "newest" : ""}>
            <TitleStrip title={song.title} artist={song.artist} className="small">
              <span className="selection-code">{selectionCode(index)}</span>
            </TitleStrip>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Time left as a ring and a number, for the corner of the jukebox window. */
export function Timer({
  seconds,
  ratio,
  warn,
  judging,
}: {
  seconds: number;
  ratio: number;
  warn: boolean;
  judging: boolean;
}) {
  const circumference = 2 * Math.PI * 44;
  return (
    <div className={`timer ${warn ? "warn" : ""} ${judging ? "judging" : ""}`} role="timer" aria-label={`${seconds} sekunder kvar`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="timer-track" cx="50" cy="50" r="44" />
        <circle
          className="timer-fill"
          cx="50"
          cy="50"
          r="44"
          style={{ strokeDasharray: circumference, strokeDashoffset: circumference * (1 - ratio) }}
        />
      </svg>
      <span className="timer-value" aria-hidden="true">
        {judging ? (
          <span className="dots">
            <i />
            <i />
            <i />
          </span>
        ) : (
          `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
        )}
      </span>
    </div>
  );
}

/** Shown while the first request wakes the server. */
export function BootScreen() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setSlow(true), 2500);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <main className="screen menu boot">
      <div className="flat-record spinning boot-record" aria-hidden="true">
        <div className="flat-label">
          <span>Låtkedjan</span>
          <small>45 varv</small>
        </div>
      </div>
      <p className="boot-text" role="status">
        {slow ? "Jukeboxen värms upp. Första starten kan ta en halv minut." : "Startar jukeboxen…"}
      </p>
    </main>
  );
}

/** Keeps the screen awake while a trip is running, where the browser allows it. */
export function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const request = () => {
      void (navigator as Navigator & { wakeLock: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } })
        .wakeLock.request("screen")
        .then((sentinel) => {
          if (cancelled) void sentinel.release();
          else lock = sentinel;
        })
        .catch(() => undefined);
    };
    request();
    const onVisible = () => {
      if (document.visibilityState === "visible") request();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

export type KeyIconName = "mic" | "play" | "pause" | "flag";

/** A small line icon printed on a key, in the key's ink colour. */
export function KeyIcon({ name }: { name: KeyIconName }) {
  return (
    <svg className={`key-icon key-icon-${name}`} viewBox="0 0 24 24" aria-hidden="true">
      {name === "mic" ? (
        <>
          <rect x="8.5" y="2.5" width="7" height="12" rx="3.5" />
          <path className="line" d="M5 11.5a7 7 0 0 0 14 0M12 18.5v3" />
        </>
      ) : name === "play" ? (
        <path d="M7.5 4.8v14.4a.8.8 0 0 0 1.2.7l11.3-7.2a.8.8 0 0 0 0-1.4L8.7 4.1a.8.8 0 0 0-1.2.7Z" />
      ) : name === "pause" ? (
        <>
          <rect x="5.5" y="4" width="4.6" height="16" rx="1.2" />
          <rect x="13.9" y="4" width="4.6" height="16" rx="1.2" />
        </>
      ) : (
        <>
          <path className="line" d="M5.5 21.5V3" />
          <path d="M6.5 3.5h11.2a.6.6 0 0 1 .5.9l-2.3 3.8 2.3 3.8a.6.6 0 0 1-.5.9H6.5Z" />
        </>
      )}
    </svg>
  );
}

/** The legend on a selector key: printed, with an optional icon in front. */
export function KeyLabel({ text, icon }: { text: string; icon?: KeyIconName; crossed?: string; seed?: number }) {
  return (
    <span className="key-label">
      {icon ? <KeyIcon name={icon} /> : null}
      <span className="key-text">{text}</span>
    </span>
  );
}

/** A stable small number from a string, so the same text is always written the same way. */
export function seedOf(text: string): number {
  let hash = 7;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return hash % 1000;
}

/** One incandescent bulb, drawn with depth: glass globe, glowing filament, brass screw base. */
function Bulb({ index }: { index: number }) {
  const id = `bulb-${index}`;
  return (
    <svg className="bulb" viewBox="0 0 30 46" aria-hidden="true" style={{ "--i": index } as CSSProperties}>
      <defs>
        <radialGradient id={`${id}-glow`} cx="50%" cy="42%" r="60%">
          <stop offset="0" stopColor="#fff6d8" />
          <stop offset="0.35" stopColor="#ffc965" />
          <stop offset="0.75" stopColor="#ff8a1f" stopOpacity="0.85" />
          <stop offset="1" stopColor="#c2410c" stopOpacity="0.5" />
        </radialGradient>
        <radialGradient id={`${id}-dark`} cx="38%" cy="32%" r="70%">
          <stop offset="0" stopColor="#4a4438" />
          <stop offset="0.6" stopColor="#1d1b18" />
          <stop offset="1" stopColor="#0c0b0a" />
        </radialGradient>
        <linearGradient id={`${id}-brass`} x1="0" x2="1">
          <stop offset="0" stopColor="#5c4520" />
          <stop offset="0.35" stopColor="#e6c47a" />
          <stop offset="0.6" stopColor="#a07a35" />
          <stop offset="1" stopColor="#3d2c12" />
        </linearGradient>
      </defs>
      <ellipse className="bulb-pool" cx="15" cy="44" rx="11" ry="2" />
      <path className="bulb-glass bulb-glass-off" d="M15 2 C6.5 2 2 8.5 2 15 C2 21 6 24.5 8.5 28 L9.5 31 L20.5 31 L21.5 28 C24 24.5 28 21 28 15 C28 8.5 23.5 2 15 2 Z" style={{ fill: `url(#${id}-dark)` }} />
      <path className="bulb-glass bulb-glass-on" d="M15 2 C6.5 2 2 8.5 2 15 C2 21 6 24.5 8.5 28 L9.5 31 L20.5 31 L21.5 28 C24 24.5 28 21 28 15 C28 8.5 23.5 2 15 2 Z" style={{ fill: `url(#${id}-glow)` }} />
      <path className="bulb-stem" d="M12 30 L13 21 M18 30 L17 21" />
      <path className="bulb-filament" d="M13 21 L13.8 16 L14.6 20 L15.4 16 L16.2 20 L17 16 L17 21" />
      <path className="bulb-shine" d="M7 9 C8.5 6 11 4.6 13 4.4" />
      <rect x="9" y="31" width="12" height="9" rx="1.5" style={{ fill: `url(#${id}-brass)` }} />
      <path className="bulb-thread" d="M9 33.4 L21 32.6 M9 35.8 L21 35 M9 38.2 L21 37.4" />
      <path className="bulb-tip" d="M12 40 L18 40 L16.5 43 L13.5 43 Z" />
    </svg>
  );
}

/** A name lit like a neon tube: set in Inter Display Light, glowing in the player's colour. */
export function NeonWord({ text }: { text: string; seed?: number }) {
  return (
    <span className="neon-text" aria-hidden="true">
      {text}
    </span>
  );
}
