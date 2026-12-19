// Presentational pieces of the jukebox interface. No game logic lives here.
import { useEffect, useRef, useState, type ReactNode } from "react";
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
        >
          <svg viewBox="0 0 24 23" aria-hidden="true">
            <path className="heart-glass" d={HEART} />
            <path className="heart-tube" d={HEART} />
            <path className="heart-core" d={HEART} />
          </svg>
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
          seconds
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
